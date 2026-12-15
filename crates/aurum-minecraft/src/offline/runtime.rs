//! Missing-Java auto-install for offline launching (Windows x64, official Mojang runtimes).
//! Layout: `<root>/sov-runtimes/<component>/{bin/javaw.exe, release, .sov-verified}`.

use reqwest::{blocking::Client, redirect::Policy, Url};
use serde::Deserialize;
use sha1::{Digest, Sha1};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    },
    time::Duration,
};

const INDEX_URL: &str = "https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";
const HOSTS: [&str; 5] = [
    "piston-meta.mojang.com",
    "piston-data.mojang.com",
    "launchermeta.mojang.com",
    "launcher.mojang.com",
    "runtime.mojang.com",
];
const MARKER: &str = ".sov-verified";
const WORKERS: usize = 8;
const MAX_INDEX: u64 = 8 << 20;
const MAX_MANIFEST: u64 = 32 << 20;
const MAX_FILE: u64 = 256 << 20;
const MAX_TOTAL: u64 = 1 << 30;
const MAX_FILES: usize = 10_000;

#[derive(Deserialize)]
struct Remote {
    url: String,
    sha1: String,
    size: u64,
}
#[derive(Deserialize)]
struct Entry {
    manifest: Remote,
}
#[derive(Deserialize)]
struct Manifest {
    files: HashMap<String, FileEnt>,
}
#[derive(Deserialize)]
struct FileEnt {
    #[serde(rename = "type")]
    kind: String,
    downloads: Option<Downloads>,
}
#[derive(Deserialize)]
struct Downloads {
    raw: Option<Remote>,
}

/// Returns the `javaw.exe` of a verified Mojang runtime `component` (Java `major`), installing it if missing.
pub(super) fn ensure(root: &Path, component: &str, major: u64) -> Result<PathBuf, String> {
    // One plain path segment: no separators, dots or reserved Windows names.
    if component.len() > 64
        || !component.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        || safe_rel(component).is_err()
    {
        return Err(format!("invalid runtime component: {component:?}"));
    }
    let base = root.join("sov-runtimes");
    let dest = base.join(component);
    if dest.exists() {
        return verified(&dest, major)
            .map_err(|e| format!("existing runtime {} is unusable ({e}); not replacing it", dest.display()));
    }
    fs::create_dir_all(&base).map_err(|e| format!("create {}: {e}", base.display()))?;
    let stage = new_stage(&base)?;
    let res = install(&stage, component, major).and_then(|()| {
        match fs::rename(&stage, &dest) {
            Ok(()) => Ok(()),
            // Lost a race with another installer: fine if theirs is good.
            Err(_) if dest.exists() => Ok(()),
            Err(e) => Err(format!("publish runtime: {e}")),
        }
    });
    let _ = fs::remove_dir_all(&stage);
    res?;
    verified(&dest, major)
}

fn new_stage(base: &Path) -> Result<PathBuf, String> {
    static N: AtomicUsize = AtomicUsize::new(0);
    let t = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let p = base.join(format!(".stage-{}-{t}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    fs::create_dir(&p).map_err(|e| format!("create staging dir: {e}"))?; // fails if it exists
    Ok(p)
}

/// Offline lookup of an already installed, verified runtime (never downloads).
pub(super) fn installed(root: &Path, component: &str, major: u64) -> Option<PathBuf> {
    verified(&root.join("sov-runtimes").join(component), major).ok()
}

/// Marker + javaw.exe + `release` major must all agree.
fn verified(dir: &Path, major: u64) -> Result<PathBuf, String> {
    if !dir.join(MARKER).is_file() {
        return Err("not a verified installation".into());
    }
    let javaw = dir.join("bin").join("javaw.exe");
    if !javaw.is_file() {
        return Err("javaw.exe missing".into());
    }
    let got = crate::loader::java::java_major(dir) as u64; // 0 when `release` is missing/unparsable
    if got != major {
        return Err(format!("Java {got} found, {major} required"));
    }
    Ok(javaw)
}

fn install(stage: &Path, component: &str, major: u64) -> Result<(), String> {
    let client = Client::builder()
        .redirect(Policy::none())
        .https_only(true)
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| format!("http client: {e}"))?;

    let index: serde_json::Value = serde_json::from_slice(&fetch(&client, INDEX_URL, MAX_INDEX)?)
        .map_err(|e| format!("runtime index: {e}"))?;
    let entry = index
        .get("windows-x64")
        .and_then(|p| p.get(component))
        .and_then(|c| c.get(0))
        .ok_or_else(|| format!("no windows-x64 runtime named {component}"))?;
    let entry: Entry = serde_json::from_value(entry.clone()).map_err(|e| format!("runtime entry: {e}"))?;

    let m = &entry.manifest;
    let bytes = fetch(&client, &m.url, MAX_MANIFEST.min(m.size))?;
    if bytes.len() as u64 != m.size || format!("{:x}", Sha1::digest(&bytes)) != m.sha1.to_ascii_lowercase() {
        return Err("runtime manifest failed size/sha1 check".into());
    }
    let manifest: Manifest = serde_json::from_slice(&bytes).map_err(|e| format!("runtime manifest: {e}"))?;
    if manifest.files.is_empty() || manifest.files.len() > MAX_FILES {
        return Err("runtime manifest has an unreasonable file count".into());
    }

    let mut seen = HashSet::new();
    let mut jobs: Vec<(PathBuf, &Remote)> = Vec::new();
    let mut total = 0u64;
    for (rel, f) in &manifest.files {
        let path = safe_rel(rel)?;
        if !seen.insert(rel.to_ascii_lowercase()) {
            return Err(format!("duplicate path (case-insensitive): {rel}"));
        }
        match f.kind.as_str() {
            "directory" => fs::create_dir_all(stage.join(&path)).map_err(|e| format!("mkdir {rel}: {e}"))?,
            "file" => {
                let r = f.downloads.as_ref().and_then(|d| d.raw.as_ref()).ok_or_else(|| format!("no raw download: {rel}"))?;
                if r.size > MAX_FILE {
                    return Err(format!("file too large: {rel}"));
                }
                total += r.size;
                if total > MAX_TOTAL {
                    return Err("runtime too large".into());
                }
                check_url(&r.url)?;
                jobs.push((path, r));
            }
            other => return Err(format!("unsupported entry type {other:?}: {rel}")),
        }
    }

    let next = AtomicUsize::new(0);
    let err: Mutex<Option<String>> = Mutex::new(None);
    std::thread::scope(|s| {
        for _ in 0..WORKERS.min(jobs.len()) {
            s.spawn(|| loop {
                if err.lock().unwrap().is_some() {
                    return;
                }
                let i = next.fetch_add(1, Ordering::Relaxed);
                let Some((path, r)) = jobs.get(i) else { return };
                if let Err(e) = download(&client, r, &stage.join(path)) {
                    err.lock().unwrap().get_or_insert(format!("{}: {e}", path.display()));
                    return;
                }
            });
        }
    });
    if let Some(e) = err.into_inner().unwrap() {
        return Err(e);
    }

    verified_pre(stage, major)?;
    fs::write(stage.join(MARKER), format!("{} {}\n", m.sha1, major)).map_err(|e| format!("write marker: {e}"))
}

/// Same checks as `verified`, before the marker exists.
fn verified_pre(stage: &Path, major: u64) -> Result<(), String> {
    fs::write(stage.join(MARKER), b"").map_err(|e| format!("write marker: {e}"))?;
    verified(stage, major).map(|_| ())
}

fn check_url(u: &str) -> Result<Url, String> {
    let url = Url::parse(u).map_err(|e| format!("bad url {u}: {e}"))?;
    let ok = url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.host_str().is_some_and(|h| HOSTS.contains(&h));
    if ok { Ok(url) } else { Err(format!("untrusted url: {u}")) }
}

fn get(client: &Client, url: &str) -> Result<reqwest::blocking::Response, String> {
    let url = check_url(url)?;
    let r = client.get(url).send().map_err(|e| format!("request failed: {e}"))?;
    if r.status() != reqwest::StatusCode::OK {
        return Err(format!("unexpected HTTP status {}", r.status())); // redirects land here
    }
    Ok(r)
}

fn fetch(client: &Client, url: &str, max: u64) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    get(client, url)?.take(max + 1).read_to_end(&mut out).map_err(|e| format!("read failed: {e}"))?;
    if out.len() as u64 > max {
        return Err("response too large".into());
    }
    Ok(out)
}

fn download(client: &Client, r: &Remote, to: &Path) -> Result<(), String> {
    if let Some(p) = to.parent() {
        fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    let mut resp = get(client, &r.url)?.take(r.size + 1);
    let mut f = fs::OpenOptions::new().write(true).create_new(true).open(to).map_err(|e| e.to_string())?;
    let (mut h, mut n, mut buf) = (Sha1::new(), 0u64, [0u8; 64 * 1024]);
    loop {
        let k = resp.read(&mut buf).map_err(|e| format!("read failed: {e}"))?;
        if k == 0 {
            break;
        }
        n += k as u64;
        if n > r.size {
            return Err("file larger than declared".into());
        }
        h.update(&buf[..k]);
        f.write_all(&buf[..k]).map_err(|e| e.to_string())?;
    }
    if n != r.size || format!("{:x}", h.finalize()) != r.sha1.to_ascii_lowercase() {
        return Err("size/sha1 mismatch".into());
    }
    Ok(())
}

/// Relative Windows-safe path from the manifest (forward slashes only).
fn safe_rel(rel: &str) -> Result<PathBuf, String> {
    let bad = || format!("unsafe path: {rel:?}");
    if rel.is_empty() || rel.len() > 200 {
        return Err(bad());
    }
    let mut p = PathBuf::new();
    for seg in rel.split('/') {
        let stem = seg.split('.').next().unwrap_or("").to_ascii_uppercase();
        let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || ((stem.starts_with("COM") || stem.starts_with("LPT")) && stem.len() == 4 && stem.as_bytes()[3].is_ascii_digit());
        if seg.is_empty()
            || seg == "."
            || seg == ".."
            || seg.ends_with('.')
            || seg.ends_with(' ')
            || reserved
            || seg.chars().any(|c| c.is_control() || "<>:\"|?*\\".contains(c))
        {
            return Err(bad());
        }
        p.push(seg);
    }
    Ok(p)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls_must_be_exact_https_mojang_hosts() {
        assert!(check_url("https://piston-data.mojang.com/v1/objects/ab/x").is_ok());
        for u in [
            "http://piston-data.mojang.com/x",
            "https://evil.com/x",
            "https://piston-data.mojang.com.evil.com/x",
            "https://user@piston-data.mojang.com/x",
            "https://piston-data.mojang.com:8443/x",
            "https://mojang.com/x",
        ] {
            assert!(check_url(u).is_err(), "{u}");
        }
    }

    #[test]
    fn paths_are_windows_safe() {
        assert!(safe_rel("bin/javaw.exe").is_ok());
        for p in ["", "../x", "a//b", "/abs", "C:/x", "a\\b", "a/./b", "nul.txt", "COM1", "a.", "a /b", "x:y"] {
            assert!(safe_rel(p).is_err(), "{p}");
        }
    }

    #[test]
    fn reuses_verified_install_and_refuses_to_replace_others() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().join("sov-runtimes").join("jre-legacy");
        fs::create_dir_all(dir.join("bin")).unwrap();
        fs::write(dir.join("bin").join("javaw.exe"), b"x").unwrap();
        fs::write(dir.join("release"), "JAVA_VERSION=\"1.8.0_51\"\n").unwrap();
        // No marker: refused, never replaced.
        assert!(ensure(d.path(), "jre-legacy", 8).is_err());
        fs::write(dir.join(MARKER), b"ok").unwrap();
        assert_eq!(ensure(d.path(), "jre-legacy", 8).unwrap(), dir.join("bin").join("javaw.exe"));
        assert!(ensure(d.path(), "jre-legacy", 17).is_err());
        for c in ["../evil", "", "a/b", "NUL", "a.b"] {
            assert!(ensure(d.path(), c, 8).is_err(), "{c}");
        }
    }

    /// Opt-in, downloads the real runtime: `cargo test -- --ignored smoke_jre_legacy`.
    #[test]
    #[ignore]
    fn smoke_jre_legacy() {
        let d = tempfile::tempdir().unwrap();
        let p = ensure(d.path(), "jre-legacy", 8).unwrap();
        assert!(p.is_file() && p.ends_with("bin/javaw.exe"));
        assert_eq!(ensure(d.path(), "jre-legacy", 8).unwrap(), p); // reused, not re-downloaded
    }
}
