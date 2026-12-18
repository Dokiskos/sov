//! Save backups for library games (roadmap 28): finds each game's save folders (known places or
//! folders the user picked), backs them up before the game starts and after it closes, and keeps a
//! history per game in the app's data folder. The work itself is `aurum_saves`.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use aurum_library::{matches_game, Game, GameId, ProcessList, Source, SysProcesses};
use aurum_saves::backup::{self, Entry, Made, Reason};
use aurum_saves::db::{self, Folders, Known, Root};
use aurum_saves::{SaveError, SaveSettings};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands::{lock, store_path, AppState, SharedState};

/// Games with a backup or restore under way: one at a time per game.
static BUSY: Mutex<Option<HashSet<String>>> = Mutex::new(None);

struct Busy(String);
impl Drop for Busy {
    fn drop(&mut self) {
        if let Ok(mut b) = BUSY.lock()
            && let Some(set) = b.as_mut()
        {
            set.remove(&self.0);
        }
    }
}
fn begin(id: &str) -> Result<Busy, String> {
    let mut b = BUSY.lock().map_err(|e| e.to_string())?;
    if !b.get_or_insert_with(HashSet::new).insert(id.to_owned()) {
        return Err("A backup or restore of this game is already running".into());
    }
    Ok(Busy(id.to_owned()))
}

fn err(e: SaveError) -> String {
    if let SaveError::Corrupt(why) = &e {
        log::warn!("damaged save backup: {why}");
    }
    e.to_string()
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// The user's folders, as Windows reports them (Documents may be in OneDrive).
fn folders(app: &AppHandle) -> Folders {
    let p = app.path();
    let local = p.local_data_dir().ok();
    let home = p.home_dir().ok();
    Folders {
        appdata: p.data_dir().ok(),
        local_low: local.as_ref().and_then(|l| l.parent()).map(|a| a.join("LocalLow")),
        local_appdata: local,
        documents: p.document_dir().ok(),
        saved_games: home.as_ref().map(|h| h.join("Saved Games")),
        home,
        steam: steam_root(),
    }
}

#[cfg(windows)]
fn steam_root() -> Option<PathBuf> {
    aurum_library::scan::steam::SteamScanner::detect().map(|s| s.steam_root)
}
#[cfg(not(windows))]
fn steam_root() -> Option<PathBuf> {
    None
}

fn steam_appid(g: &Game) -> Option<u32> {
    if g.source != Source::Steam {
        return None;
    }
    g.id.0.strip_prefix("steam:")?.parse().ok()
}

/// One game whose saves this screen handles.
struct Target {
    id: String,
    name: String,
    known: Option<&'static Known>,
    game: Option<Game>,
    settings: SaveSettings,
    roots: Vec<Root>,
    steam_cloud: bool,
}

impl Target {
    fn view<'a>(&'a self) -> backup::Game<'a> {
        backup::Game { id: &self.id, name: &self.name, roots: &self.roots }
    }
}

fn build(id: String, name: String, known: Option<&'static Known>, game: Option<Game>, settings: SaveSettings, f: &Folders) -> Target {
    let roots = if !settings.folders.is_empty() {
        db::custom_roots(&settings.folders)
    } else if let Some(k) = known {
        db::roots(k, f, game.as_ref().map(|g| g.install_dir.as_path()))
    } else {
        Vec::new()
    };
    let mut apps: Vec<u32> = known.map(|k| k.steam.to_vec()).unwrap_or_default();
    apps.extend(game.as_ref().and_then(steam_appid));
    let steam_cloud = known.is_some_and(|k| k.steam_cloud) || db::steam_cloud_in_use(f.steam.as_deref(), &apps);
    Target { id, name, known, game, settings, roots, steam_cloud }
}

fn settings_of(s: &AppState, id: &str) -> Option<SaveSettings> {
    s.store.saves.get(&GameId(id.to_owned())).cloned()
}

fn library_target(s: &AppState, g: &Game, f: &Folders) -> Target {
    let known = db::find(&g.name, steam_appid(g));
    build(g.id.0.clone(), g.name.clone(), known, Some(g.clone()), settings_of(s, &g.id.0).unwrap_or_default(), f)
}

fn target(s: &AppState, f: &Folders, id: &str) -> Result<Target, String> {
    if let Some(k) = id.strip_prefix("db:").and_then(db::by_id) {
        return Ok(build(id.to_owned(), k.name.to_owned(), Some(k), None, settings_of(s, id).unwrap_or_default(), f));
    }
    let g = s.games.iter().find(|g| g.id.0 == id).ok_or("game not found")?;
    Ok(library_target(s, g, f))
}

/// `<data>/saves/<id with only safe characters>`.
fn dir_of(data: &Path, id: &str) -> PathBuf {
    let safe: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '.' { c } else { '_' }).take(100).collect();
    data.join("saves").join(safe)
}

#[derive(Serialize)]
pub struct RootView {
    label: String,
    path: String,
}

#[derive(Serialize)]
pub struct SaveGame {
    id: String,
    name: String,
    /// in the library (false: found on this PC, not added to the library)
    in_library: bool,
    /// a game the list of known save places has
    known: bool,
    roots: Vec<RootView>,
    settings: SaveSettings,
    /// stored apart from the defaults
    configured: bool,
    steam_cloud: bool,
    count: usize,
    /// the history's size on disk
    bytes: u64,
    last: Option<u64>,
    /// started from here and still running
    running: bool,
}

fn view(s: &AppState, t: &Target) -> SaveGame {
    let hist = backup::list(&dir_of(&s.data_dir, &t.id));
    SaveGame {
        id: t.id.clone(),
        name: t.name.clone(),
        in_library: t.game.is_some(),
        known: t.known.is_some(),
        roots: t.roots.iter().map(|r| RootView { label: r.label.clone(), path: r.path.to_string_lossy().into_owned() }).collect(),
        settings: t.settings.clone(),
        configured: settings_of(s, &t.id).is_some(),
        steam_cloud: t.steam_cloud,
        count: hist.len(),
        bytes: hist.iter().map(|e| e.size).sum(),
        last: hist.first().map(|e| e.created),
        running: s.running.as_ref().is_some_and(|(id, _)| id == &t.id),
    }
}

/// Library games with save folders found (or picked, or backed up before), then known games found on
/// this PC that aren't in the library.
#[tauri::command]
pub async fn saves_list(app: AppHandle) -> Result<Vec<SaveGame>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let f = folders(&app);
        let state = app.state::<SharedState>();
        let s = lock(&state)?;
        let mut out = Vec::new();
        let mut covered = HashSet::new();
        for g in &s.games {
            let t = library_target(&s, g, &f);
            if let Some(k) = t.known {
                covered.insert(k.id);
            }
            let has_history = dir_of(&s.data_dir, &t.id).is_dir();
            if !t.roots.is_empty() || settings_of(&s, &t.id).is_some() || has_history {
                out.push(view(&s, &t));
            }
        }
        for k in db::KNOWN.iter().filter(|k| !covered.contains(k.id)) {
            let t = target(&s, &f, &format!("db:{}", k.id))?;
            if !t.roots.is_empty() || dir_of(&s.data_dir, &t.id).is_dir() {
                out.push(view(&s, &t));
            }
        }
        out.sort_by_key(|g| g.name.to_lowercase());
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn saves_history(id: String, app: AppHandle) -> Result<Vec<Entry>, String> {
    let state = app.state::<SharedState>();
    let s = lock(&state)?;
    target(&s, &folders(&app), &id)?;
    Ok(backup::list(&dir_of(&s.data_dir, &id)))
}

#[derive(Serialize)]
pub struct BackedUp {
    /// false: nothing changed since the newest backup
    made: bool,
    entry: Entry,
    /// old backups removed to stay within the limits
    pruned: Vec<String>,
}

/// The target and where its backups go, read under the lock and used after it.
fn prepare(app: &AppHandle, id: &str) -> Result<(Target, PathBuf), String> {
    let state = app.state::<SharedState>();
    let s = lock(&state)?;
    let t = target(&s, &folders(app), id)?;
    if t.roots.is_empty() {
        return Err("No save folders found for this game; pick them in its settings".into());
    }
    Ok((t, dir_of(&s.data_dir, id)))
}

fn run_backup(t: &Target, dir: &Path, reason: Reason) -> Result<BackedUp, String> {
    let made = backup::backup(dir, &t.view(), reason, now()).map_err(err)?;
    let pruned = backup::prune(dir, t.settings.max_count as usize, u64::from(t.settings.max_mb) * 1024 * 1024);
    Ok(match made {
        Made::New(entry) => BackedUp { made: true, entry, pruned },
        Made::Unchanged(entry) => BackedUp { made: false, entry, pruned },
    })
}

#[tauri::command]
pub async fn saves_backup(id: String, app: AppHandle) -> Result<BackedUp, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (t, dir) = prepare(&app, &id)?;
        let _busy = begin(&id)?;
        run_backup(&t, &dir, Reason::Manual)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Running here, or a process from the game's folder is open.
fn game_running(app: &AppHandle, t: &Target) -> bool {
    let here = app.state::<SharedState>().lock().is_ok_and(|s| s.running.as_ref().is_some_and(|(id, _)| id == &t.id));
    here || t.game.as_ref().is_some_and(|g| !g.install_dir.as_os_str().is_empty() && SysProcesses.processes().iter().any(|p| matches_game(&p.exe, g)))
}

#[derive(Serialize)]
pub struct RestoreDone {
    /// the backup holding the saves as they were just before
    safety: Option<String>,
}

#[tauri::command]
pub async fn saves_restore(id: String, file: String, app: AppHandle) -> Result<RestoreDone, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (t, dir) = prepare(&app, &id)?;
        if game_running(&app, &t) {
            return Err("Close the game before restoring its saves".into());
        }
        let _busy = begin(&id)?;
        let r = backup::restore(&dir, &file, &t.view(), now()).map_err(err)?;
        backup::prune(&dir, t.settings.max_count as usize, u64::from(t.settings.max_mb) * 1024 * 1024);
        Ok(RestoreDone { safety: r.safety })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The full check of one backup; Ok means every file matches its checksum.
#[tauri::command]
pub async fn saves_verify(id: String, file: String, app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = {
            let state = app.state::<SharedState>();
            let s = lock(&state)?;
            target(&s, &folders(&app), &id)?;
            dir_of(&s.data_dir, &id)
        };
        if backup::backup_file(&dir, &file).is_none() {
            return Err(err(SaveError::NotFound));
        }
        backup::verify(&dir.join(&file)).map(|_| ()).map_err(err)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn history_dir(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let state = app.state::<SharedState>();
    let s = lock(&state)?;
    target(&s, &folders(app), id)?;
    Ok(dir_of(&s.data_dir, id))
}

#[tauri::command]
pub fn saves_favorite(id: String, file: String, on: bool, app: AppHandle) -> Result<(), String> {
    backup::set_favorite(&history_dir(&app, &id)?, &file, on).map_err(err)
}

#[tauri::command]
pub fn saves_delete(id: String, file: String, app: AppHandle) -> Result<(), String> {
    let dir = history_dir(&app, &id)?;
    let _busy = begin(&id)?;
    backup::delete(&dir, &file).map_err(err)
}

/// Saves a game's backup settings (cleaned up) and returns the game as it now looks.
#[tauri::command]
pub fn saves_settings(id: String, settings: SaveSettings, app: AppHandle, state: State<SharedState>) -> Result<SaveGame, String> {
    let settings = settings.sanitized();
    let f = folders(&app);
    let mut s = lock(&state)?;
    target(&s, &f, &id)?;
    let mut next = s.store.clone();
    next.saves.insert(GameId(id.clone()), settings.clone());
    next.save(&store_path(&s.data_dir)).map_err(|e| e.to_string())?;
    s.store = next;
    let t = target(&s, &f, &id)?;
    let dir = dir_of(&s.data_dir, &id);
    if dir.is_dir() {
        backup::prune(&dir, settings.max_count as usize, u64::from(settings.max_mb) * 1024 * 1024);
    }
    Ok(view(&s, &t))
}

fn zip_path(p: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(p);
    if !path.is_absolute() || !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) {
        return Err("Pick a .zip file".into());
    }
    Ok(path)
}

/// Adds a backup made elsewhere (by SOV, on this or another PC) to the game's history.
#[tauri::command]
pub async fn saves_import(id: String, path: String, app: AppHandle) -> Result<Entry, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let src = zip_path(&path)?;
        let (t, dir) = prepare(&app, &id)?;
        let _busy = begin(&id)?;
        let m = backup::verify(&src).map_err(|e| match e {
            SaveError::Corrupt(_) => "That file isn't a SOV save backup, or it's damaged".to_owned(),
            other => err(other),
        })?;
        backup::fit(&m, &t.roots).map_err(err)?;
        let (_, entry) = backup::import(&dir, &src).map_err(err)?;
        Ok(entry)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Copies a backup into `folder` as `<game> <date>.zip` (a number added if that's taken); returns the path.
#[tauri::command]
pub async fn saves_export(id: String, file: String, folder: String, app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let folder = PathBuf::from(folder);
        if !folder.is_absolute() || !folder.is_dir() {
            return Err("Folder not found".into());
        }
        let (name, dir) = {
            let state = app.state::<SharedState>();
            let s = lock(&state)?;
            let t = target(&s, &folders(&app), &id)?;
            (t.name, dir_of(&s.data_dir, &id))
        };
        let entry = backup::list(&dir).into_iter().find(|e| e.file == file).ok_or_else(|| err(SaveError::NotFound))?;
        let dest = backup::export_path(&folder, &name, entry.created);
        backup::export(&dir, &file, &dest).map_err(err)?;
        Ok(dest.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn saves_open(id: String, which: Option<String>, app: AppHandle) -> Result<(), String> {
    let dir = match which {
        // one of the game's save folders, by label
        Some(label) => {
            let (t, _) = prepare(&app, &id)?;
            t.roots.into_iter().find(|r| r.label == label).map(|r| r.path).ok_or("Folder not found")?
        }
        None => {
            let d = history_dir(&app, &id)?;
            std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
            d
        }
    };
    crate::shell::folder(&dir)
}

#[derive(Clone, Serialize)]
struct Progress<'a> {
    id: &'a str,
    name: &'a str,
    reason: Reason,
    /// "start" (a new backup is being written), "done" or "error"
    step: &'a str,
    message: Option<String>,
}

/// The automatic backup around a launch: only when it's on, the game has save folders and something
/// changed. Errors are told to the app and logged; they never stop the game.
fn auto(app: &AppHandle, id: &str, reason: Reason) {
    let Ok((t, dir)) = prepare(app, id) else { return };
    if !t.settings.auto {
        return;
    }
    let Ok(_busy) = begin(id) else { return };
    let emit = |step: &str, message: Option<String>| {
        let _ = app.emit("saves-progress", Progress { id, name: &t.name, reason, step, message });
    };
    match backup::changed(&dir, &t.view()) {
        Ok(false) | Err(SaveError::NoSaves) => return,
        Ok(true) => emit("start", None),
        Err(e) => {
            log::warn!("save backup check for {}: {e}", t.name);
            emit("error", Some(err(e)));
            return;
        }
    }
    match run_backup(&t, &dir, reason) {
        Ok(_) => emit("done", None),
        Err(e) => {
            log::warn!("save backup for {}: {e}", t.name);
            emit("error", Some(e));
        }
    }
}

/// Before a library game starts (the launch waits for it).
pub fn before_launch(app: &AppHandle, id: &str) {
    auto(app, id, Reason::BeforeLaunch);
}

/// After the game closed.
pub fn after_exit(app: &AppHandle, id: &str) {
    auto(app, id, Reason::AfterExit);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_folders_use_safe_names() {
        let d = dir_of(Path::new("/data"), "steam:105600");
        assert_eq!(d, Path::new("/data/saves/steam_105600"));
        assert_eq!(dir_of(Path::new("/d"), "db:../../x"), Path::new("/d/saves/db_.._.._x"));
        assert_eq!(dir_of(Path::new("/d"), "db:../../x").parent(), Some(Path::new("/d/saves")));
    }

    #[test]
    fn only_absolute_zip_paths_pass() {
        assert!(zip_path("relative.zip").is_err());
        assert!(zip_path("C:\\x\\a.txt").is_err());
        #[cfg(windows)]
        assert!(zip_path("C:\\x\\a.ZIP").is_ok());
    }
}
