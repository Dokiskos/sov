//! A local dedicated server for a profile, in `<instance>/server`: Fabric's server launcher, the
//! profile's mods that run on a server, and e4mc so friends can join over the internet. The world
//! lives there too and is never touched by this module.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::modrinth::Modrinth;
use crate::mods::ModIndex;
use crate::{Loader, McError};

/// e4mc on Modrinth: gives the server a public address, no port forwarding.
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
/// removes only files this launcher placed earlier that are no longer wanted. `keep` are other
/// files of ours that stay (e4mc and its dependencies).
fn sync_mods(instance: &Path, dir: &Path, wanted: &[String], keep: &[String]) -> Result<(), McError> {
    let mods = dir.join("mods");
    std::fs::create_dir_all(&mods)?;
    let placed_path = dir.join(PLACED);
    let mut placed: Placed = std::fs::read(&placed_path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    for old in placed.mods.iter().filter(|f| !wanted.contains(f) && !keep.contains(f)) {
        let _ = std::fs::remove_file(mods.join(old));
    }
    for f in wanted {
        let to = mods.join(f);
        if !to.is_file() {
            std::fs::copy(instance.join("mods").join(f), &to)?;
        }
    }
    placed.mods = wanted.iter().chain(keep).cloned().collect();
    aurum_library::write_atomic(&placed_path, &serde_json::to_vec_pretty(&placed).unwrap_or_default())?;
    Ok(())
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
    let on: Vec<_> = index.mods.iter().filter(|m| m.enabled && !m.project_id.is_empty()).collect();
    let ids: Vec<String> = on.iter().map(|m| m.project_id.clone()).collect();
    let runs: HashMap<String, bool> = if ids.is_empty() { HashMap::new() } else { modrinth.runs_on_server(&ids)? };
    let wanted: Vec<String> = on.iter().filter(|m| runs.get(&m.project_id) == Some(&true)).map(|m| m.file_name.clone()).collect();

    // e4mc, unless the profile already has it.
    let mut keep = Vec::new();
    if !on.iter().any(|m| m.project_id == E4MC) {
        // Only what goes on the server counts (a client-only mod is not there to clash with).
        let have: Vec<String> = on.iter().filter(|m| runs.get(&m.project_id) == Some(&true)).map(|m| m.project_id.clone()).collect();
        for f in modrinth.resolve(E4MC, mc, Loader::Fabric, &have)? {
            if !dir.join("mods").join(&f.file_name).is_file() {
                modrinth.download(&f, &dir.join("mods"))?;
            }
            keep.push(f.file_name);
        }
    }
    sync_mods(instance, &dir, &wanted, &keep)?;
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
        std::fs::write(dir.join("mods/e4mc.jar"), "e").unwrap();

        sync_mods(inst, &dir, &["a.jar".into(), "b.jar".into()], &["e4mc.jar".into()]).unwrap();
        assert!(dir.join("mods/a.jar").is_file() && dir.join("mods/b.jar").is_file());

        // b is disabled in the profile: it goes; the user's own jar and e4mc stay.
        sync_mods(inst, &dir, &["a.jar".into()], &["e4mc.jar".into()]).unwrap();
        assert!(!dir.join("mods/b.jar").exists());
        assert!(dir.join("mods/mine.jar").is_file() && dir.join("mods/e4mc.jar").is_file());
    }

    #[test]
    fn fabric_server_jar_url() {
        assert_eq!(
            server_jar_url("https://meta.fabricmc.net", "26.3", "0.20.1", "1.1.0"),
            "https://meta.fabricmc.net/v2/versions/loader/26.3/0.20.1/1.1.0/server/jar"
        );
    }
}
