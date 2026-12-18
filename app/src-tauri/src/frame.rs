//! The smoothness engine (roadmap 18) around a launched game: finds the game's
//! window once its process shows up, starts `aurum_frame::Engine` on it with the
//! game's settings, and stops it (freeing every GPU resource) when the game ends.
//! The engine only reads the window through Windows Graphics Capture; it never
//! opens the game process.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use aurum_frame::{Engine, EngineStats, FrameSettings};
use aurum_library::{GameId, LibraryStore};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands::{lock, store_path, SharedState, ALL_GAMES};

/// The engine of the game that is running now, if any.
#[derive(Default)]
pub struct FrameState(Mutex<Option<Running>>);

struct Running {
    game: GameId,
    /// stops the window search of this launch
    cancel: Arc<AtomicBool>,
    engine: Option<Engine>,
}

/// A game's own settings, else the all-games ones, else the defaults (Auto).
pub fn settings_for(store: &LibraryStore, id: &GameId) -> FrameSettings {
    store.frame.get(id).or_else(|| store.frame.get(&GameId(ALL_GAMES.into()))).copied().unwrap_or_default().sanitized()
}

/// A top-level window as `pick_window` sees it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WindowInfo {
    pub handle: isize,
    pub pid: u32,
    pub visible: bool,
    /// has an owner (dialogs, splash screens owned by the main window)
    pub owned: bool,
    pub tool: bool,
    pub width: i32,
    pub height: i32,
}

/// The game's main window: visible, unowned, not a tool window, at least
/// 320×240, belonging to `pid`; the biggest if there are several.
pub fn pick_window(windows: &[WindowInfo], pid: u32) -> Option<isize> {
    windows
        .iter()
        .filter(|w| w.pid == pid && w.visible && !w.owned && !w.tool && w.width >= 320 && w.height >= 240)
        .max_by_key(|w| w.width as i64 * w.height as i64)
        .map(|w| w.handle)
}

#[cfg(windows)]
fn top_windows() -> Vec<WindowInfo> {
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClientRect, GetWindow, GetWindowLongPtrW, GetWindowThreadProcessId, IsWindowVisible, GWL_EXSTYLE, GW_OWNER,
        WS_EX_TOOLWINDOW,
    };
    unsafe extern "system" fn each(hwnd: HWND, l: LPARAM) -> windows::core::BOOL {
        let out = unsafe { &mut *(l.0 as *mut Vec<WindowInfo>) };
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        let mut r = RECT::default();
        let _ = unsafe { GetClientRect(hwnd, &mut r) };
        let ex = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as u32;
        out.push(WindowInfo {
            handle: hwnd.0 as isize,
            pid,
            visible: unsafe { IsWindowVisible(hwnd) }.as_bool(),
            owned: unsafe { GetWindow(hwnd, GW_OWNER) }.is_ok_and(|o| !o.is_invalid()),
            tool: ex & WS_EX_TOOLWINDOW.0 != 0,
            width: r.right - r.left,
            height: r.bottom - r.top,
        });
        true.into()
    }
    let mut v: Vec<WindowInfo> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut v as *mut _ as isize));
    }
    v
}

#[cfg(not(windows))]
fn top_windows() -> Vec<WindowInfo> {
    Vec::new()
}

/// Called when the watcher first sees the game's process (again for Minecraft's
/// javaw, which replaces the launcher). Looks for its window for up to two
/// minutes, then starts the engine if the game's settings need it.
pub fn game_found(app: &AppHandle, game: &GameId, pid: u32) {
    let settings = {
        let state = app.state::<SharedState>();
        let Ok(s) = state.lock() else { return };
        settings_for(&s.store, game)
    };
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let fs = app.state::<FrameState>();
        let Ok(mut cur) = fs.0.lock() else { return };
        if let Some(old) = cur.take() {
            old.cancel.store(true, Ordering::Relaxed);
            drop(old.engine); // joins its thread
        }
        if !settings.engine_needed() {
            return;
        }
        *cur = Some(Running { game: game.clone(), cancel: cancel.clone(), engine: None });
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(120);
        while std::time::Instant::now() < deadline {
            if cancel.load(Ordering::Relaxed) {
                return;
            }
            if let Some(hwnd) = pick_window(&top_windows(), pid) {
                // a moment for the game to finish switching to its real resolution
                std::thread::sleep(std::time::Duration::from_secs(2));
                if cancel.load(Ordering::Relaxed) {
                    return;
                }
                let fs = app.state::<FrameState>();
                let Ok(mut cur) = fs.0.lock() else { return };
                if let Some(r) = cur.as_mut().filter(|r| Arc::ptr_eq(&r.cancel, &cancel)) {
                    log::info!("smoothness engine: starting on the game window");
                    r.engine = Some(Engine::start(hwnd, settings));
                }
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(1000));
        }
        log::info!("smoothness engine: no game window found");
    });
}

/// The game ended: stop and release everything.
pub fn game_ended(app: &AppHandle) {
    let fs = app.state::<FrameState>();
    let old = fs.0.lock().ok().and_then(|mut c| c.take());
    if let Some(r) = old {
        r.cancel.store(true, Ordering::Relaxed);
        if let Some(e) = r.engine {
            e.stop();
        }
    }
}

/// The hotkey: processing on/off for the running game. `None` when nothing runs.
pub fn toggle(app: &AppHandle) -> Option<bool> {
    let fs = app.state::<FrameState>();
    let cur = fs.0.lock().ok()?;
    let on = cur.as_ref()?.engine.as_ref()?.toggle();
    let _ = app.emit("frame-toggled", on);
    Some(on)
}

pub fn register_key(app: &AppHandle, key: &str) -> Result<tauri_plugin_global_shortcut::Shortcut, String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
    let shortcut: Shortcut = key.parse().map_err(|e| format!("{key}: {e}"))?;
    app.global_shortcut()
        .on_shortcut(shortcut, move |app, _, e| {
            if e.state == ShortcutState::Pressed {
                toggle(app);
            }
        })
        .map_err(|e| format!("{key}: {e}"))?;
    Ok(shortcut)
}

#[derive(Serialize)]
pub struct FrameView {
    settings: HashMap<GameId, FrameSettings>,
}

fn view(store: &LibraryStore) -> FrameView {
    FrameView { settings: store.frame.clone() }
}

#[tauri::command]
pub fn frame_get(state: State<SharedState>) -> Result<FrameView, String> {
    Ok(view(&lock(&state)?.store))
}

/// Saves a game's (or "*") settings; a running engine for that game picks them up at once.
#[tauri::command]
pub fn frame_set(id: String, settings: FrameSettings, state: State<SharedState>, frame: State<FrameState>) -> Result<FrameView, String> {
    let settings = settings.sanitized();
    let mut s = lock(&state)?;
    let gid = if id == ALL_GAMES {
        GameId(ALL_GAMES.into())
    } else {
        s.games.iter().find(|g| g.id.0 == id).ok_or("game not found")?.id.clone()
    };
    let mut next = s.store.clone();
    next.frame.insert(gid.clone(), settings);
    next.save(&store_path(&s.data_dir)).map_err(|e| e.to_string())?;
    s.store = next;
    if let Ok(cur) = frame.0.lock() {
        if let Some(r) = cur.as_ref() {
            if let Some(e) = r.engine.as_ref() {
                let effective = settings_for(&s.store, &r.game);
                if gid == r.game || gid.0 == ALL_GAMES {
                    e.set_settings(effective);
                }
            }
        }
    }
    Ok(view(&s.store))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameLive {
    game_id: GameId,
    /// false while the game's window is still being looked for
    started: bool,
    stats: Option<EngineStats>,
}

/// Live numbers for the running game, for the FPS Profiles screen.
#[tauri::command]
pub fn frame_live(frame: State<FrameState>) -> Result<Option<FrameLive>, String> {
    let cur = frame.0.lock().map_err(|e| e.to_string())?;
    Ok(cur.as_ref().map(|r| FrameLive {
        game_id: r.game.clone(),
        started: r.engine.is_some(),
        stats: r.engine.as_ref().map(Engine::stats),
    }))
}

#[tauri::command]
pub fn frame_toggle(app: AppHandle) -> Option<bool> {
    toggle(&app)
}

#[cfg(test)]
mod tests {
    use super::*;
    use aurum_frame::{FrameMode, Upscaler};

    fn w(handle: isize, pid: u32, width: i32, height: i32) -> WindowInfo {
        WindowInfo { handle, pid, visible: true, owned: false, tool: false, width, height }
    }

    #[test]
    fn the_biggest_plain_window_of_the_process_is_the_game() {
        let list = [
            w(1, 10, 1920, 1080),
            w(2, 99, 2560, 1440),                       // another process
            WindowInfo { owned: true, ..w(3, 10, 2560, 1440) }, // a dialog of the game
            WindowInfo { tool: true, ..w(4, 10, 2560, 1440) },
            WindowInfo { visible: false, ..w(5, 10, 2560, 1440) },
            w(6, 10, 200, 100), // splash too small
            w(7, 10, 1280, 720),
        ];
        assert_eq!(pick_window(&list, 10), Some(1));
        assert_eq!(pick_window(&list, 42), None);
    }

    #[test]
    fn a_games_own_settings_win_over_all_games_and_defaults_are_auto() {
        let mut s = LibraryStore::default();
        let id = GameId("steam:1".into());
        assert_eq!(settings_for(&s, &id).mode, FrameMode::Auto);
        s.frame.insert(GameId(ALL_GAMES.into()), FrameSettings { upscaler: Upscaler::Fsr, ..Default::default() });
        assert_eq!(settings_for(&s, &id).upscaler, Upscaler::Fsr);
        s.frame.insert(id.clone(), FrameSettings { mode: FrameMode::AlwaysOff, ..Default::default() });
        let own = settings_for(&s, &id);
        assert_eq!((own.mode, own.upscaler), (FrameMode::AlwaysOff, Upscaler::Off));
    }
}
