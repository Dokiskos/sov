//! Local profile launch using only a previously installed Java Edition version.
use std::path::{Path, PathBuf};

use aurum_library::{Art, Game, GameId, LaunchTarget, Source};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{
    cmp_mc, loader::java::java_major, official::DEFAULT_JVM, JavaFinder, Loader, McProfile,
    Official,
};

const MISSING: &str =
    "Start this version once in the official launcher to install the files for offline play";
const UNSUPPORTED: &str = "Offline play requires Vanilla or Fabric 1.19 or newer";
const JAVA: &str = "The Java runtime for this version is missing";

pub fn validate(p: &McProfile, name: &str) -> Result<(), String> {
    if !matches!(p.loader, Loader::Vanilla | Loader::Fabric)
        || cmp_mc(&p.mc_version, "1.19").is_lt()
    {
        return Err(UNSUPPORTED.into());
    }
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
            } else if meta["mainClass"] == "net.minecraft.client.main.Main" {
                (id.clone(), None)
            } else {
                return None;
            };
            if !safe(&mc) || cmp_mc(&mc, "1.19").is_lt() {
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
) -> Result<Game, String> {
    validate(p, name)?;
    let root = &official.dot_minecraft;
    let id = p
        .launcher_version_id
        .as_deref()
        .filter(|s| safe(s))
        .ok_or(MISSING)?;
    let base = version(root, &p.mc_version)?;
    let major = base["javaVersion"]["majorVersion"].as_u64().ok_or(JAVA)?;
    let path = javaw(java, major).ok_or(JAVA)?;
    let assets = root.join("assets");
    let index = base["assetIndex"]["id"]
        .as_str()
        .filter(|s| safe(s))
        .ok_or(MISSING)?;
    if !assets
        .join("indexes")
        .join(format!("{index}.json"))
        .is_file()
        || !assets.join("objects").is_dir()
    {
        return Err(MISSING.into());
    }

    let mut classpath = Vec::new();
    let mut add_libs = |meta: &Value| -> Result<(), String> {
        for lib in meta["libraries"]
            .as_array()
            .ok_or(MISSING)?
            .iter()
            .filter(|lib| windows_lib(lib))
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
        if fabric["inheritsFrom"] != p.mc_version
            || fabric["mainClass"] != "net.fabricmc.loader.impl.launch.knot.KnotClient"
        {
            return Err(UNSUPPORTED.into());
        }
        add_libs(&fabric)?;
        "net.fabricmc.loader.impl.launch.knot.KnotClient"
    } else {
        "net.minecraft.client.main.Main"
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
    let assets_dir = assets.to_str().ok_or(MISSING)?;
    args.extend(
        [
            "-Dminecraft.launcher.brand=SOV",
            "-cp",
            cp.to_str().ok_or(MISSING)?,
            main,
            "--username",
            name,
            "--uuid",
            &player_id(name),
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
    use serde_json::json;

    #[test]
    #[ignore = "checks local installations with Java --dry-run; does not start the game"]
    fn verify_installed_clients() {
        let official = Official::default_windows().unwrap();
        let java = JavaFinder::default_windows();
        let dir = tempfile::tempdir().unwrap();
        let versions = installed(&official);
        assert!(!versions.is_empty());
        for (mc, lv) in versions {
            let id = lv
                .as_ref()
                .map_or_else(|| mc.clone(), |v| format!("fabric-loader-{v}-{mc}"));
            let loader = if lv.is_some() { "fabric" } else { "vanilla" };
            let p =
                serde_json::from_value(json!({"id":"p1","name":"Test","kind":"custom","created":0,
                "mc_version":mc,"loader":loader,"loader_version":lv,"launcher_version_id":id}))
                .unwrap();
            let g = game(&p, "LocalTest", dir.path(), &official, &java, None).unwrap();
            let LaunchTarget::Exe { path, args } = g.launch else {
                panic!()
            };
            let output = std::process::Command::new(path.with_file_name("java.exe"))
                .current_dir(dir.path())
                .arg("--dry-run")
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            println!("{id} OK");
        }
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
