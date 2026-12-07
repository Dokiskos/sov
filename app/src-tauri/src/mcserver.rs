//! A Minecraft server for a profile, run on this PC (free: no hosting). One at a time. Friends join
//! through the player's playit.gg tunnel, whose address stays the same.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use aurum_minecraft::server::{accept_eula, eula_accepted, prepare, read_settings, server_dir, use_world, write_settings, Settings};
use aurum_minecraft::{JavaFinder, Loader, LoaderMeta};
use aurum_minecraft::modrinth::Modrinth;
use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::minecraft::{total_memory_mb, McState};

const LOG_LINES: usize = 500;

#[derive(Default)]
pub struct McServer(Arc<Mutex<Shared>>);

#[derive(Default)]
struct Shared {
    /// the profile whose server is (or was last) running
    id: Option<String>,
    running: bool,
    starting: bool,
    stdin: Option<ChildStdin>,
    pid: Option<u32>,
    address: Option<String>,
    /// why there is no address (shown in its place)
    address_error: Option<String>,
    log: VecDeque<String>,
    /// playitd, running for as long as the server does
    playit: Option<Child>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct ServerView {
    pub running: bool,
    pub starting: bool,
    pub address: Option<String>,
    pub address_error: Option<String>,
    pub log: Vec<String>,
    pub eula: bool,
    /// another profile's server is running
    pub busy: bool,
    pub settings: Settings,
    /// a playit.gg account is linked
    pub playit: bool,
    /// this PC's memory, for the RAM slider
    pub total_mb: u64,
}

fn push(sh: &Arc<Mutex<Shared>>, line: String) {
    if let Ok(mut s) = sh.lock() {
        if s.log.len() >= LOG_LINES {
            s.log.pop_front();
        }
        s.log.push_back(line);
    }
}

fn read_lines(sh: Arc<Mutex<Shared>>, r: impl Read + Send + 'static) {
    std::thread::spawn(move || {
        for line in BufReader::new(r).lines().map_while(Result::ok) {
            push(&sh, line);
        }
    });
}

#[tauri::command]
pub fn mc_server_status(id: String, app: AppHandle) -> Result<ServerView, String> {
    let dir = server_dir(&app.state::<McState>().paths.instance(&id));
    let s = app.state::<McServer>();
    let s = s.0.lock().map_err(|e| e.to_string())?;
    let mine = s.id.as_deref() == Some(id.as_str());
    Ok(ServerView {
        running: mine && s.running,
        starting: mine && s.starting,
        address: if mine && s.running { s.address.clone() } else { None },
        address_error: if mine && s.running { s.address_error.clone() } else { None },
        log: if mine { s.log.iter().cloned().collect() } else { vec![] },
        eula: eula_accepted(&dir),
        busy: !mine && (s.running || s.starting),
        settings: read_settings(&dir),
        total_mb: total_memory_mb(),
        playit: crate::playit::secret(&app).is_some(),
    })
}

#[tauri::command]
/// `world`: a single-player world folder to play (copied into the server once), else `settings.level`.
/// `ram_mb`: the most memory the server may use; None = automatic.
pub async fn mc_server_start(
    id: String,
    accept: bool,
    settings: Settings,
    world: Option<String>,
    ram_mb: Option<u64>,
    app: AppHandle,
) -> Result<(), String> {
    let sh = app.state::<McServer>().0.clone();
    {
        let mut s = sh.lock().map_err(|e| e.to_string())?;
        if s.running || s.starting {
            return Err("A server is already running".into());
        }
        *s = Shared { id: Some(id.clone()), starting: true, ..Shared::default() };
    }
    let result = tauri::async_runtime::spawn_blocking({
        let (app, sh, id) = (app.clone(), sh.clone(), id.clone());
        move || start(&app, &sh, &id, accept, settings, world, ram_mb)
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);
    if let Ok(mut s) = sh.lock() {
        s.starting = false;
        if let Err(e) = &result {
            s.log.push_back(e.clone());
        }
    }
    result
}

fn start(
    app: &AppHandle,
    sh: &Arc<Mutex<Shared>>,
    id: &str,
    accept: bool,
    mut settings: Settings,
    world: Option<String>,
    ram_mb: Option<u64>,
) -> Result<(), String> {
    let mc = app.state::<McState>();
    let p = mc.profile(id)?;
    let instance = mc.paths.instance(id);
    let dir = server_dir(&instance);
    if crate::playit::secret(app).is_none() {
        return Err("Link playit.gg first".into());
    }
    if !eula_accepted(&dir) {
        if !accept {
            return Err("Accept the Minecraft EULA to start a server".into());
        }
        accept_eula(&dir).map_err(|e| e.to_string())?;
    }
    if let Some(w) = world {
        settings.level = use_world(&instance, &w).map_err(|e| e.to_string())?;
    }
    write_settings(&dir, &settings).map_err(|e| e.to_string())?;
    let meta = LoaderMeta::new();
    let loader = match p.loader {
        Loader::Fabric => p.loader_version.clone(),
        Loader::Vanilla => None,
        _ => return Err("Servers work with Fabric and vanilla profiles".into()),
    };
    let loader = match loader {
        Some(v) => v,
        None => meta
            .loader_versions(Loader::Fabric, &p.mc_version)
            .map_err(|e| e.to_string())?
            .into_iter()
            .next()
            .ok_or("No Fabric version for this Minecraft version")?,
    };
    push(sh, format!("Preparing the server for Minecraft {}…", p.mc_version));
    let jar = prepare(&instance, &p.mc_version, &loader, &meta.fabric_base, &Modrinth::new(), settings.cracked).map_err(|e| e.to_string())?;
    let java = JavaFinder::default_windows()
        .find()
        .ok_or("Java not found. Open this version once in the official launcher, then try again.")?;
    // A quarter of the PC's memory, between 2 and 6 GB: the game itself may run beside it.
    let ram = server_ram(ram_mb, total_memory_mb());
    let mut cmd = Command::new(java);
    // The same G1 settings as the game: shorter GC pauses, fewer lag spikes.
    cmd.args(aurum_minecraft::official::DEFAULT_JVM.split_whitespace())
        .args([format!("-Xmx{ram}M"), format!("-Xms{}M", ram / 2), "-jar".into()])
        .arg(&jar)
        .arg("nogui")
        .current_dir(&dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|e| format!("Server could not start: {e}"))?;
    read_lines(sh.clone(), child.stdout.take().ok_or("no output")?);
    read_lines(sh.clone(), child.stderr.take().ok_or("no output")?);
    {
        let mut s = sh.lock().map_err(|e| e.to_string())?;
        s.stdin = child.stdin.take();
        s.pid = Some(child.id());
        s.running = true;
    }
    log::info!("minecraft server started for {id}");
    // The tunnel: playitd runs beside the server; the address comes from playit's API.
    match crate::playit::start_daemon(app) {
        Ok(d) => {
            sh.lock().map_err(|e| e.to_string())?.playit = Some(d);
            let (sh, key) = (sh.clone(), crate::playit::secret(app).unwrap_or_default());
            std::thread::spawn(move || match crate::playit::address(&key) {
                Ok(a) => {
                    if let Ok(mut s) = sh.lock() {
                        s.address = s.running.then_some(a);
                    }
                }
                Err(e) => {
                    if let Ok(mut s) = sh.lock() {
                        s.address_error = Some(e.clone());
                    }
                    push(&sh, e);
                }
            });
        }
        Err(e) => push(sh, e),
    }
    let sh = sh.clone();
    std::thread::spawn(move || {
        let code = child.wait().ok().and_then(|s| s.code());
        if let Ok(mut s) = sh.lock() {
            s.running = false;
            s.stdin = None;
            s.pid = None;
            s.address = None;
            if let Some(mut d) = s.playit.take() {
                let _ = d.kill();
            }
            s.log.push_back(format!("Server stopped{}", code.map(|c| format!(" (code {c})")).unwrap_or_default()));
        }
    });
    Ok(())
}

/// The server's memory: the user's choice, kept between 1 GB and all but 2 GB of the PC; else a
/// quarter of the PC, 2 to 6 GB (the game itself may run beside it).
pub fn server_ram(chosen: Option<u64>, total: u64) -> u64 {
    match chosen {
        Some(mb) => mb.clamp(1024, total.saturating_sub(2048).max(1024)),
        None => (total / 4).clamp(2048, 6144),
    }
}

/// Replaces the server's public address with a new one; a running server switches to it.
#[tauri::command]
pub async fn mc_server_new_address(id: String, app: AppHandle) -> Result<String, String> {
    let key = crate::playit::secret(&app).ok_or("Link playit.gg first")?;
    let sh = app.state::<McServer>().0.clone();
    let address = tauri::async_runtime::spawn_blocking(move || crate::playit::new_address(&key))
        .await
        .map_err(|e| e.to_string())??;
    if let Ok(mut s) = sh.lock() {
        if s.id.as_deref() == Some(id.as_str()) && s.running {
            s.address = Some(address.clone());
            s.address_error = None;
        }
    }
    Ok(address)
}

#[tauri::command]
pub fn mc_server_command(id: String, line: String, app: AppHandle) -> Result<(), String> {
    let line = line.trim();
    if line.is_empty() || line.len() > 256 || line.contains(['\n', '\r']) {
        return Err("Invalid command".into());
    }
    let s = app.state::<McServer>();
    let mut s = s.0.lock().map_err(|e| e.to_string())?;
    if s.id.as_deref() != Some(id.as_str()) || !s.running {
        return Err("The server is not running".into());
    }
    s.log.push_back(format!("> {line}"));
    let w = s.stdin.as_mut().ok_or("The server is not running")?;
    writeln!(w, "{line}").and_then(|_| w.flush()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mc_server_stop(id: String, app: AppHandle) -> Result<(), String> {
    let sh = app.state::<McServer>().0.clone();
    let pid = {
        let mut s = sh.lock().map_err(|e| e.to_string())?;
        if s.id.as_deref() != Some(id.as_str()) || !s.running {
            return Ok(());
        }
        if let Some(w) = s.stdin.as_mut() {
            let _ = writeln!(w, "stop").and_then(|_| w.flush());
        }
        s.pid
    };
    // "stop" saves the world; a server that hangs is ended after a minute.
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(60));
        let still = sh.lock().is_ok_and(|s| s.running && s.pid == pid);
        if let (true, Some(pid)) = (still, pid) {
            log::warn!("minecraft server did not stop, ending it");
            let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).status();
        }
    });
    Ok(())
}

/// When the app quits: ask the server to save and stop (it finishes on its own); end the tunnel.
pub fn stop_on_exit(app: &AppHandle) {
    if let Ok(mut s) = app.state::<McServer>().0.lock() {
        if let (true, Some(w)) = (s.running, s.stdin.as_mut()) {
            let _ = writeln!(w, "stop").and_then(|_| w.flush());
        }
        if let Some(mut d) = s.playit.take() {
            let _ = d.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::server_ram;

    #[test]
    fn ram_choice_is_kept_within_the_pc() {
        assert_eq!(server_ram(None, 16384), 4096);
        assert_eq!(server_ram(None, 4096), 2048);
        assert_eq!(server_ram(Some(8192), 16384), 8192);
        assert_eq!(server_ram(Some(15000), 16384), 14336); // 2 GB stays free
        assert_eq!(server_ram(Some(100), 16384), 1024);
        assert_eq!(server_ram(Some(4096), 2048), 1024); // a tiny PC still gets the minimum
    }
}
