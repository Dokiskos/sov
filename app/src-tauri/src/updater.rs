//! Self-update from GitHub Releases: check, download, verify (sha256 + ed25519), hand off to the setup.
//! The setup (`--update`) installs over the old app and starts it again.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine;
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands::SharedState;

const LATEST_URL: &str = "https://api.github.com/repos/Dokiskos/doki-launcher/releases/latest";
/// Base64 ed25519 public key; the private half lives only on the release machine.
pub const PUBKEY: &str = include_str!("../update_pubkey.txt");
pub const CURRENT: &str = env!("CARGO_PKG_VERSION");
const MAX_SETUP: u64 = 200 * 1024 * 1024;
const MAX_JSON: u64 = 1024 * 1024;

/// "1.3.1" or "v1.3.1"; anything else (prereleases like "1.4.0-beta" included) is None.
pub fn parse_version(v: &str) -> Option<[u64; 3]> {
    let mut parts = v.trim().trim_start_matches('v').split('.').map(|p| p.parse::<u64>().ok());
    let r = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(r)
}

pub fn is_newer(remote: &str, current: &str) -> bool {
    matches!((parse_version(remote), parse_version(current)), (Some(r), Some(c)) if r > c)
}

/// The `latest.json` release asset. Unknown fields are ignored; `notes` may be missing.
#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct LatestJson {
    pub version: String,
    #[serde(default)]
    pub notes: String,
    pub setup: String,
    pub sha256: String,
    pub signature: String,
}

pub fn parse_latest(bytes: &[u8]) -> Result<LatestJson, String> {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let l: LatestJson = serde_json::from_slice(bytes).map_err(|e| format!("latest.json is invalid: {e}"))?;
    // The name becomes a path under %TEMP%: a bare .exe file name only.
    let bare = !l.setup.contains(['/', '\\', ':']) && l.setup.len() > 4 && l.setup.to_ascii_lowercase().ends_with(".exe");
    if !bare {
        return Err(format!("latest.json names an invalid setup file: {:?}", l.setup));
    }
    Ok(l)
}

/// Checks the sha256 and the ed25519 signature (base64) of `bytes` against `pubkey` (base64).
pub fn verify(bytes: &[u8], sha256_hex: &str, signature: &str, pubkey: &str) -> Result<(), String> {
    if !format!("{:x}", Sha256::digest(bytes)).eq_ignore_ascii_case(sha256_hex.trim()) {
        return Err("The update download is damaged (checksum mismatch).".into());
    }
    let b64 = base64::engine::general_purpose::STANDARD;
    let key: [u8; 32] = b64.decode(pubkey.trim()).ok().and_then(|k| k.try_into().ok()).ok_or("The update key is invalid.")?;
    let key = VerifyingKey::from_bytes(&key).map_err(|_| "The update key is invalid.")?;
    let sig: [u8; 64] = b64.decode(signature.trim()).ok().and_then(|s| s.try_into().ok()).ok_or("The update signature is invalid.")?;
    key.verify_strict(bytes, &Signature::from_bytes(&sig)).map_err(|_| "The update signature does not match.".into())
}

/// A downloaded and verified setup waiting to be run.
#[derive(Clone, Debug, PartialEq)]
pub struct Pending {
    pub file: PathBuf,
    pub latest: LatestJson,
}

/// The update to apply now; while a game started by Doki runs it stays pending.
pub fn take_for_apply(pending: &mut Option<Pending>, game_running: bool) -> Option<Pending> {
    if game_running { None } else { pending.take() }
}

/// Payload of "update-status" and `update_status`. `state`: idle, checking, uptodate, downloading, ready or error.
#[derive(Clone, Serialize)]
pub struct Status {
    pub current: &'static str,
    pub state: &'static str,
    pub version: Option<String>,
    pub message: Option<String>,
}

pub struct Updater {
    busy: AtomicBool,
    status: Mutex<Status>,
    pending: Mutex<Option<Pending>>,
}

impl Default for Updater {
    fn default() -> Self {
        let status = Status { current: CURRENT, state: "idle", version: None, message: None };
        Updater { busy: AtomicBool::new(false), status: Mutex::new(status), pending: Mutex::new(None) }
    }
}

fn set_status(app: &AppHandle, state: &'static str, version: Option<String>, message: Option<String>) {
    let s = Status { current: CURRENT, state, version, message };
    if let Ok(mut cur) = app.state::<Updater>().status.lock() {
        *cur = s.clone();
    }
    let _ = app.emit("update-status", s);
}

fn game_running(app: &AppHandle) -> bool {
    // A poisoned lock counts as running: never risk updating under a game.
    app.state::<SharedState>().lock().map(|s| s.running.is_some()).unwrap_or(true)
}

/// Checks after a short delay, then every 6 hours, while "Check automatically" is on.
pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(20));
        loop {
            if app.state::<SharedState>().lock().is_ok_and(|s| s.store.auto_update) {
                check_in_background(app.clone());
            }
            std::thread::sleep(Duration::from_secs(6 * 3600));
        }
    });
}

/// One check at a time; the outcome arrives as "update-status". Failures are logged, never raised.
pub fn check_in_background(app: AppHandle) {
    if app.state::<Updater>().busy.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        set_status(&app, "checking", None, None);
        match check(&app) {
            Ok(None) => set_status(&app, "uptodate", None, None),
            Ok(Some(p)) => {
                let v = p.latest.version.clone();
                if let Ok(mut pending) = app.state::<Updater>().pending.lock() {
                    *pending = Some(p);
                }
                set_status(&app, "ready", Some(v), None);
            }
            Err(e) => {
                log::warn!("update check failed: {e}");
                set_status(&app, "error", None, Some(e));
            }
        }
        app.state::<Updater>().busy.store(false, Ordering::SeqCst);
    });
}

#[derive(Deserialize)]
struct Release {
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

fn get(client: &reqwest::blocking::Client, url: &str) -> Result<reqwest::blocking::Response, String> {
    if !url.starts_with("https://") {
        return Err(format!("refusing a non-https download: {url}"));
    }
    client.get(url).send().and_then(|r| r.error_for_status()).map_err(|e| format!("Could not reach GitHub: {e}"))
}

/// Reads at most `cap` bytes from `r` into `out`; more is an error.
fn copy_capped(r: impl Read, out: &mut impl std::io::Write, cap: u64) -> Result<(), String> {
    let n = std::io::copy(&mut r.take(cap + 1), out).map_err(|e| format!("Download failed: {e}"))?;
    if n > cap {
        return Err("The update download is too large.".into());
    }
    Ok(())
}

fn verify_file(file: &Path, l: &LatestJson) -> Result<(), String> {
    let bytes = std::fs::read(file).map_err(|e| format!("Could not read the update: {e}"))?;
    verify(&bytes, &l.sha256, &l.signature, PUBKEY)
}

/// The newer release, downloaded and verified; None when this version is the latest.
fn check(app: &AppHandle) -> Result<Option<Pending>, String> {
    let client = reqwest::blocking::Client::builder()
        .user_agent(format!("DokiLauncher/{CURRENT}"))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())?;
    let rel: Release = get(&client, LATEST_URL)?.json().map_err(|e| format!("Unexpected answer from GitHub: {e}"))?;
    if rel.draft || rel.prerelease {
        return Ok(None);
    }
    let url = |name: &str| {
        rel.assets.iter().find(|a| a.name == name).map(|a| a.browser_download_url.clone()).ok_or(format!("The release has no {name}."))
    };
    let mut json = vec![];
    copy_capped(get(&client, &url("latest.json")?)?, &mut json, MAX_JSON)?;
    let latest = parse_latest(&json)?;
    let dir = std::env::temp_dir().join("doki-update");
    if !is_newer(&latest.version, CURRENT) {
        let _ = std::fs::remove_dir_all(&dir); // the setup of the update now running
        return Ok(None);
    }
    let file = dir.join(&latest.setup);
    // Kept from an earlier check: verifying again is enough.
    if verify_file(&file, &latest).is_err() {
        let _ = std::fs::remove_dir_all(&dir);
        set_status(app, "downloading", Some(latest.version.clone()), None);
        std::fs::create_dir_all(&dir).map_err(|e| format!("Could not save the update: {e}"))?;
        let part = dir.join(format!("{}.part", latest.setup));
        let r = std::fs::File::create(&part)
            .map_err(|e| format!("Could not save the update: {e}"))
            .and_then(|mut f| copy_capped(get(&client, &url(&latest.setup)?)?, &mut f, MAX_SETUP))
            .and_then(|_| verify_file(&part, &latest))
            .and_then(|_| std::fs::rename(&part, &file).map_err(|e| format!("Could not save the update: {e}")));
        if let Err(e) = r {
            let _ = std::fs::remove_file(&part);
            return Err(e);
        }
    }
    Ok(Some(Pending { file, latest }))
}

/// Verifies the setup once more (it waited in %TEMP%), then starts it detached with `--update`.
fn run_setup(p: &Pending) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    if let Err(e) = verify_file(&p.file, &p.latest) {
        let _ = std::fs::remove_file(&p.file);
        return Err(e);
    }
    std::process::Command::new(&p.file)
        .arg("--update")
        .current_dir(std::env::temp_dir())
        .creation_flags(0x0000_0008 | 0x0000_0200) // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        .spawn()
        .map(drop)
        .map_err(|e| format!("Could not start the update: {e}"))
}

fn take_pending(app: &AppHandle) -> Option<Pending> {
    let running = game_running(app);
    take_for_apply(&mut *app.state::<Updater>().pending.lock().ok()?, running)
}

/// "Later": the app is quitting, so install the waiting update now (unless a game runs).
pub fn apply_on_exit(app: &AppHandle) {
    if let Some(p) = take_pending(app) {
        if let Err(e) = run_setup(&p) {
            log::warn!("update not applied: {e}");
        }
    }
}

#[tauri::command]
pub fn update_status(updater: State<Updater>) -> Result<Status, String> {
    updater.status.lock().map(|s| s.clone()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_check(app: AppHandle) {
    check_in_background(app);
}

/// "Restart to update": starts the setup and quits; the setup starts Doki again.
#[tauri::command]
pub fn update_apply(app: AppHandle) -> Result<(), String> {
    if game_running(&app) {
        return Err("A game is running. The update installs when you quit Doki after playing.".into());
    }
    let p = take_pending(&app).ok_or("No update is ready.")?;
    if let Err(e) = run_setup(&p) {
        set_status(&app, "error", None, Some(e.clone()));
        return Err(e);
    }
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn versions_compare_numerically() {
        assert_eq!(parse_version("v1.3.1"), Some([1, 3, 1]));
        assert!(is_newer("1.3.1", "1.3.0"));
        assert!(is_newer("1.10.0", "1.9.9"));
        assert!(is_newer("v2.0.0", "1.99.99"));
        assert!(!is_newer("1.3.0", "1.3.0"));
        assert!(!is_newer("1.2.9", "1.3.0"));
        // Prereleases and junk are never offered.
        assert!(!is_newer("1.4.0-beta.1", "1.3.0"));
        assert!(!is_newer("1.4", "1.3.0"));
        assert!(!is_newer("1.4.0.1", "1.3.0"));
        assert!(!is_newer("", "1.3.0"));
    }

    const FULL: &str = r#"{"version":"1.3.1","notes":"Fixes","setup":"Doki-Launcher-Setup-1.3.1.exe","sha256":"ab","signature":"cd"}"#;

    #[test]
    fn latest_json_parses_with_extra_and_missing_optional_fields() {
        let l = parse_latest(FULL.as_bytes()).unwrap();
        assert_eq!(l.version, "1.3.1");
        assert_eq!(l.setup, "Doki-Launcher-Setup-1.3.1.exe");
        let extra = r#"{"version":"1.3.1","setup":"a.exe","sha256":"ab","signature":"cd","future":[1,2]}"#;
        assert_eq!(parse_latest(extra.as_bytes()).unwrap().notes, "");
        // Written by Notepad or PowerShell 5: a UTF-8 BOM in front.
        assert_eq!(parse_latest(format!("\u{feff}{FULL}").as_bytes()).unwrap().version, "1.3.1");
    }

    #[test]
    fn latest_json_rejects_missing_fields_and_unsafe_names() {
        assert!(parse_latest(br#"{"version":"1.3.1","setup":"a.exe","sha256":"ab"}"#).is_err());
        assert!(parse_latest(b"not json").is_err());
        for bad in [r"..\\evil.exe", "dir/a.exe", "C:a.exe", "a.msi", ""] {
            let j = format!(r#"{{"version":"1","setup":"{bad}","sha256":"a","signature":"b"}}"#);
            assert!(parse_latest(j.as_bytes()).is_err(), "{bad}");
        }
    }

    fn signed(bytes: &[u8]) -> (String, String, String) {
        let key = SigningKey::from_bytes(&[7; 32]);
        let b64 = base64::engine::general_purpose::STANDARD;
        let sha = format!("{:x}", Sha256::digest(bytes));
        (sha, b64.encode(key.sign(bytes).to_bytes()), b64.encode(key.verifying_key().to_bytes()))
    }

    #[test]
    fn verify_accepts_a_good_signature() {
        let (sha, sig, pk) = signed(b"SETUP");
        assert_eq!(verify(b"SETUP", &sha, &sig, &pk), Ok(()));
        assert_eq!(verify(b"SETUP", &sha.to_uppercase(), &sig, &pk), Ok(()));
    }

    #[test]
    fn verify_rejects_tampering() {
        let (sha, sig, pk) = signed(b"SETUP");
        let (sha2, sig2, _) = signed(b"EVIL");
        // Wrong file for the checksum.
        assert!(verify(b"EVIL", &sha, &sig, &pk).is_err());
        // Checksum matches the file, but the signature is for another file.
        assert!(verify(b"EVIL", &sha2, &sig, &pk).is_err());
        // Signed by another key.
        let other = base64::engine::general_purpose::STANDARD.encode(SigningKey::from_bytes(&[9; 32]).verifying_key().to_bytes());
        assert!(verify(b"EVIL", &sha2, &sig2, &other).is_err());
        // Garbage signature or key.
        assert!(verify(b"SETUP", &sha, "!!", &pk).is_err());
        assert!(verify(b"SETUP", &sha, &sig, "").is_err());
    }

    #[test]
    fn compiled_public_key_is_valid() {
        let k = base64::engine::general_purpose::STANDARD.decode(PUBKEY.trim()).unwrap();
        assert!(VerifyingKey::from_bytes(&k.try_into().unwrap()).is_ok());
    }

    #[test]
    fn capped_copy_refuses_oversized_downloads() {
        let mut out = vec![];
        assert!(copy_capped(&b"12345"[..], &mut out, 5).is_ok());
        assert!(copy_capped(&b"123456"[..], &mut vec![], 5).is_err());
        assert_eq!(out, b"12345");
    }

    #[test]
    fn update_waits_while_a_game_runs() {
        let p = Pending { file: "x.exe".into(), latest: parse_latest(FULL.as_bytes()).unwrap() };
        let mut pending = Some(p.clone());
        assert_eq!(take_for_apply(&mut pending, true), None);
        assert_eq!(pending.as_ref(), Some(&p), "kept for later");
        assert_eq!(take_for_apply(&mut pending, false), Some(p));
        assert_eq!(pending, None);
    }
}
