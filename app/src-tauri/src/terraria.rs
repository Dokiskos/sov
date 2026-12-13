//! A Terraria server: the official dedicated server from terraria.org (pinned version and hash),
//! started with a config file, reached by friends through a playit tunnel. One per PC.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

const URL: &str = "https://terraria.org/api/download/pc-dedicated-server/terraria-server-1462.zip";
const SHA256: &str = "51a1f96c9f2c781cfaa28bd2467d4d11427fad3da90c3e6d21984ba6278deb80";
/// The Windows build inside the zip.
const INNER: &str = "1462/Windows/";
const LOG_LINES: usize = 500;
/// The Windows server needs XNA Framework 4.0, which most PCs lack. Microsoft's redistributable
/// (signed) is unpacked with `msiexec /a`, nothing installed: its DLLs go next to the server.
const XNA_URL: &str = "https://download.microsoft.com/download/A/C/2/AC2C903B-E6E8-42C2-9FD7-BEBAC362A930/xnafx40_redist.msi";
const XNA_SHA256: &str = "47260420773a20443fb1e38a89b7f39c5237a80a842de598e6c8f7f90a3bbd6d";
/// What the server loads from the unpacked package; a folder means its Microsoft.Xna.Framework*.dll.
const XNA_FILES: [&str; 4] = [
    "Program Files/Microsoft XNA/XNA Game Studio/",
    "Program Files/Microsoft Shared/XNA/Framework/v4.0/XnaNative.dll",
    "Win/System/msvcr100.dll",
    "Win/System/msvcp100.dll",
];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct TrSettings {
    pub world: String,
    /// 1 small, 2 medium, 3 large
    pub size: u8,
    /// 0 classic, 1 expert, 2 master, 3 journey
    pub difficulty: u8,
    pub password: String,
    pub max_players: u8,
}

impl Default for TrSettings {
    fn default() -> Self {
        TrSettings { world: "World".into(), size: 2, difficulty: 0, password: String::new(), max_players: 8 }
    }
}

/// The settings end up in a `key=value` file: no line breaks, nothing outside the ranges.
pub fn validate(s: &TrSettings) -> Result<(), String> {
    let w = s.world.trim();
    if w.is_empty() || w.len() > 32 || !w.chars().all(|c| c.is_alphanumeric() || " -_".contains(c)) {
        return Err("World name: 1–32 letters, digits, spaces, - or _".into());
    }
    if !(1..=3).contains(&s.size) || s.difficulty > 3 || s.max_players == 0 {
        return Err("Invalid world settings".into());
    }
    if s.password.len() > 32 || s.password.chars().any(char::is_control) {
        return Err("Password: up to 32 characters".into());
    }
    Ok(())
}

/// `serverconfig.txt`: the world is made on first start (size and difficulty count only then).
pub fn config(s: &TrSettings, worlds: &Path) -> String {
    let w = s.world.trim();
    let mut c = format!(
        "world={}\nautocreate={}\nworldname={w}\ndifficulty={}\nmaxplayers={}\nport=7777\nworldpath={}\nupnp=0\n",
        worlds.join(format!("{w}.wld")).display(),
        s.size,
        s.difficulty,
        s.max_players,
        worlds.display(),
    );
    if !s.password.is_empty() {
        c.push_str(&format!("password={}\n", s.password));
    }
    c
}

/// Unpacks the XNA package into `work` and copies its DLLs into `server`.
pub fn add_xna(msi: &[u8], server: &Path, work: &Path) -> Result<(), String> {
    if format!("{:x}", Sha256::digest(msi)) != XNA_SHA256 {
        return Err("XNA download is damaged".into());
    }
    let _ = std::fs::remove_dir_all(work);
    let out = work.join("out");
    std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
    let file = work.join("xna.msi");
    std::fs::write(&file, msi).map_err(|e| e.to_string())?;
    let mut cmd = Command::new("msiexec");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // msiexec wants quotes around the value only, which Command's own quoting won't give
        cmd.raw_arg(format!("/a \"{}\" /qn TARGETDIR=\"{}\"", file.display(), out.display()));
    }
    if !cmd.status().map_err(|e| e.to_string())?.success() {
        return Err("XNA could not be unpacked".into());
    }
    for rel in XNA_FILES {
        let src = out.join(rel);
        let files: Vec<PathBuf> = if rel.ends_with('/') {
            let xna = |p: &PathBuf| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("Microsoft.Xna.Framework"));
            std::fs::read_dir(&src).map_err(|e| e.to_string())?.flatten().map(|e| e.path()).filter(xna).collect()
        } else {
            vec![src]
        };
        for f in files {
            std::fs::copy(&f, server.join(f.file_name().ok_or("bad XNA file")?)).map_err(|e| format!("XNA: {e}"))?;
        }
    }
    let _ = std::fs::remove_dir_all(work);
    Ok(())
}

/// Puts the zip's Windows build in `dir` after checking its hash.
pub fn unpack(zip: &[u8], dir: &Path) -> Result<(), String> {
    if format!("{:x}", Sha256::digest(zip)) != SHA256 {
        return Err("Terraria server download is damaged".into());
    }
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(zip)).map_err(|e| e.to_string())?;
    let tmp = dir.with_extension("part");
    let _ = std::fs::remove_dir_all(&tmp);
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|e| e.to_string())?;
        // enclosed_name refuses "../" paths
        let Some(rel) = f.enclosed_name().and_then(|p| p.strip_prefix(INNER).ok().map(Path::to_path_buf)) else { continue };
        if f.is_dir() || rel.as_os_str().is_empty() {
            continue;
        }
        let out = tmp.join(rel);
        std::fs::create_dir_all(out.parent().unwrap_or(&tmp)).map_err(|e| e.to_string())?;
        let mut data = Vec::new();
        f.read_to_end(&mut data).map_err(|e| e.to_string())?;
        std::fs::write(out, data).map_err(|e| e.to_string())?;
    }
    let _ = std::fs::remove_dir_all(dir);
    std::fs::rename(&tmp, dir).map_err(|e| e.to_string())
}

#[derive(Default)]
pub struct Shared {
    running: bool,
    stdin: Option<ChildStdin>,
    pid: Option<u32>,
    log: VecDeque<String>,
    address: Option<String>,
    address_error: Option<String>,
    playit: Option<Child>,
}

#[derive(Default)]
pub struct TrServer(Arc<Mutex<Shared>>);

fn push(sh: &Arc<Mutex<Shared>>, line: String) {
    if let Ok(mut s) = sh.lock() {
        if s.log.len() >= LOG_LINES {
            s.log.pop_front();
        }
        s.log.push_back(line);
    }
}

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.state::<crate::commands::SharedState>().lock().map_err(|e| e.to_string())?.data_dir.join("terraria"))
}

fn exe(d: &Path) -> PathBuf {
    d.join("server").join("TerrariaServer.exe")
}

fn load_settings(d: &Path) -> TrSettings {
    std::fs::read(d.join("settings.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

#[derive(Serialize)]
pub struct TrView {
    installed: bool,
    running: bool,
    address: Option<String>,
    address_error: Option<String>,
    log: Vec<String>,
    settings: TrSettings,
    /// worlds already made (their names)
    worlds: Vec<String>,
    playit: bool,
    dpi_tool: Option<&'static str>,
}

#[tauri::command]
pub fn tr_status(app: AppHandle) -> Result<TrView, String> {
    let d = dir(&app)?;
    let worlds = std::fs::read_dir(d.join("worlds"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.path().file_name()?.to_str()?.strip_suffix(".wld").map(str::to_string))
        .collect();
    let s = app.state::<TrServer>();
    let s = s.0.lock().map_err(|e| e.to_string())?;
    Ok(TrView {
        installed: exe(&d).is_file() && d.join("server").join("Microsoft.Xna.Framework.dll").is_file(),
        running: s.running,
        address: s.address.clone().filter(|_| s.running),
        address_error: s.address_error.clone().filter(|_| s.running),
        log: s.log.iter().cloned().collect(),
        settings: load_settings(&d),
        worlds,
        playit: crate::playit::secret(&app).is_some(),
        dpi_tool: if s.running { crate::mcserver::dpi_tool() } else { None },
    })
}

/// Downloads the server from terraria.org (progress as "tr-progress").
#[tauri::command]
pub async fn tr_install(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let d = dir(&app)?;
        let zip = crate::clips::fetch(&app, URL, "tr-progress")?;
        let msi = crate::clips::fetch(&app, XNA_URL, "tr-progress")?;
        unpack(&zip, &d.join("server"))?;
        add_xna(&msi, &d.join("server"), &d.join("xna"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn tr_start(settings: TrSettings, app: AppHandle) -> Result<(), String> {
    validate(&settings)?;
    let d = dir(&app)?;
    if !exe(&d).is_file() {
        return Err("Download the Terraria server first".into());
    }
    let sh = app.state::<TrServer>().0.clone();
    if sh.lock().map_err(|e| e.to_string())?.running {
        return Err("The server is already running".into());
    }
    let worlds = d.join("worlds");
    std::fs::create_dir_all(&worlds).map_err(|e| e.to_string())?;
    std::fs::write(d.join("settings.json"), serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let cfg = d.join("serverconfig.txt");
    std::fs::write(&cfg, config(&settings, &worlds)).map_err(|e| e.to_string())?;
    let mut child = spawn(&d.join("server"), &cfg).map_err(|e| format!("Server could not start: {e}"))?;
    for r in [child.stdout.take().map(|o| Box::new(o) as Box<dyn Read + Send>), child.stderr.take().map(|e| Box::new(e) as Box<dyn Read + Send>)].into_iter().flatten() {
        let sh = sh.clone();
        std::thread::spawn(move || BufReader::new(r).lines().map_while(Result::ok).for_each(|l| push(&sh, l)));
    }
    {
        let mut s = sh.lock().map_err(|e| e.to_string())?;
        s.log.clear();
        s.stdin = child.stdin.take();
        s.pid = Some(child.id());
        s.running = true;
        s.address = None;
        s.address_error = None;
    }
    // shortcut: one playitd per PC; with a Minecraft server's already running this one fails to
    // start, which is fine: that one carries every tunnel of the account.
    if let Ok(d) = crate::playit::start_daemon(&app) {
        sh.lock().map_err(|e| e.to_string())?.playit = Some(d);
    }
    let (key, pdir, a) = (crate::playit::secret(&app).unwrap_or_default(), crate::playit::dir(&app)?, sh.clone());
    std::thread::spawn(move || {
        let r = crate::playit::address(&key, &crate::playit::TERRARIA, &[], &pdir);
        if let Ok(mut s) = a.lock() {
            match r {
                Ok(addr) => {
                    crate::friends::set_hosting(Some(serde_json::json!({ "game": "terraria", "address": addr, "name": "Terraria" })));
                    s.address = Some(addr);
                }
                Err(e) => s.address_error = Some(e),
            }
        }
    });
    std::thread::spawn(move || {
        let code = child.wait().ok().and_then(|s| s.code());
        if let Ok(mut s) = sh.lock() {
            s.running = false;
            crate::friends::set_hosting(None);
            s.stdin = None;
            s.pid = None;
            if let Some(mut d) = s.playit.take() {
                let _ = d.kill();
            }
            s.log.push_back(format!("Server stopped{}", code.map(|c| format!(" (code {c})")).unwrap_or_default()));
        }
    });
    Ok(())
}

/// What the server reads as one console line. Its console input is UTF-16 (a UTF-8 line is never
/// finished for it: found 2026-12-13, "exit" through the pipe did nothing).
fn line_bytes(line: &str) -> Vec<u8> {
    format!("{line}\r\n").encode_utf16().flat_map(u16::to_le_bytes).collect()
}

fn spawn(server: &Path, cfg: &Path) -> std::io::Result<Child> {
    let mut cmd = Command::new(server.join("TerrariaServer.exe"));
    cmd.arg("-config").arg(cfg).current_dir(server).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd.spawn()
}

/// A console line; "exit" saves the world and stops.
#[tauri::command]
pub fn tr_command(line: String, app: AppHandle) -> Result<(), String> {
    let line = line.trim();
    if line.is_empty() || line.len() > 256 || line.contains(['\n', '\r']) {
        return Err("Invalid command".into());
    }
    let s = app.state::<TrServer>();
    let mut s = s.0.lock().map_err(|e| e.to_string())?;
    s.log.push_back(format!("> {line}"));
    let w = s.stdin.as_mut().ok_or("The server is not running")?;
    w.write_all(&line_bytes(line)).and_then(|_| w.flush()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn tr_stop(app: AppHandle) -> Result<(), String> {
    tr_command("exit".into(), app)
}

/// When the app quits: save and stop; end the tunnel.
pub fn stop_on_exit(app: &AppHandle) {
    if let Ok(mut s) = app.state::<TrServer>().0.lock() {
        if let (true, Some(w)) = (s.running, s.stdin.as_mut()) {
            let _ = w.write_all(&line_bytes("exit")).and_then(|_| w.flush());
        }
        if let Some(mut d) = s.playit.take() {
            let _ = d.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_are_checked_and_written_as_a_config() {
        let s = TrSettings { world: "Doki World".into(), size: 1, difficulty: 2, password: "p@ss".into(), max_players: 4 };
        validate(&s).unwrap();
        let c = config(&s, Path::new("C:/w"));
        for line in ["autocreate=1", "worldname=Doki World", "difficulty=2", "maxplayers=4", "port=7777", "password=p@ss"] {
            assert!(c.lines().any(|l| l == line), "{line} in {c}");
        }
        assert!(c.lines().any(|l| l.starts_with("world=") && l.ends_with("Doki World.wld")));
        assert!(!config(&TrSettings::default(), Path::new("C:/w")).contains("password="));
        for bad in [
            TrSettings { world: "a\nport=1".into(), ..Default::default() },
            TrSettings { world: "".into(), ..Default::default() },
            TrSettings { size: 4, ..Default::default() },
            TrSettings { password: "x\ny".into(), ..Default::default() },
            TrSettings { max_players: 0, ..Default::default() },
        ] {
            assert!(validate(&bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn a_damaged_download_is_refused() {
        let d = std::env::temp_dir().join("doki-tr-test").join("server");
        assert!(unpack(b"not a zip", &d).is_err());
        assert!(!d.exists());
        assert_eq!(line_bytes("ex"), [b'e', 0, b'x', 0, b'\r', 0, b'\n', 0]);
    }

    /// Starts a real server the way the app does and stops it with "exit":
    /// `DOKI_TR_SERVER=<server dir> DOKI_TR_CFG=<serverconfig.txt> cargo test -p aurum-app live_terraria_exit -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_terraria_exit() {
        let mut c = spawn(Path::new(&std::env::var("DOKI_TR_SERVER").unwrap()), Path::new(&std::env::var("DOKI_TR_CFG").unwrap())).unwrap();
        let out = c.stdout.take().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || BufReader::new(out).lines().map_while(Result::ok).for_each(|l| { let _ = tx.send(l); }));
        let started = std::time::Instant::now();
        while let Ok(l) = rx.recv_timeout(std::time::Duration::from_secs(120)) {
            if l.contains("Server started") { break; }
        }
        println!("started after {:?}", started.elapsed());
        let mut i = c.stdin.take().unwrap();
        i.write_all(&line_bytes("exit")).unwrap();
        i.flush().unwrap();
        let t = std::time::Instant::now();
        while t.elapsed() < std::time::Duration::from_secs(60) {
            if let Some(s) = c.try_wait().unwrap() { println!("exited {s:?} after {:?}", t.elapsed()); for l in rx.try_iter() { println!("{l}"); } return; }
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
        let _ = c.kill();
        panic!("did not stop on exit");
    }

    /// `DOKI_TR_ZIP=<zip> DOKI_XNA=<msi> DOKI_TR_OUT=<dir>/server cargo test -p aurum-app live_terraria_unpack -- --ignored`
    #[test]
    #[ignore]
    fn live_terraria_unpack() {
        let zip = std::fs::read(std::env::var("DOKI_TR_ZIP").unwrap()).unwrap();
        let msi = std::fs::read(std::env::var("DOKI_XNA").unwrap()).unwrap();
        let out = PathBuf::from(std::env::var("DOKI_TR_OUT").unwrap());
        unpack(&zip, &out).unwrap();
        add_xna(&msi, &out, &out.with_file_name("xna")).unwrap();
        for f in ["TerrariaServer.exe", "Microsoft.Xna.Framework.dll", "Microsoft.Xna.Framework.Game.dll", "XnaNative.dll", "msvcr100.dll"] {
            assert!(out.join(f).is_file(), "{f}");
        }
    }
}
