//! Local profile launch using only a previously installed Java Edition version.
use std::path::{Path, PathBuf};

use aurum_library::{Art, Game, GameId, LaunchTarget, Source};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{
    cmp_mc, loader::java::java_major, official::DEFAULT_JVM, JavaFinder, Loader, McProfile,
    Official,
};

mod install;
mod runtime;
pub mod skin;

const MISSING: &str = "The files for this version are not installed. Prepare the version first";
const UNSUPPORTED: &str = "Offline play requires a Vanilla release (1.0 or newer) or Fabric 1.14 or newer";
const LEGACY_MAIN: &str = "net.minecraft.client.Minecraft";
const MODERN_MAIN: &str = "net.minecraft.client.main.Main";
const FABRIC_MAIN: &str = "net.fabricmc.loader.impl.launch.knot.KnotClient";

fn java_missing(major: u64) -> String {
    format!("Java {major} is required for this version but was not found. Start a Minecraft version that uses it once in the official launcher to install it")
}

fn java_major_of(base: &Value) -> u64 {
    // Versions from before the field existed run on Java 8.
    base["javaVersion"]["majorVersion"].as_u64().unwrap_or(8)
}

/// Mojang runtime component for a version: its own metadata, else the well-known major mapping.
/// `runtime::ensure` still validates the name, so metadata cannot point outside `sov-runtimes`.
fn runtime_component(base: &Value, major: u64) -> Option<String> {
    if let Some(c) = base["javaVersion"]["component"].as_str().filter(|c| !c.is_empty()) {
        return Some(c.to_string());
    }
    let c = match major {
        8 => "jre-legacy",
        16 => "java-runtime-alpha",
        17 => "java-runtime-gamma",
        21 => "java-runtime-delta",
        25 => "java-runtime-epsilon",
        _ => return None,
    };
    Some(c.into())
}

/// A runtime SOV installed earlier; offline only.
fn installed_runtime(root: &Path, base: &Value, major: u64) -> Option<PathBuf> {
    runtime::installed(root, &runtime_component(base, major)?, major)
}

/// A stable release number such as `1.8.9` or `26.1`, at least `min`.
fn release_from(v: &str, min: &str) -> bool {
    v.split('.')
        .all(|x| !x.is_empty() && x.bytes().all(|b| b.is_ascii_digit()))
        && cmp_mc(v, min).is_ge()
}

fn supported(p: &McProfile) -> Result<(), String> {
    let min = match p.loader {
        Loader::Vanilla => "1.0",
        Loader::Fabric => "1.14",
        _ => return Err(UNSUPPORTED.into()),
    };
    if release_from(&p.mc_version, min) {
        Ok(())
    } else {
        Err(UNSUPPORTED.into())
    }
}

/// The version folder the profile launches; Vanilla and Fabric profiles can omit it.
fn version_id(p: &McProfile) -> Option<String> {
    p.launcher_version_id
        .clone()
        .or_else(|| match p.loader {
            Loader::Vanilla => Some(p.mc_version.clone()),
            Loader::Fabric => p
                .loader_version
                .as_ref()
                .map(|lv| format!("fabric-loader-{lv}-{}", p.mc_version)),
            _ => None,
        })
        .filter(|s| safe(s))
}

/// Every stable Vanilla release, newest first (from Mojang's official manifest).
pub fn releases() -> Result<Vec<String>, String> {
    crate::Mojang::new()
        .release_versions("1.0", "9999")
        .map(|v| v.into_iter().filter(|v| release_from(v, "1.0")).collect())
        .map_err(|e| e.to_string())
}

/// Downloads whatever the profile's version still lacks from Mojang and Fabric. Complete
/// installations are left untouched and need no network.
pub fn prepare(p: &McProfile, official: &Official) -> Result<(), String> {
    prepare_with(p, official, &|_, _| {})
}

/// `prepare`, reporting real downloads: `(0, 0)` while a file is fetched, `(done, total)` for assets.
pub fn prepare_with(p: &McProfile, official: &Official, on: &(dyn Fn(u64, u64) + Sync)) -> Result<(), String> {
    install::run_with(
        p,
        official,
        &install::Source::default(),
        Some(&JavaFinder::default_windows()),
        on,
    )
}

pub fn validate(p: &McProfile, name: &str) -> Result<(), String> {
    supported(p)?;
    if !(3..=16).contains(&name.len())
        || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return Err("Use 3–16 letters (A–Z), digits or underscores".into());
    }
    Ok(())
}

fn safe(s: &str) -> bool {
    !s.is_empty()
        && s != "."
        && !s.contains("..")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-+".contains(&b))
}

fn version(root: &Path, id: &str) -> Result<Value, String> {
    if !safe(id) {
        return Err(MISSING.into());
    }
    let bytes = std::fs::read(root.join("versions").join(id).join(format!("{id}.json")))
        .map_err(|_| MISSING)?;
    let v: Value = serde_json::from_slice(&bytes).map_err(|_| MISSING)?;
    if v["id"] != id {
        return Err(MISSING.into());
    }
    Ok(v)
}

fn windows_lib(lib: &Value) -> bool {
    let Some(rules) = lib["rules"].as_array() else {
        return true;
    };
    rules
        .iter()
        .rev()
        .find(|r| {
            r["os"]["name"].as_str().is_none_or(|os| os == "windows")
                && r["os"]["arch"]
                    .as_str()
                    .is_none_or(|arch| matches!(arch, "x86_64" | "amd64"))
        })
        .is_some_and(|r| r["action"] == "allow")
}

/// Vanilla release and optional Fabric loader, without consulting a network manifest.
pub fn installed(official: &Official) -> Vec<(String, Option<String>)> {
    let root = &official.dot_minecraft;
    let mut versions: Vec<_> = std::fs::read_dir(root.join("versions"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let id = entry.file_name().into_string().ok()?;
            let meta = version(root, &id).ok()?;
            let (mc, loader) = if let Some(parent) = meta["inheritsFrom"].as_str() {
                let lv = id
                    .strip_prefix("fabric-loader-")?
                    .strip_suffix(&format!("-{parent}"))?;
                (parent.to_string(), Some(lv.to_string()))
            } else if [MODERN_MAIN, LEGACY_MAIN].iter().any(|m| meta["mainClass"] == *m) {
                (id.clone(), None)
            } else {
                return None;
            };
            if !release_from(&mc, if loader.is_some() { "1.14" } else { "1.0" }) {
                return None;
            }
            let cached = [&id, &mc].iter().any(|v| {
                root.join("versions")
                    .join(v)
                    .join(format!("{v}.jar"))
                    .is_file()
            });
            cached.then_some((mc, loader))
        })
        .collect();
    versions.sort_by(|a, b| cmp_mc(&b.0, &a.0).then(a.1.cmp(&b.1)));
    versions
}

fn library_path(lib: &Value) -> Option<String> {
    if let Some(path) = lib["downloads"]["artifact"]["path"].as_str() {
        return (path.ends_with(".jar") && path.split('/').all(safe)).then(|| path.to_string());
    }
    // Fabric supplies Maven coordinates without a downloads block.
    let name = lib["name"].as_str()?;
    let mut parts = name.split(':');
    let (group, artifact, ver) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() || !group.split('.').all(safe) || !safe(artifact) || !safe(ver) {
        return None;
    }
    Some(format!(
        "{}/{artifact}/{ver}/{artifact}-{ver}.jar",
        group.replace('.', "/")
    ))
}

fn javaw(java: &JavaFinder, major: u64) -> Option<PathBuf> {
    java.candidates.iter().find_map(|exe| {
        let windowed = exe.with_file_name("javaw.exe");
        (windowed.is_file() && u64::from(java_major(exe.parent()?.parent()?)) == major)
            .then_some(windowed)
    })
}

fn asset_name(name: &str) -> bool {
    name.split('/').all(|c| {
        !c.is_empty()
            && c != "."
            && c != ".."
            && !c.ends_with(['.', ' '])
            && !c.contains(['\\', ':', '*', '?', '"', '<', '>', '|'])
            && !c.chars().any(char::is_control)
    })
}

/// Lays the hashed asset objects out under their real names, never replacing an existing file.
fn copy_objects(assets: &Path, idx: &Value, dest: &Path) -> Result<(), String> {
    for (name, obj) in idx["objects"].as_object().ok_or(MISSING)? {
        let hash = obj["hash"].as_str().filter(|h| install::is_sha1(h)).ok_or(MISSING)?;
        let to = dest.join(name);
        if !asset_name(name) {
            return Err(MISSING.into());
        }
        if to.exists() {
            continue;
        }
        let from = assets.join("objects").join(&hash[..2]).join(hash);
        std::fs::create_dir_all(to.parent().ok_or(MISSING)?).map_err(|e| e.to_string())?;
        std::fs::copy(from, to).map_err(|_| MISSING)?;
    }
    Ok(())
}

// Local IDs are stable across sessions and never derived from a Microsoft account.
fn player_id(name: &str) -> String {
    let mut hash = Sha256::digest(format!("SOV:offline:{name}"));
    hash[6] = (hash[6] & 15) | 0x80;
    hash[8] = (hash[8] & 63) | 0x80;
    format!("{hash:x}")[..32].to_string()
}

/// A direct connection accepts only a host name or IP, optionally with a non-zero port.
fn server_address(address: &str) -> bool {
    if let Ok(addr) = address.parse::<std::net::SocketAddr>() {
        return addr.port() != 0 && !address.contains('%');
    }
    let (host, port) = address.split_once(':').unwrap_or((address, "25565"));
    !host.is_empty()
        && host.len() <= 253
        && host.split('.').all(|part| {
            (1..=63).contains(&part.len())
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        && port.bytes().all(|b| b.is_ascii_digit())
        && port.parse::<u16>().is_ok_and(|p| p > 0)
}

fn join_args(base: &Value, address: &str) -> Result<Vec<String>, String> {
    if !server_address(address) {
        return Err("Invalid Minecraft server address".into());
    }
    if base["arguments"]["game"].as_array().is_some_and(|args| {
        args.iter().any(|arg| {
            arg["value"]
                .as_array()
                .is_some_and(|values| values.iter().any(|v| v == "--quickPlayMultiplayer"))
        })
    }) {
        return Ok(vec!["--quickPlayMultiplayer".into(), address.into()]);
    }
    Err("Direct join is unavailable on this version. Use Multiplayer in the game.".into())
}

pub fn game(
    p: &McProfile,
    name: &str,
    instance: &Path,
    official: &Official,
    java: &JavaFinder,
    server: Option<&str>,
    hud: Option<&skin::HudConfig>,
) -> Result<Game, String> {
    validate(p, name)?;
    let root = &official.dot_minecraft;
    let id = version_id(p).ok_or(MISSING)?;
    let id = id.as_str();
    let base = version(root, &p.mc_version)?;
    let major = java_major_of(&base);
    let path = javaw(java, major)
        .or_else(|| installed_runtime(root, &base, major))
        .ok_or_else(|| java_missing(major))?;
    let assets = root.join("assets");
    let index = base["assetIndex"]["id"]
        .as_str()
        .filter(|s| safe(s))
        .ok_or(MISSING)?;
    let idx: Value = std::fs::read(assets.join("indexes").join(format!("{index}.json")))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .ok_or(MISSING)?;
    if !assets.join("objects").is_dir() {
        return Err(MISSING.into());
    }
    // Pre-1.6 versions read loose files from the game folder, 1.6–1.7.2 from a virtual folder.
    let game_assets = if idx["map_to_resources"] == true {
        instance.join("resources")
    } else if idx["virtual"] == true {
        assets.join("virtual").join(index)
    } else {
        assets.clone()
    };
    if game_assets != assets {
        copy_objects(&assets, &idx, &game_assets)?;
    }
    let natives = install::natives_dir(root, &p.mc_version);
    let needs_natives = base["libraries"].as_array().is_some_and(|libs| {
        libs.iter()
            .any(|l| windows_lib(l) && l["natives"]["windows"].is_string())
    });
    if needs_natives && !natives.is_dir() {
        return Err(MISSING.into());
    }

    let mut classpath = Vec::new();
    let mut add_libs = |meta: &Value| -> Result<(), String> {
        for lib in meta["libraries"]
            .as_array()
            .ok_or(MISSING)?
            .iter()
            .filter(|lib| windows_lib(lib))
            // Natives-only entries are extracted, not put on the classpath.
            .filter(|lib| !(lib["natives"].is_object() && lib["downloads"]["artifact"].is_null()))
        {
            let jar = root
                .join("libraries")
                .join(library_path(lib).ok_or(MISSING)?);
            if !jar.is_file() {
                return Err(MISSING.into());
            }
            classpath.push(jar);
        }
        Ok(())
    };
    let main = if p.loader == Loader::Fabric {
        let fabric = version(root, id)?;
        if fabric["inheritsFrom"] != p.mc_version || fabric["mainClass"] != FABRIC_MAIN {
            return Err(UNSUPPORTED.into());
        }
        add_libs(&fabric)?;
        FABRIC_MAIN
    } else {
        [MODERN_MAIN, LEGACY_MAIN]
            .into_iter()
            .find(|m| base["mainClass"] == *m)
            .ok_or(UNSUPPORTED)?
    };
    add_libs(&base)?;
    let size = base["downloads"]["client"]["size"]
        .as_u64()
        .ok_or(MISSING)?;
    // The official launcher may cache the vanilla jar under the Fabric installation's ID.
    let jar = [&p.mc_version[..], id]
        .into_iter()
        .map(|v| root.join("versions").join(v).join(format!("{v}.jar")))
        .find(|f| f.metadata().is_ok_and(|m| m.is_file() && m.len() == size))
        .ok_or(MISSING)?;
    classpath.push(jar);
    let cp = std::env::join_paths(classpath).map_err(|_| MISSING)?;
    let ram = p.ram_mb.unwrap_or(2048).clamp(1024, 65536);
    let mut args: Vec<String> = DEFAULT_JVM.split_whitespace().map(str::to_string).collect();
    args.extend([format!("-Xmx{ram}M"), format!("-Xms{}M", ram / 2)]);
    if major >= 25 {
        args.extend(
            [
                "--enable-native-access=ALL-UNNAMED",
                "--add-exports",
                "java.base/jdk.internal.misc=ALL-UNNAMED",
            ]
            .map(String::from),
        );
    }
    let game_dir = instance.to_str().ok_or(MISSING)?;
    let assets_dir = game_assets.to_str().ok_or(MISSING)?;
    if needs_natives {
        args.push(format!("-Djava.library.path={}", natives.to_str().ok_or(MISSING)?));
    }
    if main == LEGACY_MAIN {
        // These versions ignore --gameDir and would otherwise use the shared .minecraft folder.
        args.push(format!("-Dminecraft.applet.TargetDirectory={game_dir}"));
    }
    // Extra log4j lookup guard for every version (ignored by log4j builds that lack the switch).
    args.push("-Dlog4j2.formatMsgNoLookups=true".into());
    if let Some(arg) = install::log_config(root, &base, major >= 17)? {
        args.push(arg);
    }
    if p.loader == Loader::Fabric {
        args.extend(skin::launch_args(instance, name, &p.mc_version, hud));
    }
    args.extend(
        ["-Dminecraft.launcher.brand=SOV", "-cp", cp.to_str().ok_or(MISSING)?, main].map(String::from),
    );
    let uuid = player_id(name);
    if let Some(template) = base["minecraftArguments"].as_str() {
        let root_assets = assets.to_str().ok_or(MISSING)?;
        let vars = [
            ("auth_player_name", name),
            ("auth_session", "0"),
            ("auth_uuid", uuid.as_str()),
            ("auth_access_token", ""),
            ("user_type", "legacy"),
            ("user_properties", "{}"),
            ("version_name", id),
            ("version_type", "release"),
            ("game_directory", game_dir),
            ("game_assets", assets_dir),
            ("assets_root", root_assets),
            ("assets_index_name", index),
            ("profile_name", name),
        ];
        args.extend(template.split_whitespace().map(|tok| {
            let mut t = tok.to_string();
            for (k, v) in vars {
                t = t.replace(&format!("${{{k}}}"), v);
            }
            if t.contains("${") {
                t.clear();
            }
            t
        }));
    } else {
        args.extend(
            [
                "--username",
                name,
                "--uuid",
                &uuid,
                "--version",
                id,
                "--gameDir",
                game_dir,
                "--assetsDir",
                assets_dir,
                "--assetIndex",
                index,
                "--accessToken",
                "",
                "--versionType",
                "release",
            ]
            .map(String::from),
        );
    }
    if let Some(address) = server {
        args.extend(join_args(&base, address)?);
    }
    if let Some((w, h)) = p.resolution {
        args.extend([
            "--width".into(),
            w.to_string(),
            "--height".into(),
            h.to_string(),
        ]);
    }
    Ok(Game {
        id: GameId::new(Source::Minecraft, "java"),
        name: "Minecraft".into(),
        source: Source::Minecraft,
        install_dir: instance.into(),
        launch: LaunchTarget::Exe { path, args },
        art: Art::default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_component_prefers_metadata_then_major_mapping() {
        let with = serde_json::json!({"javaVersion":{"component":"java-runtime-gamma","majorVersion":17}});
        assert_eq!(runtime_component(&with, 17).as_deref(), Some("java-runtime-gamma"));
        assert_eq!(runtime_component(&Value::Null, 8).as_deref(), Some("jre-legacy"));
        assert_eq!(runtime_component(&Value::Null, 21).as_deref(), Some("java-runtime-delta"));
        assert_eq!(runtime_component(&Value::Null, 11), None);
    }
    use serde_json::json;

    #[test]
    #[ignore = "checks local installations with Java --dry-run; does not start the game"]
    fn verify_installed_clients() {
        let official = Official::default_windows().unwrap();
        let java = JavaFinder::default_windows();
        let dir = tempfile::tempdir().unwrap();
        let versions = installed(&official);
        assert!(!versions.is_empty());
        // Every version is checked; failures are reported together with their version ID.
        let mut failed = Vec::new();
        for (mc, lv) in versions {
            let id = lv
                .as_ref()
                .map_or_else(|| mc.clone(), |v| format!("fabric-loader-{v}-{mc}"));
            let loader = if lv.is_some() { "fabric" } else { "vanilla" };
            let p =
                serde_json::from_value(json!({"id":"p1","name":"Test","kind":"custom","created":0,
                "mc_version":mc,"loader":loader,"loader_version":lv,"launcher_version_id":id}))
                .unwrap();
            let g = match game(&p, "LocalTest", dir.path(), &official, &java, None, None) {
                Ok(g) => g,
                Err(e) => {
                    failed.push(format!("{id}: {e}"));
                    continue;
                }
            };
            let LaunchTarget::Exe { path, args } = g.launch else {
                panic!()
            };
            let output = std::process::Command::new(path.with_file_name("java.exe"))
                .current_dir(dir.path())
                .arg("--dry-run")
                .args(args)
                .output()
                .unwrap();
            if output.status.success() {
                println!("{id} OK");
            } else {
                failed.push(format!("{id}: {}", String::from_utf8_lossy(&output.stderr)));
            }
        }
        assert!(failed.is_empty(), "{}", failed.join("\n"));
    }

    fn cached_legacy(root: &Path, log: Option<&str>, java_major: u64) -> Value {
        let mut meta = json!({"id":"1.16.5","mainClass":MODERN_MAIN,"assetIndex":{"id":"1.16"},
            "javaVersion":{"majorVersion":java_major},"downloads":{"client":{"size":3}},"libraries":[]});
        if let Some(id) = log {
            meta["logging"] = json!({"client":{"argument":"-Dlog4j.configurationFile=${path}",
                "file":{"id":id,"sha1":"0".repeat(40),"size":1,"url":"https://launcher.mojang.com/v1/objects/x/y"}}});
        }
        let v = root.join("versions/1.16.5");
        std::fs::create_dir_all(&v).unwrap();
        std::fs::write(v.join("1.16.5.json"), meta.to_string()).unwrap();
        meta
    }

    #[test]
    fn log_config_is_required_for_legacy_but_optional_for_modern() {
        let d = tempfile::tempdir().unwrap();
        for id in ["client-1.7.xml", "client-1.12.xml"] {
            let base = cached_legacy(d.path(), Some(id), 8);
            let e = install::log_config(d.path(), &base, false).unwrap_err();
            assert!(e.contains(id), "{e}");
            assert_eq!(install::log_config(d.path(), &base, true).unwrap(), None);
            let dir = d.path().join("assets/log_configs");
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join(id), b"<x/>").unwrap();
            let arg = install::log_config(d.path(), &base, false).unwrap().unwrap();
            assert!(arg.starts_with("-Dlog4j.configurationFile=") && arg.ends_with(id), "{arg}");
        }
        assert_eq!(install::log_config(d.path(), &json!({}), false).unwrap(), None);
        let bad = cached_legacy(d.path(), Some("../evil.xml"), 8);
        assert!(install::log_config(d.path(), &bad, true).is_err());
    }

    #[test]
    fn official_launcher_hosts_are_allowed_for_legacy_clients() {
        let list = install::Source::default().allowed;
        for url in [
            "https://launcher.mojang.com/v1/objects/abc/client.jar",
            "https://launchermeta.mojang.com/v1/packages/abc/1.8.json",
        ] {
            assert!(list.iter().any(|p| url.starts_with(p.as_str())), "{url}");
        }
        assert!(!list.iter().any(|p| "https://launcher.mojang.com.evil.net/x".starts_with(p.as_str())));
        assert!(!list.iter().any(|p| "http://launcher.mojang.com/x".starts_with(p.as_str())));
    }

    #[test]
    #[ignore = "Starts a cached Minecraft client in a temporary instance against loopback"]
    fn local_direct_join() {
        use std::{
            net::TcpListener,
            time::{Duration, Instant},
        };
        let official = Official::default_windows().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let (mc, lv) = installed(&official)
            .into_iter()
            .find(|(mc, lv)| lv.is_none() && cmp_mc(mc, "1.20").is_ge())
            .or_else(|| {
                installed(&official)
                    .into_iter()
                    .find(|(mc, _)| cmp_mc(mc, "1.20").is_ge())
            })
            .expect("Install a recent Java client first");
        let id = lv
            .as_ref()
            .map_or_else(|| mc.clone(), |v| format!("fabric-loader-{v}-{mc}"));
        let loader = if lv.is_some() { "fabric" } else { "vanilla" };
        let p = serde_json::from_value(json!({"id":"p1","name":"Local","kind":"custom","created":0,
            "mc_version":mc,"loader":loader,"loader_version":lv,"launcher_version_id":id,"resolution":[854,480]})).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let g = game(
            &p,
            "LocalTest",
            dir.path(),
            &official,
            &JavaFinder::default_windows(),
            Some(&address),
            None,
        )
        .unwrap();
        let LaunchTarget::Exe { path, args } = g.launch else {
            panic!()
        };
        let mut child = std::process::Command::new(path)
            .current_dir(dir.path())
            .args(args)
            .spawn()
            .unwrap();
        let start = Instant::now();
        let mut connected = false;
        while start.elapsed() < Duration::from_secs(100) && child.try_wait().unwrap().is_none() {
            if let Ok((mut stream, _)) = listener.accept() {
                use std::io::Read;
                stream.set_nonblocking(false).unwrap();
                let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                let mut buf = [0u8; 1024];
                connected = stream.read(&mut buf).unwrap_or_default() > 0;
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        let _ = child.kill();
        let _ = child.wait();
        assert!(connected, "{id} never sent data to the local server");
        println!("{id} sent a connection to loopback");
    }

    #[test]
    fn every_stable_release_is_valid_for_vanilla_and_fabric_from_1_14() {
        let mk = |mc: &str, l: &str| -> McProfile {
            serde_json::from_value(json!({"id":"p","name":"T","kind":"custom","created":0,
                "mc_version":mc,"loader":l}))
            .unwrap()
        };
        for mc in ["1.0", "1.8.9", "1.12.2", "1.21.1", "26.1"] {
            assert!(validate(&mk(mc, "vanilla"), "Ava").is_ok(), "{mc}");
        }
        assert!(validate(&mk("1.14.4", "fabric"), "Ava").is_ok());
        for (mc, l) in [("1.13.2", "fabric"), ("24w14a", "vanilla"), ("1.8.9-pre1", "vanilla"), ("1.20.1", "forge")] {
            assert!(validate(&mk(mc, l), "Ava").is_err(), "{mc} {l}");
        }
        assert!(validate(&mk("1.8.9", "vanilla"), "a").is_err());
        assert_eq!(version_id(&mk("1.8.9", "vanilla")).unwrap(), "1.8.9");
    }

    #[test]
    fn legacy_version_gets_natives_assets_and_substituted_arguments() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("mc");
        let java_home = d.path().join("jre");
        std::fs::create_dir_all(java_home.join("bin")).unwrap();
        std::fs::write(java_home.join("release"), "JAVA_VERSION=\"1.8.0_1\"\n").unwrap();
        std::fs::write(java_home.join("bin/java.exe"), b"").unwrap();
        std::fs::write(java_home.join("bin/javaw.exe"), b"").unwrap();
        let v = root.join("versions/1.8.9");
        std::fs::create_dir_all(v.join("natives-sov")).unwrap();
        std::fs::write(v.join("1.8.9.jar"), b"jar").unwrap();
        std::fs::create_dir_all(root.join("libraries/a")).unwrap();
        std::fs::write(root.join("libraries/a/l.jar"), b"l").unwrap();
        let meta = json!({"id":"1.8.9","mainClass":MODERN_MAIN,"assetIndex":{"id":"1.8"},
            "minecraftArguments":"--username ${auth_player_name} --version ${version_name} --assetsDir ${assets_root} --accessToken ${auth_access_token} --bad ${nope}",
            "downloads":{"client":{"size":3}},
            "libraries":[{"name":"a:l:1","downloads":{"artifact":{"path":"a/l.jar"}}},
                {"name":"n:n:1","natives":{"windows":"natives-windows"}}]});
        std::fs::write(v.join("1.8.9.json"), meta.to_string()).unwrap();
        let assets = root.join("assets");
        std::fs::create_dir_all(assets.join("indexes")).unwrap();
        std::fs::create_dir_all(assets.join("objects")).unwrap();
        std::fs::write(assets.join("indexes/1.8.json"), r#"{"objects":{}}"#).unwrap();
        let p: McProfile = serde_json::from_value(json!({"id":"p","name":"T","kind":"custom","created":0,
            "mc_version":"1.8.9","loader":"vanilla"}))
        .unwrap();
        let java = JavaFinder { candidates: vec![java_home.join("bin/java.exe")] };
        let g = game(&p, "Ava", d.path(), &Official { dot_minecraft: root.clone() }, &java, None, None).unwrap();
        let LaunchTarget::Exe { args, .. } = g.launch else { panic!() };
        let at = |k: &str| args.iter().position(|a| a == k).unwrap();
        assert_eq!(args[at("--username") + 1], "Ava");
        assert_eq!(args[at("--version") + 1], "1.8.9");
        assert_eq!(args[at("--accessToken") + 1], "");
        assert_eq!(args[at("--bad") + 1], "");
        assert!(args.iter().any(|a| a.starts_with("-Djava.library.path=") && a.contains("natives-sov")));
        // A Java of another version is never substituted.
        std::fs::write(java_home.join("release"), "JAVA_VERSION=\"17.0.1\"\n").unwrap();
        let e = game(&p, "Ava", d.path(), &Official { dot_minecraft: root }, &java, None, None).unwrap_err();
        assert!(e.contains("Java 8"), "{e}");
    }

    #[test]
    fn direct_join_only_uses_supported_versions_and_one_validated_address() {
        let base = json!({"arguments":{"game":["--username", {"value":["--quickPlayMultiplayer", "address"]}]}});
        for addr in [
            "localhost",
            "127.0.0.1:25565",
            "[::1]:25565",
            "friends-1.example.net:25566",
        ] {
            assert_eq!(
                join_args(&base, addr).unwrap(),
                ["--quickPlayMultiplayer", addr]
            );
        }
        for addr in [
            "",
            "-bad",
            "server:0",
            "server:65536",
            "a..b",
            "https://example.org",
            "x --demo",
            "a/b",
        ] {
            assert!(join_args(&base, addr).is_err(), "{addr}");
        }
        assert!(join_args(&json!({}), "localhost").is_err());
    }

    #[test]
    fn only_cached_windows_jars_and_safe_fabric_coordinates() {
        assert!(!windows_lib(
            &json!({"rules":[{"action":"allow","os":{"name":"linux"}}]})
        ));
        assert!(windows_lib(
            &json!({"rules":[{"action":"allow","os":{"name":"windows"}}]})
        ));
        assert_eq!(
            library_path(&json!({"name":"net.fabricmc:loader:1.2"})).unwrap(),
            "net/fabricmc/loader/1.2/loader-1.2.jar"
        );
        assert!(
            library_path(&json!({"downloads":{"artifact":{"path":"../../other.jar"}}})).is_none()
        );
        assert!(library_path(&json!({"name":"../evil:a:1"})).is_none());
        assert_eq!(player_id("Ava"), player_id("Ava"));
        assert_ne!(player_id("Ava"), player_id("Ada"));
    }
}
