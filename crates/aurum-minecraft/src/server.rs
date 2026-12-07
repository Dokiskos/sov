//! A local dedicated server for a profile, in `<instance>/server`: Fabric's server launcher, the
//! profile's mods that run on a server (friends reach it through playit.gg, see the app). The world
//! lives there too and is never touched by this module.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::modrinth::Modrinth;
use crate::mods::ModIndex;
use crate::McError;

/// e4mc on Modrinth: left off the server, which is reached through playit (e4mc would open a
/// second public address). The client keeps it for Open to LAN.
pub const E4MC: &str = "qANg5Jrr";
const PLACED: &str = ".sovereign-server.json";

pub fn server_dir(instance: &Path) -> PathBuf {
    instance.join("server")
}

pub fn eula_accepted(dir: &Path) -> bool {
    std::fs::read_to_string(dir.join("eula.txt")).is_ok_and(|s| s.lines().any(|l| l.trim() == "eula=true"))
}

/// Written only after the user ticks the EULA box in the app.
pub fn accept_eula(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join("eula.txt"), "# Accepted by the player in Sovereign Client: https://aka.ms/MinecraftEULA\neula=true\n")
}

/// The mod files this launcher put in `server/mods`; anything else there is the user's and stays.
#[derive(Serialize, Deserialize, Default)]
struct Placed {
    mods: Vec<String>,
}

/// Makes `server/mods` hold `wanted` (copied from the profile's `mods`): adds the missing ones and
/// removes only files this launcher placed earlier that are no longer wanted (such as the e4mc an
/// older version added).
fn sync_mods(instance: &Path, dir: &Path, wanted: &[String]) -> Result<(), McError> {
    let mods = dir.join("mods");
    std::fs::create_dir_all(&mods)?;
    let placed_path = dir.join(PLACED);
    let mut placed: Placed = std::fs::read(&placed_path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    for old in placed.mods.iter().filter(|f| !wanted.contains(f)) {
        let _ = std::fs::remove_file(mods.join(old));
    }
    for f in wanted {
        let to = mods.join(f);
        if !to.is_file() {
            std::fs::copy(instance.join("mods").join(f), &to)?;
        }
    }
    placed.mods = wanted.to_vec();
    aurum_library::write_atomic(&placed_path, &serde_json::to_vec_pretty(&placed).unwrap_or_default())?;
    Ok(())
}

/// The few `server.properties` values the launcher shows; every other line of the file is kept.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Settings {
    /// world folder inside the server folder
    pub level: String,
    pub difficulty: String,
    pub gamemode: String,
    pub pvp: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { level: "world".into(), difficulty: "normal".into(), gamemode: "survival".into(), pvp: true }
    }
}

const PROPS: &str = "server.properties";

/// The server writes this file as ISO-8859-1 (raw bytes for letters like ü), which is not UTF-8:
/// such a file is decoded byte by byte instead of being treated as empty.
fn read_props(dir: &Path) -> String {
    let bytes = std::fs::read(dir.join(PROPS)).unwrap_or_default();
    String::from_utf8(bytes).unwrap_or_else(|e| e.into_bytes().iter().map(|&b| b as char).collect())
}

/// Non-ASCII as `\uXXXX`: the properties format decodes that the same whichever encoding it reads with.
fn escape(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            for u in c.encode_utf16(&mut [0; 2]) {
                out.push_str(&format!("\\u{u:04x}"));
            }
        }
    }
    out
}

fn unescape(s: &str) -> String {
    let mut units = Vec::new();
    let mut rest = s;
    while let Some(c) = rest.chars().next() {
        match rest.strip_prefix("\\u").and_then(|r| r.get(..4)).and_then(|h| u16::from_str_radix(h, 16).ok()) {
            Some(u) => {
                units.push(u);
                rest = &rest[6..];
            }
            None => {
                units.extend(c.encode_utf16(&mut [0; 2]).iter());
                rest = &rest[c.len_utf8()..];
            }
        }
    }
    String::from_utf16_lossy(&units)
}

pub fn read_settings(dir: &Path) -> Settings {
    let text = read_props(dir);
    let get = |k: &str| text.lines().find_map(|l| l.strip_prefix(k)?.strip_prefix('=').map(unescape));
    let d = Settings::default();
    Settings {
        level: get("level-name").filter(|v| !v.is_empty()).unwrap_or(d.level),
        difficulty: get("difficulty").unwrap_or(d.difficulty),
        gamemode: get("gamemode").unwrap_or(d.gamemode),
        pvp: get("pvp").map_or(d.pvp, |v| v == "true"),
    }
}

/// Checks the values, then sets just those keys in `server.properties`.
pub fn write_settings(dir: &Path, s: &Settings) -> Result<(), McError> {
    let ok = ["peaceful", "easy", "normal", "hard"].contains(&s.difficulty.as_str())
        && ["survival", "creative", "adventure"].contains(&s.gamemode.as_str())
        && valid_folder(&s.level);
    if !ok {
        return Err(McError::Invalid("Invalid server settings".into()));
    }
    let wanted = [
        ("level-name", s.level.clone()),
        ("difficulty", s.difficulty.clone()),
        ("gamemode", s.gamemode.clone()),
        ("pvp", s.pvp.to_string()),
    ];
    let text = read_props(dir);
    let mut lines: Vec<String> = text.lines().map(escape).collect();
    for (k, v) in wanted {
        let line = format!("{k}={}", escape(&v));
        match lines.iter_mut().find(|l| l.split_once('=').is_some_and(|(key, _)| key == k)) {
            Some(l) => *l = line,
            None => lines.push(line),
        }
    }
    std::fs::create_dir_all(dir)?;
    aurum_library::write_atomic(&dir.join(PROPS), (lines.join("\n") + "\n").as_bytes())?;
    Ok(())
}

fn valid_folder(name: &str) -> bool {
    !name.is_empty() && !name.contains(['/', '\\', ':']) && !name.starts_with('.') && name != "mods"
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)?.flatten() {
        let target = to.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_dir(&e.path(), &target)?;
        } else if e.file_name() != "session.lock" {
            std::fs::copy(e.path(), &target)?;
        }
    }
    Ok(())
}

/// Copies a single-player world into the server folder (once: the server's copy then carries on
/// by itself, and the original is never touched). Returns the server's level name for it.
pub fn use_world(instance: &Path, folder: &str) -> Result<String, McError> {
    if !valid_folder(folder) {
        return Err(McError::Invalid("Invalid world name".into()));
    }
    let from = instance.join("saves").join(folder);
    if !from.join("level.dat").is_file() {
        return Err(McError::NotFound("World not found".into()));
    }
    let to = server_dir(instance).join(folder);
    if !to.exists() {
        let part = server_dir(instance).join(format!(".copy-{folder}"));
        let _ = std::fs::remove_dir_all(&part);
        copy_dir(&from, &part)?;
        std::fs::rename(&part, &to)?;
    }
    Ok(folder.to_string())
}

pub fn server_jar_url(fabric_base: &str, mc: &str, loader: &str, installer: &str) -> String {
    format!("{fabric_base}/v2/versions/loader/{mc}/{loader}/{installer}/server/jar")
}

fn http() -> Result<reqwest::blocking::Client, McError> {
    Ok(reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(300))
        .user_agent(concat!("SovereignClient/", env!("CARGO_PKG_VERSION")))
        .build()?)
}

fn latest_installer(fabric_base: &str) -> Result<String, McError> {
    #[derive(Deserialize)]
    struct V {
        version: String,
        stable: bool,
    }
    let list: Vec<V> = http()?.get(format!("{fabric_base}/v2/versions/installer")).send()?.error_for_status()?.json()?;
    list.into_iter().find(|v| v.stable).map(|v| v.version).ok_or_else(|| McError::NotFound("Fabric installer".into()))
}

/// Gets everything ready and returns the server jar to run (in `dir`).
pub fn prepare(instance: &Path, mc: &str, loader_version: &str, fabric_base: &str, modrinth: &Modrinth) -> Result<PathBuf, McError> {
    let dir = server_dir(instance);
    std::fs::create_dir_all(&dir)?;
    let jar = dir.join(format!("fabric-server-{mc}-{loader_version}.jar"));
    if !jar.is_file() {
        let url = server_jar_url(fabric_base, mc, loader_version, &latest_installer(fabric_base)?);
        let bytes = http()?.get(url).send()?.error_for_status()?.bytes()?;
        aurum_library::write_atomic(&jar, &bytes)?;
    }

    let index = ModIndex::load(instance);
    let on: Vec<_> = index.mods.iter().filter(|m| m.enabled && !m.project_id.is_empty() && m.project_id != E4MC).collect();
    let ids: Vec<String> = on.iter().map(|m| m.project_id.clone()).collect();
    let runs: HashMap<String, bool> = if ids.is_empty() { HashMap::new() } else { modrinth.runs_on_server(&ids)? };
    let wanted: Vec<String> = on.iter().filter(|m| runs.get(&m.project_id) == Some(&true)).map(|m| m.file_name.clone()).collect();
    sync_mods(instance, &dir, &wanted)?;
    Ok(jar)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eula_only_after_accepting() {
        let t = tempfile::tempdir().unwrap();
        assert!(!eula_accepted(t.path()));
        std::fs::write(t.path().join("eula.txt"), "eula=false\n").unwrap();
        assert!(!eula_accepted(t.path()));
        accept_eula(t.path()).unwrap();
        assert!(eula_accepted(t.path()));
    }

    #[test]
    fn mods_sync_never_removes_the_users_own_files() {
        let t = tempfile::tempdir().unwrap();
        let inst = t.path();
        let dir = server_dir(inst);
        std::fs::create_dir_all(inst.join("mods")).unwrap();
        for f in ["a.jar", "b.jar"] {
            std::fs::write(inst.join("mods").join(f), f).unwrap();
        }
        std::fs::create_dir_all(dir.join("mods")).unwrap();
        std::fs::write(dir.join("mods/mine.jar"), "user").unwrap();

        sync_mods(inst, &dir, &["a.jar".into(), "b.jar".into()]).unwrap();
        assert!(dir.join("mods/a.jar").is_file() && dir.join("mods/b.jar").is_file());

        // b is disabled in the profile: it goes; the user's own jar stays.
        sync_mods(inst, &dir, &["a.jar".into()]).unwrap();
        assert!(!dir.join("mods/b.jar").exists());
        assert!(dir.join("mods/mine.jar").is_file());
    }

    #[test]
    fn settings_keep_the_rest_of_the_file() {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join(PROPS), "motd=Hi\ndifficulty=easy\nmax-players=8\n").unwrap();
        assert_eq!(read_settings(t.path()).difficulty, "easy");
        let s = Settings { level: "Home".into(), difficulty: "hard".into(), gamemode: "creative".into(), pvp: false };
        write_settings(t.path(), &s).unwrap();
        assert_eq!(read_settings(t.path()), s);
        let text = std::fs::read_to_string(t.path().join(PROPS)).unwrap();
        assert!(text.contains("motd=Hi") && text.contains("max-players=8"));
        assert!(write_settings(t.path(), &Settings { difficulty: "insane".into(), ..s.clone() }).is_err());
        assert!(write_settings(t.path(), &Settings { level: "../saves/x".into(), ..s }).is_err());
    }

    #[test]
    fn turkish_world_names_survive_either_encoding() {
        let t = tempfile::tempdir().unwrap();
        // As the server itself writes it: ISO-8859-1, so "ü" is the single byte 0xFC.
        std::fs::write(t.path().join(PROPS), b"motd=Merhaba d\xfcnya\nlevel-name=world\n").unwrap();
        let s = Settings { level: "Yeni Dünya".into(), ..read_settings(t.path()) };
        write_settings(t.path(), &s).unwrap();
        let text = std::fs::read_to_string(t.path().join(PROPS)).unwrap();
        assert!(text.is_ascii(), "{text}");
        assert!(text.contains("motd=Merhaba d\\u00fcnya") && text.contains("level-name=Yeni D\\u00fcnya"), "{text}");
        assert_eq!(read_settings(t.path()).level, "Yeni Dünya");
    }

    #[test]
    fn a_world_is_copied_once_and_the_original_stays() {
        let t = tempfile::tempdir().unwrap();
        let w = t.path().join("saves/Home");
        std::fs::create_dir_all(&w).unwrap();
        std::fs::write(w.join("level.dat"), "v1").unwrap();
        std::fs::write(w.join("session.lock"), "x").unwrap();
        assert_eq!(use_world(t.path(), "Home").unwrap(), "Home");
        let copy = server_dir(t.path()).join("Home");
        assert_eq!(std::fs::read_to_string(copy.join("level.dat")).unwrap(), "v1");
        assert!(!copy.join("session.lock").exists());
        // The server played on; choosing the world again keeps the server's progress.
        std::fs::write(copy.join("level.dat"), "server").unwrap();
        use_world(t.path(), "Home").unwrap();
        assert_eq!(std::fs::read_to_string(copy.join("level.dat")).unwrap(), "server");
        assert_eq!(std::fs::read_to_string(w.join("level.dat")).unwrap(), "v1");
        assert!(use_world(t.path(), "..").is_err());
    }

    #[test]
    fn fabric_server_jar_url() {
        assert_eq!(
            server_jar_url("https://meta.fabricmc.net", "26.3", "0.20.1", "1.1.0"),
            "https://meta.fabricmc.net/v2/versions/loader/26.3/0.20.1/1.1.0/server/jar"
        );
    }
}
