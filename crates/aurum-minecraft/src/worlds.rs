//! A profile's single-player worlds (`saves/`) and their zip backups (`.doki/backups/`, automatic ones in `.doki/backups/auto/`).
//! Nothing here deletes a world: restoring moves the current one to `.doki/trash/` after backing it up.
//! Symbolic links and junctions are never followed: a world containing one is refused, not half-copied.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use crate::McError;

/// Manual backups kept per world; older ones are removed when a new one is made.
pub const KEEP: usize = 5;
/// Automatic (pre-launch) backups kept per world, counted apart from the manual ones.
pub const AUTO_KEEP: usize = 3;
/// World icons are 64x64 in the game; anything bigger than this is not read.
const ICON_MAX_BYTES: u64 = 64 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct World {
    pub folder: String,
    /// unix seconds, from `level.dat`
    pub last_played: Option<u64>,
    pub size: u64,
    /// `data:image/png;base64,…` of a validated `icon.png`, else absent (the UI draws a fallback)
    pub icon: Option<String>,
    pub backups: Vec<Backup>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Backup {
    pub file: String,
    /// unix seconds
    pub time: u64,
    pub size: u64,
    /// made by the pre-launch automatic backup
    pub auto: bool,
}

fn saves(instance: &Path) -> PathBuf {
    instance.join("saves")
}

fn backups_dir(instance: &Path) -> PathBuf {
    instance.join(".doki").join("backups")
}

fn auto_dir(instance: &Path) -> PathBuf {
    backups_dir(instance).join("auto")
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// A world folder or backup file name: one plain path component.
fn check_name(name: &str) -> Result<(), McError> {
    let bad = name.is_empty() || name.contains(['/', '\\', ':']) || name == "." || name == ".." || name.starts_with('.');
    if bad {
        return Err(McError::Invalid("Invalid world name".into()));
    }
    Ok(())
}

/// A symbolic link or (on Windows) any reparse point such as a junction.
fn is_link(p: &Path) -> bool {
    let Ok(m) = std::fs::symlink_metadata(p) else { return false };
    #[cfg(windows)]
    if std::os::windows::fs::MetadataExt::file_attributes(&m) & 0x400 != 0 {
        return true;
    }
    m.file_type().is_symlink()
}

fn check_roots(instance: &Path) -> Result<(), McError> {
    let doki = instance.join(".doki");
    for path in [instance.to_owned(), saves(instance), doki.clone(), backups_dir(instance), auto_dir(instance), doki.join("trash")] {
        if is_link(&path) {
            return Err(McError::Invalid("Linked world or backup folder".into()));
        }
    }
    Ok(())
}

fn dir_size(p: &Path) -> u64 {
    std::fs::read_dir(p)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| {
            if is_link(&e.path()) {
                return 0;
            }
            match e.file_type() {
                Ok(t) if t.is_dir() => dir_size(&e.path()),
                _ => e.metadata().map(|m| m.len()).unwrap_or(0),
            }
        })
        .sum()
}

fn modified(p: &Path) -> Option<u64> {
    p.metadata().ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok().map(|d| d.as_secs())
}

/// Newest file change in the world, ignoring `session.lock` and links.
fn newest_change(dir: &Path, root: &Path) -> u64 {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| !is_link(&e.path()) && !(dir == root && e.file_name() == "session.lock"))
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => newest_change(&e.path(), root),
            _ => modified(&e.path()).unwrap_or(0),
        })
        .max()
        .unwrap_or(0)
}

fn b64(d: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(d.len() / 3 * 4 + 4);
    for c in d.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            s.push(if i <= c.len() { A[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    s
}

/// The world's `icon.png` as a data URL, only if it is a small, well-formed PNG (signature, IHDR size, IEND end).
fn icon(world: &Path) -> Option<String> {
    let p = world.join("icon.png");
    if is_link(&p) || p.metadata().ok()?.len() > ICON_MAX_BYTES {
        return None;
    }
    let d = std::fs::read(&p).ok()?;
    let ok = crate::offline::skin::valid_png(&d) && d.ends_with(b"\0\0\0\0IEND\xaeB`\x82");
    ok.then(|| format!("data:image/png;base64,{}", b64(&d)))
}

/// Backups of `folder` in `dir`, newest first. Name: `<folder>-<unix>.zip`.
fn backups_in(dir: &Path, folder: &str, auto: bool) -> Vec<Backup> {
    let prefix = format!("{folder}-");
    let mut v: Vec<Backup> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            if is_link(&e.path()) || !e.file_type().ok()?.is_file() { return None; }
            let file = e.file_name().to_string_lossy().into_owned();
            let time = file.strip_prefix(&prefix)?.strip_suffix(".zip")?.parse().ok()?;
            Some(Backup { size: e.metadata().map(|m| m.len()).unwrap_or(0), file, time, auto })
        })
        .collect();
    v.sort_by_key(|b| std::cmp::Reverse(b.time));
    v
}

/// Manual and automatic backups of `folder`, newest first.
fn backups_of(instance: &Path, folder: &str) -> Vec<Backup> {
    let mut v = backups_in(&backups_dir(instance), folder, false);
    v.extend(backups_in(&auto_dir(instance), folder, true));
    v.sort_by_key(|b| std::cmp::Reverse(b.time));
    v
}

/// Every world (a `saves` folder with `level.dat`), most recently played first.
pub fn list(instance: &Path) -> Vec<World> {
    if check_roots(instance).is_err() { return vec![]; }
    let mut v: Vec<World> = std::fs::read_dir(saves(instance))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| !is_link(&e.path()) && !is_link(&e.path().join("level.dat")) && e.path().join("level.dat").is_file())
        .map(|e| {
            let folder = e.file_name().to_string_lossy().into_owned();
            World {
                last_played: modified(&e.path().join("level.dat")),
                size: dir_size(&e.path()),
                icon: icon(&e.path()),
                backups: backups_of(instance, &folder),
                folder,
            }
        })
        .collect();
    v.sort_by_key(|w| std::cmp::Reverse(w.last_played));
    v
}

fn add_dir(z: &mut zip::ZipWriter<std::fs::File>, root: &Path, dir: &Path) -> Result<(), McError> {
    for e in std::fs::read_dir(dir)? {
        let e = e?;
        let p = e.path();
        if is_link(&p) {
            return Err(McError::Invalid("The world contains a symbolic link or junction, so it cannot be backed up safely".into()));
        }
        let rel = p.strip_prefix(root).map_err(|e| McError::Invalid(e.to_string()))?.to_string_lossy().replace('\\', "/");
        if e.file_type()?.is_dir() {
            add_dir(z, root, &p)?;
        } else if rel != "session.lock" {
            // session.lock is held open by a running game and means nothing in a copy.
            z.start_file(rel, zip::write::SimpleFileOptions::default()).map_err(|e| McError::Invalid(e.to_string()))?;
            let mut f = std::fs::File::open(&p)?;
            std::io::copy(&mut f, z)?;
        }
    }
    Ok(())
}

/// Zips the world into `dir` as `<folder>-<unix>.zip`. Written to `.part`, re-opened and checked, then renamed:
/// a crash or full disk never leaves a file that looks like a backup.
fn zip_world(instance: &Path, folder: &str, dir: &Path) -> Result<Backup, McError> {
    check_roots(instance)?;
    check_name(folder)?;
    let world = saves(instance).join(folder);
    if is_link(&world) {
        return Err(McError::Invalid("The world folder is a symbolic link or junction, so it cannot be backed up safely".into()));
    }
    if !world.join("level.dat").is_file() {
        return Err(McError::NotFound("World not found".into()));
    }
    std::fs::create_dir_all(dir)?;
    // Two backups in the same second would share a name: the later one waits for the next free second.
    let mut time = now();
    while dir.join(format!("{folder}-{time}.zip")).exists() {
        time += 1;
    }
    let file = format!("{folder}-{time}.zip");
    let part = tempfile::Builder::new().suffix(".zip.part").tempfile_in(dir)?;
    let mut z = zip::ZipWriter::new(part.reopen()?);
    add_dir(&mut z, &world, &world)?;
    z.finish().map_err(|e| McError::Invalid(e.to_string()))?.sync_all()?;
    {
        let mut check = zip::ZipArchive::new(part.reopen()?).map_err(|e| McError::Invalid(e.to_string()))?;
        check.by_name("level.dat").map_err(|_| McError::Invalid("The new backup is incomplete".into()))?;
    }
    part.persist_noclobber(dir.join(&file)).map_err(|e| e.error)?;
    let size = dir.join(&file).metadata().map(|m| m.len()).unwrap_or(0);
    Ok(Backup { file, time, size, auto: dir == auto_dir(instance) })
}

fn prune(dir: &Path, folder: &str, keep: usize, auto: bool) {
    for old in backups_in(dir, folder, auto).into_iter().skip(keep) {
        let _ = std::fs::remove_file(dir.join(old.file));
    }
}

/// Zips the world into `.doki/backups`, then keeps only the newest `KEEP` manual ones.
pub fn backup(instance: &Path, folder: &str) -> Result<Backup, McError> {
    let b = zip_world(instance, folder, &backups_dir(instance))?;
    prune(&backups_dir(instance), folder, KEEP, false);
    Ok(b)
}

/// Backs up every world that changed since its newest backup (manual or automatic), into `.doki/backups/auto`,
/// keeping `AUTO_KEEP` per world. Manual backups are never touched. Returns the folders backed up;
/// the first failure stops it, naming the world.
pub fn auto_backup(instance: &Path) -> Result<Vec<String>, McError> {
    check_roots(instance)?;
    let dir = auto_dir(instance);
    let mut done = Vec::new();
    let entries = match std::fs::read_dir(saves(instance)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(done),
        Err(e) => return Err(e.into()),
    };
    for entry in entries {
        let world = entry?.path();
        if is_link(&world) || is_link(&world.join("level.dat")) {
            return Err(McError::Invalid("Linked world folder".into()));
        }
        if !world.join("level.dat").try_exists()? { continue; }
        let folder = world.file_name().and_then(|s| s.to_str()).ok_or_else(|| McError::Invalid("Invalid world name".into()))?;
        let backups = backups_of(instance, folder);
        let latest = backups.iter().map(|b| b.time).max();
        if latest.is_some_and(|t| newest_change(&world, &world) <= t) {
            continue;
        }
        zip_world(instance, folder, &dir).map_err(|e| McError::Invalid(format!("{}: {}", folder, e)))?;
        prune(&dir, folder, AUTO_KEEP, true);
        done.push(folder.to_owned());
    }
    Ok(done)
}

/// Puts a backup back (`auto`: one from `.doki/backups/auto`). The current world is backed up first and then
/// moved to `.doki/trash`, so restoring can itself be undone.
pub fn restore(instance: &Path, folder: &str, file: &str, auto: bool) -> Result<(), McError> {
    check_roots(instance)?;
    check_name(folder)?;
    check_name(file)?;
    let dir = if auto { auto_dir(instance) } else { backups_dir(instance) };
    if !backups_in(&dir, folder, auto).iter().any(|b| b.file == file) {
        return Err(McError::NotFound("Backup not found".into()));
    }
    let world = saves(instance).join(folder);
    if is_link(&world) {
        return Err(McError::Invalid("The world folder is a symbolic link or junction, so it cannot be replaced safely".into()));
    }
    // Unpacked beside the world first: a broken zip never touches the world.
    std::fs::create_dir_all(saves(instance))?;
    let fresh = tempfile::Builder::new().prefix(".restore-").tempdir_in(saves(instance))?;
    unzip(&dir.join(file), fresh.path())?;
    let mut previous = None;
    if world.try_exists()? {
        backup(instance, folder)?;
        let trash = instance.join(".doki").join("trash");
        std::fs::create_dir_all(&trash)?;
        let archived = trash.join(format!("{folder}-{}", now()));
        if archived.try_exists()? {
            return Err(McError::Invalid("Please retry restore in a second".into()));
        }
        std::fs::rename(&world, &archived)?;
        previous = Some(archived);
    }
    if let Err(e) = std::fs::rename(fresh.path(), &world) {
        if let Some(old) = previous { std::fs::rename(old, &world)?; }
        return Err(e.into());
    }
    let _ = fresh.keep();
    Ok(())
}

fn unzip(zip_path: &Path, to: &Path) -> Result<(), McError> {
    let mut z = zip::ZipArchive::new(std::fs::File::open(zip_path)?).map_err(|e| McError::Invalid(format!("Backup is damaged: {e}")))?;
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| McError::Invalid(format!("Backup is damaged: {e}")))?;
        // enclosed_name refuses `..` and absolute paths.
        let Some(rel) = f.enclosed_name() else { return Err(McError::Invalid("Unsafe path in backup".into())) };
        if f.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000) {
            return Err(McError::Invalid("Unsafe link in backup".into()));
        }
        let out = to.join(rel);
        if f.is_dir() {
            std::fs::create_dir_all(&out)?;
            continue;
        }
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut file = std::fs::File::create_new(&out)?;
        std::io::copy(&mut f, &mut file)?;
        file.flush()?;
    }
    if !to.join("level.dat").is_file() {
        return Err(McError::Invalid("Backup is damaged: no level.dat".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn world(inst: &Path, name: &str, body: &[u8]) {
        let w = inst.join("saves").join(name);
        std::fs::create_dir_all(w.join("region")).unwrap();
        std::fs::write(w.join("level.dat"), body).unwrap();
        std::fs::write(w.join("region/r.0.0.mca"), body).unwrap();
        std::fs::write(w.join("session.lock"), b"lock").unwrap();
    }

    /// Marks the world as changed `secs` from now (the backup's own time is "now").
    fn touch(inst: &Path, name: &str, secs: u64) {
        let f = std::fs::OpenOptions::new().write(true).open(inst.join("saves").join(name).join("region/r.0.0.mca")).unwrap();
        f.set_modified(SystemTime::now() + std::time::Duration::from_secs(secs)).unwrap();
    }

    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut d = Vec::new();
        let mut enc = png::Encoder::new(&mut d, w, h);
        enc.set_color(png::ColorType::Grayscale);
        enc.write_header().unwrap().write_image_data(&vec![0; (w*h) as usize]).unwrap();
        d
    }

    #[test]
    fn backup_restore_round_trip_keeps_the_replaced_world() {
        let t = tempfile::tempdir().unwrap();
        let inst = t.path();
        world(inst, "Home", b"v1");
        let b = backup(inst, "Home").unwrap();
        // Play on: the world changes.
        std::fs::write(inst.join("saves/Home/level.dat"), b"v2").unwrap();
        restore(inst, "Home", &b.file, false).unwrap();
        assert_eq!(std::fs::read(inst.join("saves/Home/level.dat")).unwrap(), b"v1");
        assert_eq!(std::fs::read(inst.join("saves/Home/region/r.0.0.mca")).unwrap(), b"v1");
        assert!(!inst.join("saves/Home/session.lock").exists());
        // The v2 world is in the trash and also got a backup of its own.
        let trashed = std::fs::read_dir(inst.join(".doki/trash")).unwrap().count();
        assert_eq!(trashed, 1);
        assert_eq!(list(inst)[0].backups.len(), 2);
    }

    #[test]
    fn only_the_newest_backups_are_kept() {
        let t = tempfile::tempdir().unwrap();
        world(t.path(), "W", b"x");
        for _ in 0..KEEP + 2 {
            backup(t.path(), "W").unwrap();
        }
        assert_eq!(list(t.path())[0].backups.len(), KEEP);
    }

    #[test]
    fn names_that_leave_the_folder_are_refused() {
        let t = tempfile::tempdir().unwrap();
        for bad in ["..", "../x", "a\\b", ".doki", ""] {
            assert!(backup(t.path(), bad).is_err(), "{bad}");
        }
        world(t.path(), "W", b"x");
        assert!(restore(t.path(), "W", "../../evil.zip", false).is_err());
        assert!(restore(t.path(), "W", "W-1.zip", false).is_err()); // not an existing backup
    }

    #[test]
    fn auto_backup_only_covers_changed_worlds() {
        let t = tempfile::tempdir().unwrap();
        let inst = t.path();
        world(inst, "A", b"a");
        world(inst, "B", b"b");
        assert_eq!(auto_backup(inst).unwrap().len(), 2);
        // Nothing changed since: nothing to do.
        assert!(auto_backup(inst).unwrap().is_empty());
        touch(inst, "B", 100);
        assert_eq!(auto_backup(inst).unwrap(), ["B"]);
        let w = list(inst);
        assert!(w.iter().all(|w| w.backups.iter().all(|b| b.auto)));
        assert_eq!(w.iter().find(|w| w.folder == "A").unwrap().backups.len(), 1);
    }

    #[test]
    fn auto_backups_are_capped_and_leave_manual_ones_alone() {
        let t = tempfile::tempdir().unwrap();
        let inst = t.path();
        world(inst, "W", b"x");
        let manual = backup(inst, "W").unwrap();
        for i in 1..=AUTO_KEEP as u64 + 2 {
            touch(inst, "W", i * 100);
            assert_eq!(auto_backup(inst).unwrap(), ["W"]);
        }
        let b = &list(inst)[0].backups;
        assert_eq!(b.iter().filter(|b| b.auto).count(), AUTO_KEEP);
        assert!(b.iter().any(|b| !b.auto && b.file == manual.file));
        // Manual backups never take the place of the automatic limit, nor the other way round.
        for _ in 0..KEEP + 1 {
            backup(inst, "W").unwrap();
        }
        assert_eq!(list(inst)[0].backups.iter().filter(|b| b.auto).count(), AUTO_KEEP);
    }

    #[test]
    fn an_automatic_backup_restores_from_its_own_folder() {
        let t = tempfile::tempdir().unwrap();
        let inst = t.path();
        world(inst, "W", b"v1");
        auto_backup(inst).unwrap();
        let b = list(inst).remove(0).backups.remove(0);
        assert!(b.auto && inst.join(".doki/backups/auto").join(&b.file).is_file());
        std::fs::write(inst.join("saves/W/level.dat"), b"v2").unwrap();
        assert!(restore(inst, "W", &b.file, false).is_err()); // not a manual backup
        restore(inst, "W", &b.file, true).unwrap();
        assert_eq!(std::fs::read(inst.join("saves/W/level.dat")).unwrap(), b"v1");
    }

    #[test]
    fn a_broken_backup_never_touches_the_world() {
        let t = tempfile::tempdir().unwrap();
        let inst = t.path();
        world(inst, "W", b"keep");
        let b = backup(inst, "W").unwrap();
        let path = inst.join(".doki/backups").join(&b.file);
        let bytes = std::fs::read(&path).unwrap();
        std::fs::write(&path, &bytes[..bytes.len() / 2]).unwrap(); // half-written file
        assert!(restore(inst, "W", &b.file, false).is_err());
        std::fs::write(&path, b"").unwrap();
        assert!(restore(inst, "W", &b.file, false).is_err());
        assert_eq!(std::fs::read(inst.join("saves/W/level.dat")).unwrap(), b"keep");
        assert!(!inst.join(".doki/trash").exists());
        assert_eq!(std::fs::read_dir(inst.join("saves")).unwrap().count(), 1); // no .restore- leftovers
    }

    #[test]
    fn unfinished_part_files_are_not_backups() {
        let t = tempfile::tempdir().unwrap();
        let inst = t.path();
        world(inst, "W", b"x");
        std::fs::create_dir_all(inst.join(".doki/backups")).unwrap();
        std::fs::write(inst.join(".doki/backups/W-5.zip.part"), b"half").unwrap();
        assert!(list(inst)[0].backups.is_empty());
        backup(inst, "W").unwrap();
        assert!(inst.join(".doki/backups/W-5.zip.part").exists());
    }

    #[cfg(unix)]
    #[test]
    fn links_are_refused_not_followed() {
        let t = tempfile::tempdir().unwrap();
        let inst = t.path();
        world(inst, "W", b"x");
        let outside = t.path().join("secret");
        std::fs::write(&outside, b"s").unwrap();
        std::os::unix::fs::symlink(&outside, inst.join("saves/W/link")).unwrap();
        assert!(backup(inst, "W").is_err());
        assert!(auto_backup(inst).is_err());
        assert!(!inst.join(".doki/backups/auto").read_dir().map(|mut d| d.any(|e| e.unwrap().file_name().to_string_lossy().ends_with(".zip"))).unwrap_or(false));
    }

    #[test]
    fn icons_are_only_small_valid_pngs() {
        let t = tempfile::tempdir().unwrap();
        let inst = t.path();
        world(inst, "W", b"x");
        let p = inst.join("saves/W/icon.png");
        assert_eq!(list(inst)[0].icon, None);
        std::fs::write(&p, png(64, 64)).unwrap();
        assert!(list(inst)[0].icon.as_deref().unwrap().starts_with("data:image/png;base64,iVBORw0KGgo"));
        std::fs::write(&p, png(128, 128)).unwrap(); // too big a picture
        assert_eq!(list(inst)[0].icon, None);
        std::fs::write(&p, b"<svg onload=alert(1)>").unwrap(); // not a PNG
        assert_eq!(list(inst)[0].icon, None);
        let mut cut = png(64, 64);
        cut.truncate(cut.len() - 4); // cut off
        std::fs::write(&p, cut).unwrap();
        assert_eq!(list(inst)[0].icon, None);
        std::fs::write(&p, vec![0u8; 70_000]).unwrap(); // too many bytes
        assert_eq!(list(inst)[0].icon, None);
    }

    #[test]
    fn base64_matches_known_values() {
        assert_eq!(b64(b""), "");
        assert_eq!(b64(b"f"), "Zg==");
        assert_eq!(b64(b"fo"), "Zm8=");
        assert_eq!(b64(b"foo"), "Zm9v");
        assert_eq!(b64(b"foob"), "Zm9vYg==");
    }
}
