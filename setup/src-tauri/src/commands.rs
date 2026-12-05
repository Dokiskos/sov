use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tauri_plugin_dialog::DialogExt;

use crate::installer::{self, HkcuRegistry, Paths, Registry, Step};

static PAYLOAD: &[u8] = include_bytes!(env!("DOKI_PAYLOAD_PATH"));
const TEST_ROOT_VAR: &str = "DOKI_SETUP_TEST_ROOT";

/// Real per-user locations, or everything under `test_root` (with the test registry key).
fn resolve_paths(test_root: Option<&Path>) -> Result<(Paths, HkcuRegistry), String> {
    if let Some(root) = test_root {
        let paths = Paths {
            install_dir: root.join("Local").join("Doki Launcher"),
            start_menu_dir: root.join("Programs"),
            desktop_dir: root.join("Desktop"),
            user_data_dir: root.join("Roaming").join("Doki Launcher"),
        };
        return Ok((paths, HkcuRegistry { key: "DokiLauncherTest".into() }));
    }
    let env = |n: &str| std::env::var_os(n).map(PathBuf::from).ok_or(format!("{n} is not set"));
    let roaming = env("APPDATA")?;
    let paths = Paths {
        install_dir: env("LOCALAPPDATA")?.join("Doki Launcher"),
        start_menu_dir: roaming.join(r"Microsoft\Windows\Start Menu\Programs"),
        desktop_dir: dirs::desktop_dir().ok_or("Desktop folder not found")?,
        user_data_dir: roaming.join("Doki Launcher"),
    };
    Ok((paths, HkcuRegistry { key: "DokiLauncher".into() }))
}

fn env_paths() -> Result<(Paths, HkcuRegistry), String> {
    resolve_paths(std::env::var_os(TEST_ROOT_VAR).map(PathBuf::from).as_deref())
}

fn is_uninstall() -> bool {
    std::env::args().any(|a| a == "--uninstall")
}

#[derive(Serialize)]
pub struct SetupInfo {
    version: String,
    size_mb: f64,
    default_dir: String,
    mode: &'static str,
    installed_dir: Option<String>,
}

#[tauri::command]
pub fn setup_info() -> Result<SetupInfo, String> {
    let (paths, reg) = env_paths()?;
    Ok(SetupInfo {
        version: env!("DOKI_APP_VERSION").into(),
        size_mb: PAYLOAD.len() as f64 / (1024.0 * 1024.0),
        default_dir: paths.install_dir.to_string_lossy().into_owned(),
        mode: if is_uninstall() { "uninstall" } else { "install" },
        installed_dir: reg.read_install_dir().map(|p| p.to_string_lossy().into_owned()),
    })
}

#[tauri::command]
pub async fn pick_dir(app: AppHandle) -> Result<Option<String>, String> {
    // Shows the final folder, so "Konum" is exactly where the files go.
    let picked = app.dialog().file().blocking_pick_folder().and_then(|p| p.into_path().ok());
    Ok(picked.map(|p| installer::install_dir_for(&p).to_string_lossy().into_owned()))
}

#[derive(Deserialize)]
pub struct InstallArgs {
    dir: String,
    desktop: bool,
}

#[derive(Serialize, Clone)]
struct Progress {
    step: &'static str,
    percent: u8,
}

/// Returns at once; progress arrives as `setup-progress`, failure as `setup-error` (message text).
#[tauri::command]
pub fn run_install(app: AppHandle, args: InstallArgs) -> Result<(), String> {
    let (mut paths, reg) = env_paths()?;
    paths.install_dir = installer::install_dir_for(Path::new(&args.dir));
    let self_exe = std::env::current_exe().map_err(|e| e.to_string())?;
    std::thread::spawn(move || {
        let r = installer::install(PAYLOAD, &self_exe, env!("DOKI_APP_VERSION"), &paths, args.desktop, &reg, &mut |step, percent| {
            let step = match step {
                Step::Copying => "copying",
                Step::Shortcuts => "shortcuts",
                Step::Registering => "registering",
                Step::Done => "done",
            };
            let _ = app.emit("setup-progress", Progress { step, percent });
        });
        if let Err(e) = r {
            let _ = app.emit("setup-error", e.to_string());
        }
    });
    Ok(())
}

#[tauri::command]
pub fn launch_installed(app: AppHandle) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let (_, reg) = env_paths()?;
    let dir = reg.read_install_dir().ok_or("Installation not found")?;
    std::process::Command::new(dir.join("Doki Launcher.exe"))
        .current_dir(&dir)
        .creation_flags(0x0000_0008 | 0x0000_0200) // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        .spawn()
        .map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}

#[derive(Deserialize)]
pub struct UninstallArgs {
    delete_user_data: bool,
}

#[tauri::command]
pub fn run_uninstall(args: UninstallArgs) -> Result<Option<String>, String> {
    let (paths, reg) = env_paths()?;
    let done = installer::uninstall(&paths, args.delete_user_data, &reg).map_err(|e| e.to_string())?;
    installer::schedule_self_delete(&done.dir).map_err(|e| e.to_string())?;
    Ok(done.user_data_error.map(|e| format!("Could not delete settings: {e}")))
}

#[tauri::command]
pub fn close(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_root_overrides_all_paths() {
        let root = Path::new(r"C:\x\Çağrı");
        let (p, reg) = resolve_paths(Some(root)).unwrap();
        for d in [&p.install_dir, &p.start_menu_dir, &p.desktop_dir, &p.user_data_dir] {
            assert!(d.starts_with(root), "{d:?}");
        }
        assert_eq!(reg.key, "DokiLauncherTest");
    }
}
