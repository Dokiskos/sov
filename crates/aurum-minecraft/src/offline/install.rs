//! Downloads the files a Vanilla or Fabric version needs for offline play from the official
//! Mojang and Fabric servers. Everything is checked against the published SHA-1 and size, only
//! allow-listed HTTPS hosts are contacted, and files that are already complete are never touched.
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use reqwest::blocking::Client;
use serde_json::Value;
use sha1::{Digest, Sha1};

use super::{
    installed_runtime, java_major_of, java_missing, javaw, library_path, runtime, runtime_component,
    safe, supported, version, version_id, windows_lib, MISSING, UNSUPPORTED,
};
use crate::{JavaFinder, Loader, LoaderMeta, McProfile, Mojang, Official};

const HOSTS: [&str; 8] = [
    "https://piston-meta.mojang.com/",
    "https://piston-data.mojang.com/",
    // Older versions (e.g. 1.8.9) still point their client jar at launcher.mojang.com.
    "https://launcher.mojang.com/",
    "https://launchermeta.mojang.com/",
    "https://libraries.minecraft.net/",
    "https://resources.download.minecraft.net/",
    "https://maven.fabricmc.net/",
    "https://meta.fabricmc.net/",
];
const THREADS: usize = 8;
const BAD: &str = "The version metadata is not in a supported format";

pub(super) struct Source {
    pub mojang: Mojang,
    pub loaders: LoaderMeta,
    pub allowed: Vec<String>,
    pub assets: String,
    /// Allow installing a missing Mojang Java runtime (off in tests: no live network).
    pub runtime: bool,
}

impl Default for Source {
    fn default() -> Self {
        Self {
            mojang: Mojang::new(),
            loaders: LoaderMeta::new(),
            allowed: HOSTS.map(String::from).to_vec(),
            assets: "https://resources.download.minecraft.net/".into(),
            runtime: true,
        }
    }
}

pub(super) fn is_sha1(h: &str) -> bool {
    h.len() == 40 && h.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(super) fn natives_dir(root: &Path, mc: &str) -> PathBuf {
    root.join("versions").join(mc).join("natives-sov")
}

/// The `-Dlog4j.configurationFile` style argument Mojang ships for 1.7–1.18, if the version has one.
/// A `modern` version (Java 17+, bundled patched log4j) may run without its file; older ones must
/// not, because that file is Mojang's log4j lookup mitigation.
pub(super) fn log_config(root: &Path, base: &Value, modern: bool) -> Result<Option<String>, String> {
    let client = &base["logging"]["client"];
    if !client["file"].is_object() {
        return Ok(None);
    }
    let path = log_path(root, &client["file"])?;
    if !path.is_file() {
        return if modern { Ok(None) } else { Err(format!("{MISSING} (missing log configuration {})", path.display())) };
    }
    let arg = client["argument"].as_str().ok_or(BAD)?;
    Ok(Some(arg.replace("${path}", path.to_str().ok_or(MISSING)?)))
}

fn log_path(root: &Path, file: &Value) -> Result<PathBuf, String> {
    let id = file["id"].as_str().filter(|s| safe(s)).ok_or(BAD)?;
    Ok(root.join("assets").join("log_configs").join(id))
}

struct Want<'a> {
    url: &'a str,
    sha1: Option<&'a str>,
    size: Option<u64>,
}

/// `strict` (Mojang data) insists on a hash and size; Fabric's Maven libraries may omit them.
fn want(v: &Value, strict: bool) -> Result<Want<'_>, String> {
    let (sha1, size) = (v["sha1"].as_str(), v["size"].as_u64());
    if sha1.is_some_and(|h| !is_sha1(h)) || (strict && (sha1.is_none() || size.is_none())) {
        return Err(BAD.into());
    }
    Ok(Want { url: v["url"].as_str().ok_or(BAD)?, sha1, size })
}

fn have(dest: &Path, size: Option<u64>) -> bool {
    dest.metadata()
        .is_ok_and(|m| m.is_file() && size.is_none_or(|s| m.len() == s))
}

fn allowed(list: &[String], url: &str) -> bool {
    list.iter().any(|p| url.starts_with(p.as_str()))
}

/// Reports real download work: `(0, 0)` when a file is being fetched (size of the rest unknown),
/// `(done, total)` while the missing asset objects arrive.
pub type Note<'a> = &'a (dyn Fn(u64, u64) + Sync);

struct Cx<'a> {
    http: Client,
    allowed: &'a [String],
    on: Note<'a>,
}

impl<'a> Cx<'a> {
    fn new(list: &'a [String], on: Note<'a>) -> Result<Self, String> {
        let hosts = list.to_vec();
        let http = Client::builder()
            .timeout(Duration::from_secs(300))
            // A redirect must not lead outside the allow-list either.
            .redirect(reqwest::redirect::Policy::custom(move |a| {
                if allowed(&hosts, a.url().as_str()) && a.previous().len() < 5 {
                    a.follow()
                } else {
                    a.error("redirect to an address that is not allowed")
                }
            }))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self { http, allowed: list, on })
    }

    // shortcut: whole body is buffered (largest file is the ~25 MB client jar), stream if that grows
    fn get(&self, w: &Want) -> Result<Vec<u8>, String> {
        if !allowed(self.allowed, w.url) {
            return Err(format!("Blocked download address: {}", w.url));
        }
        let bytes = self
            .http
            .get(w.url)
            .send()
            .and_then(|r| r.error_for_status())
            .and_then(|r| r.bytes())
            .map_err(|e| format!("Download failed ({}): {e}", w.url))?;
        if w.size.is_some_and(|s| s != bytes.len() as u64) {
            return Err(format!("Size mismatch for {}", w.url));
        }
        if w.sha1.is_some_and(|h| !format!("{:x}", Sha1::digest(&bytes)).eq_ignore_ascii_case(h)) {
            return Err(format!("Hash mismatch for {}", w.url));
        }
        Ok(bytes.to_vec())
    }

    fn put(&self, w: &Want, dest: &Path) -> Result<(), String> {
        (self.on)(0, 0);
        let bytes = self.get(w)?;
        std::fs::create_dir_all(dest.parent().ok_or(BAD)?).map_err(|e| e.to_string())?;
        aurum_library::write_atomic(dest, &bytes).map_err(|e| e.to_string())
    }

    fn ensure(&self, w: &Want, dest: &Path) -> Result<(), String> {
        if have(dest, w.size) {
            Ok(())
        } else {
            self.put(w, dest)
        }
    }
}

struct Lib {
    path: String,
    url: String,
    sha1: Option<String>,
    size: Option<u64>,
}

fn rel_jar(path: &str) -> Result<String, String> {
    (path.ends_with(".jar") && path.split('/').all(safe))
        .then(|| path.to_string())
        .ok_or_else(|| BAD.to_string())
}

/// The classpath jar of a library; natives-only entries have none.
fn lib_item(lib: &Value) -> Result<Option<Lib>, String> {
    let artifact = &lib["downloads"]["artifact"];
    if lib["natives"].is_object() && artifact.is_null() {
        return Ok(None);
    }
    let path = library_path(lib).ok_or(BAD)?;
    let url = match (artifact["url"].as_str(), lib["url"].as_str()) {
        (Some(u), _) if !u.is_empty() => u.to_string(),
        (None, Some(repo)) => format!("{repo}{}{path}", if repo.ends_with('/') { "" } else { "/" }),
        _ => return Err(BAD.into()),
    };
    if artifact.is_object() {
        want(artifact, true)?;
    }
    let (sha1, size) = if artifact.is_object() { (&artifact["sha1"], &artifact["size"]) } else { (&lib["sha1"], &lib["size"]) };
    Ok(Some(Lib {
        path,
        url,
        sha1: sha1.as_str().filter(|h| is_sha1(h)).map(String::from),
        size: size.as_u64(),
    }))
}

fn extract(jar: &Path, dir: &Path, exclude: &[&str]) -> Result<(), String> {
    let file = std::fs::File::open(jar).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        let Some(name) = entry.enclosed_name() else { continue };
        let file = name.file_name().and_then(|f| f.to_str()).map(str::to_string);
        let Some(file) = file.filter(|f| f.to_ascii_lowercase().ends_with(".dll")) else { continue };
        if entry.is_dir() || exclude.iter().any(|x| entry.name().starts_with(x)) {
            continue;
        }
        let to = dir.join(&file);
        // A DLL a running game has loaded cannot be replaced, so keep an identical-size one.
        if entry.size() > 64 << 20 || to.metadata().is_ok_and(|m| m.len() == entry.size()) {
            continue;
        }
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf).map_err(|e| e.to_string())?;
        aurum_library::write_atomic(&to, &buf).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn fetch_version(cx: &Cx, src: &Source, root: &Path, mc: &str) -> Result<Value, String> {
    let (url, sha1) = src.mojang.version_meta(mc).map_err(|e| e.to_string())?;
    let sha1 = sha1.filter(|h| is_sha1(h));
    let bytes = cx.get(&Want { url: &url, sha1: sha1.as_deref(), size: None })?;
    let v: Value = serde_json::from_slice(&bytes).map_err(|_| BAD)?;
    if v["id"] != mc {
        return Err(BAD.into());
    }
    let dir = root.join("versions").join(mc);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    aurum_library::write_atomic(&dir.join(format!("{mc}.json")), &bytes).map_err(|e| e.to_string())?;
    Ok(v)
}

fn fabric_profile(p: &McProfile, official: &Official, src: &Source, mc: &str) -> Result<Value, String> {
    let root = &official.dot_minecraft;
    let id = version_id(p).ok_or("Choose a Fabric loader version for this profile")?;
    if let Ok(v) = version(root, &id) {
        return Ok(v);
    }
    let lv = id
        .strip_prefix("fabric-loader-")
        .and_then(|s| s.strip_suffix(&format!("-{mc}")))
        .ok_or(UNSUPPORTED)?;
    let got = src
        .loaders
        .install(Loader::Fabric, mc, Some(lv), official, &JavaFinder { candidates: vec![] }, root)
        .map_err(|e| e.to_string())?;
    if got != id {
        return Err("Fabric returned a different version than requested".into());
    }
    version(root, &id)
}

fn object_path(assets: &Path, hash: &str) -> PathBuf {
    assets.join("objects").join(&hash[..2]).join(hash)
}

fn download_objects(cx: &Cx, base: &str, assets: &Path, jobs: Vec<(&str, u64)>) -> Result<(), String> {
    let next = AtomicUsize::new(0);
    let finished = AtomicUsize::new(0);
    let total = jobs.len() as u64;
    let failure = Mutex::new(None::<String>);
    std::thread::scope(|s| {
        for _ in 0..jobs.len().min(THREADS) {
            s.spawn(|| loop {
                if failure.lock().is_ok_and(|f| f.is_some()) {
                    break;
                }
                let Some(&(hash, size)) = jobs.get(next.fetch_add(1, Ordering::Relaxed)) else { break };
                let url = format!("{base}{}/{hash}", &hash[..2]);
                let w = Want { url: &url, sha1: Some(hash), size: Some(size) };
                if let Err(e) = cx.put(&w, &object_path(assets, hash)) {
                    if let Ok(mut f) = failure.lock() {
                        f.get_or_insert(e);
                    }
                    break;
                }
                (cx.on)(finished.fetch_add(1, Ordering::Relaxed) as u64 + 1, total);
            });
        }
    });
    failure.into_inner().ok().flatten().map_or(Ok(()), Err)
}

/// Installs whatever is missing for `p`. With `java`, a missing runtime is installed from Mojang
/// first (when `src.runtime` allows and a component is known) or fails before the game download.
pub(super) fn run(p: &McProfile, official: &Official, src: &Source, java: Option<&JavaFinder>) -> Result<(), String> {
    run_with(p, official, src, java, &|_, _| {})
}

pub(super) fn run_with(p: &McProfile, official: &Official, src: &Source, java: Option<&JavaFinder>, on: Note) -> Result<(), String> {
    supported(p)?;
    let root = &official.dot_minecraft;
    let mc = p.mc_version.as_str();
    let cx = Cx::new(&src.allowed, on)?;
    let base = match version(root, mc) {
        Ok(v) => v,
        Err(_) => fetch_version(&cx, src, root, mc)?,
    };
    let fabric = (p.loader == Loader::Fabric)
        .then(|| fabric_profile(p, official, src, mc))
        .transpose()?;
    let major = java_major_of(&base);
    if let Some(j) = java {
        if javaw(j, major).is_none() && installed_runtime(root, &base, major).is_none() {
            let comp = runtime_component(&base, major).filter(|_| src.runtime).ok_or_else(|| java_missing(major))?;
            runtime::ensure(root, &comp, major).map_err(|e| format!("Java {major} could not be installed: {e}"))?;
        }
    }

    // The official launcher may keep the vanilla jar under the Fabric ID, which launch accepts too.
    let client = want(&base["downloads"]["client"], true)?;
    let jar = |v: &str| root.join("versions").join(v).join(format!("{v}.jar"));
    let id = version_id(p).unwrap_or_else(|| mc.to_string());
    if !have(&jar(mc), client.size) && !have(&jar(&id), client.size) {
        cx.put(&client, &jar(mc))?;
    }

    for meta in std::iter::once(&base).chain(fabric.as_ref()) {
        for lib in meta["libraries"].as_array().ok_or(BAD)?.iter().filter(|l| windows_lib(l)) {
            if let Some(l) = lib_item(lib)? {
                let w = Want { url: &l.url, sha1: l.sha1.as_deref(), size: l.size };
                cx.ensure(&w, &root.join("libraries").join(rel_jar(&l.path)?))?;
            }
            if let Some(classifier) = lib["natives"]["windows"].as_str() {
                let c = &lib["downloads"]["classifiers"][classifier.replace("${arch}", "64")];
                let path = rel_jar(c["path"].as_str().ok_or(BAD)?)?;
                let dest = root.join("libraries").join(path);
                cx.ensure(&want(c, true)?, &dest)?;
                let exclude: Vec<&str> = lib["extract"]["exclude"]
                    .as_array()
                    .map(|a| a.iter().filter_map(Value::as_str).collect())
                    .unwrap_or_default();
                extract(&dest, &natives_dir(root, mc), &exclude)?;
            }
        }
    }

    let assets = root.join("assets");
    let index = &base["assetIndex"];
    let index_id = index["id"].as_str().filter(|s| safe(s)).ok_or(BAD)?;
    let index_file = assets.join("indexes").join(format!("{index_id}.json"));
    let index_want = want(index, true)?;
    let read = || {
        std::fs::read(&index_file)
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
    };
    let objects = match read() {
        Some(v) if have(&index_file, index_want.size) => v,
        _ => {
            cx.put(&index_want, &index_file)?;
            read().ok_or(BAD)?
        }
    };
    let mut jobs = BTreeMap::new();
    for obj in objects["objects"].as_object().ok_or(BAD)?.values() {
        let hash = obj["hash"].as_str().filter(|h| is_sha1(h)).ok_or(BAD)?;
        let size = obj["size"].as_u64().ok_or(BAD)?;
        if !have(&object_path(&assets, hash), Some(size)) {
            jobs.insert(hash, size);
        }
    }
    download_objects(&cx, &src.assets, &assets, jobs.into_iter().collect())?;

    let log = &base["logging"]["client"]["file"];
    if log.is_object() {
        cx.ensure(&want(log, true)?, &log_path(root, log)?)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use mockito::{Mock, ServerGuard};
    use serde_json::json;

    use super::*;

    fn sha(b: &[u8]) -> String {
        format!("{:x}", Sha1::digest(b))
    }

    fn native_zip() -> Vec<u8> {
        let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let o = zip::write::SimpleFileOptions::default();
        for name in ["lwjgl64.dll", "META-INF/skip.dll", "readme.txt"] {
            w.start_file(name, o).unwrap();
            w.write_all(b"dll").unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    fn profile(mc: &str, loader: &str) -> McProfile {
        serde_json::from_value(json!({"id":"p","name":"T","kind":"custom","created":0,
            "mc_version":mc,"loader":loader,"loader_version":(loader == "fabric").then_some("0.1")}))
        .unwrap()
    }

    fn source(url: &str) -> Source {
        Source {
            mojang: Mojang::with_base(url),
            loaders: LoaderMeta { fabric_base: url.into(), ..LoaderMeta::default() },
            allowed: vec![format!("{url}/")],
            assets: format!("{url}/assets/"),
            runtime: false,
        }
    }

    fn official() -> (tempfile::TempDir, Official) {
        let d = tempfile::tempdir().unwrap();
        let o = Official { dot_minecraft: d.path().join(".minecraft") };
        (d, o)
    }

    /// Serves a tiny version; `corrupt` swaps the asset body for one of equal size.
    fn serve(s: &mut ServerGuard, mc: &str, corrupt: bool) -> Vec<Mock> {
        let url = s.url();
        let (client, lib, asset, natives) = (b"client-jar".to_vec(), b"lib-jar".to_vec(), b"hello".to_vec(), native_zip());
        let objects = json!({"objects":{"icons/a.png":{"hash":sha(&asset),"size":5}}}).to_string();
        let art = |path: &str, b: &[u8]| json!({"path":path,"url":format!("{url}/{path}"),"sha1":sha(b),"size":b.len()});
        let meta = json!({"id":mc,"mainClass":"net.minecraft.client.main.Main","javaVersion":{"majorVersion":8},
            "downloads":{"client":{"url":format!("{url}/client.jar"),"sha1":sha(&client),"size":client.len()}},
            "assetIndex":{"id":"1.8","url":format!("{url}/index.json"),"sha1":sha(objects.as_bytes()),"size":objects.len()},
            "libraries":[
                {"name":"a:b:1","downloads":{"artifact":art("a/b/1/b-1.jar", &lib)}},
                {"name":"org.lwjgl:p:2","natives":{"windows":"natives-windows"},"extract":{"exclude":["META-INF/"]},
                 "downloads":{"classifiers":{"natives-windows":art("org/lwjgl/p/2/p-2-natives-windows.jar", &natives)}}},
                {"name":"x:linux:1","rules":[{"action":"allow","os":{"name":"linux"}}],
                 "downloads":{"artifact":art("x/linux/1/linux-1.jar", b"never")}}]})
        .to_string();
        let manifest = json!({"versions":[{"id":mc,"type":"release","url":format!("{url}/v.json"),"sha1":sha(meta.as_bytes())}]});
        let body = if corrupt { b"hellx".to_vec() } else { asset.clone() };
        vec![
            s.mock("GET", "/mc/game/version_manifest_v2.json").with_body(manifest.to_string()).create(),
            s.mock("GET", "/v.json").with_body(meta).create(),
            s.mock("GET", "/client.jar").with_body(client).create(),
            s.mock("GET", "/index.json").with_body(objects).create(),
            s.mock("GET", "/a/b/1/b-1.jar").with_body(lib).create(),
            s.mock("GET", "/org/lwjgl/p/2/p-2-natives-windows.jar").with_body(natives).create(),
            s.mock("GET", format!("/assets/{}/{}", &sha(&asset)[..2], sha(&asset)).as_str()).with_body(body).create(),
        ]
    }

    #[test]
    fn installs_verified_files_then_needs_no_network() {
        let mut s = mockito::Server::new();
        let _m = serve(&mut s, "1.8.9", false);
        let (_d, o) = official();
        run(&profile("1.8.9", "vanilla"), &o, &source(&s.url()), None).unwrap();
        let r = &o.dot_minecraft;
        assert_eq!(std::fs::read(r.join("versions/1.8.9/1.8.9.jar")).unwrap(), b"client-jar");
        assert!(r.join("versions/1.8.9/1.8.9.json").is_file());
        assert!(r.join("libraries/a/b/1/b-1.jar").is_file());
        assert!(!r.join("libraries/x/linux/1/linux-1.jar").exists());
        assert!(r.join("versions/1.8.9/natives-sov/lwjgl64.dll").is_file());
        assert!(!r.join("versions/1.8.9/natives-sov/skip.dll").exists());
        assert!(object_exists(r, b"hello"));
        // A complete installation is left alone and works with no reachable server.
        let dead = Source { allowed: vec![], ..source("http://127.0.0.1:1") };
        run(&profile("1.8.9", "vanilla"), &o, &dead, None).unwrap();
    }

    fn object_exists(root: &Path, body: &[u8]) -> bool {
        object_path(&root.join("assets"), &sha(body)).is_file()
    }

    #[test]
    fn corrupt_download_is_rejected_and_not_kept() {
        let mut s = mockito::Server::new();
        let _m = serve(&mut s, "1.8.9", true);
        let (_d, o) = official();
        let e = run(&profile("1.8.9", "vanilla"), &o, &source(&s.url()), None).unwrap_err();
        assert!(e.contains("Hash mismatch"), "{e}");
        assert!(!object_exists(&o.dot_minecraft, b"hello"));
    }

    #[test]
    fn hosts_outside_the_allow_list_are_blocked() {
        let mut s = mockito::Server::new();
        let _m = serve(&mut s, "1.8.9", false);
        let (_d, o) = official();
        let src = Source { allowed: vec!["https://libraries.minecraft.net/".into()], ..source(&s.url()) };
        let e = run(&profile("1.8.9", "vanilla"), &o, &src, None).unwrap_err();
        assert!(e.contains("Blocked"), "{e}");
        assert!(!o.dot_minecraft.join("versions").exists());
    }

    #[test]
    fn installed_sov_runtime_satisfies_prepare_without_downloading_java() {
        let mut s = mockito::Server::new();
        let _m = serve(&mut s, "1.8.9", false);
        let (_d, o) = official();
        let home = o.dot_minecraft.join("sov-runtimes/jre-legacy");
        std::fs::create_dir_all(home.join("bin")).unwrap();
        std::fs::write(home.join("bin/javaw.exe"), b"").unwrap();
        std::fs::write(home.join("release"), "JAVA_VERSION=\"1.8.0_1\"\n").unwrap();
        std::fs::write(home.join(".sov-verified"), b"ok").unwrap();
        let none = JavaFinder { candidates: vec![] };
        run(&profile("1.8.9", "vanilla"), &o, &source(&s.url()), Some(&none)).unwrap();
    }

    #[test]
    fn missing_java_fails_before_downloading_the_game() {
        let mut s = mockito::Server::new();
        let _m = serve(&mut s, "1.8.9", false);
        let (_d, o) = official();
        let none = JavaFinder { candidates: vec![] };
        let e = run(&profile("1.8.9", "vanilla"), &o, &source(&s.url()), Some(&none)).unwrap_err();
        assert!(e.contains("Java 8"), "{e}");
        assert!(!o.dot_minecraft.join("versions/1.8.9/1.8.9.jar").exists());
    }

    #[test]
    fn fabric_profile_and_maven_libraries_are_installed() {
        let mut s = mockito::Server::new();
        let _m = serve(&mut s, "1.14.4", false);
        let url = s.url();
        let fabric = json!({"id":"fabric-loader-0.1-1.14.4","inheritsFrom":"1.14.4",
            "mainClass":"net.fabricmc.loader.impl.launch.knot.KnotClient",
            "libraries":[{"name":"net.fabricmc:x:1","url":format!("{url}/maven/")}]});
        let _f = s
            .mock("GET", "/v2/versions/loader/1.14.4/0.1/profile/json")
            .with_body(fabric.to_string())
            .create();
        let _l = s.mock("GET", "/maven/net/fabricmc/x/1/x-1.jar").with_body("x").create();
        let (_d, o) = official();
        run(&profile("1.14.4", "fabric"), &o, &source(&url), None).unwrap();
        let r = &o.dot_minecraft;
        assert!(r.join("versions/fabric-loader-0.1-1.14.4/fabric-loader-0.1-1.14.4.json").is_file());
        assert_eq!(std::fs::read(r.join("libraries/net/fabricmc/x/1/x-1.jar")).unwrap(), b"x");
    }

    #[test]
    fn unsupported_profiles_are_refused_without_network() {
        let (_d, o) = official();
        let dead = source("http://127.0.0.1:1");
        for (mc, loader) in [("1.8.9", "fabric"), ("24w14a", "vanilla"), ("1.20.1", "forge")] {
            assert!(run(&profile(mc, loader), &o, &dead, None).is_err(), "{mc} {loader}");
        }
    }

    #[test]
    #[ignore = "downloads Minecraft 1.8.9 (~200 MB) from the real Mojang servers into a temporary folder"]
    fn smoke_real_1_8_9() {
        let (_d, o) = official();
        let p = profile("1.8.9", "vanilla");
        run(&p, &o, &Source::default(), None).unwrap();
        let r = &o.dot_minecraft;
        assert!(r.join("versions/1.8.9/1.8.9.jar").is_file());
        // Names come from Mojang's real manifest, not from assumptions.
        let meta = version(r, "1.8.9").unwrap();
        let index = meta["assetIndex"]["id"].as_str().unwrap();
        assert!(r.join(format!("assets/indexes/{index}.json")).is_file());
        assert!(std::fs::read_dir(r.join("assets/objects")).unwrap().count() > 100);
        assert!(r.join("versions/1.8.9/natives-sov/lwjgl64.dll").is_file());
        if let Some(log) = meta["logging"]["client"]["file"]["id"].as_str() {
            assert!(r.join("assets/log_configs").join(log).is_file());
        }
        // Second run is a no-op even without network access to the allow-list.
        run(&p, &o, &Source { allowed: vec![], ..Source::default() }, None).unwrap();
        assert!(super::super::releases().unwrap().contains(&"1.8.9".to_string()));
    }
}
