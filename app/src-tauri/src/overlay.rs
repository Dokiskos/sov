//! The in-game Social overlay: Ctrl+Alt+S opens a small always-on-top window at the right edge
//! with chats; the same key, Esc or clicking back into the game closes it.
//! It is an ordinary window, not drawn inside the game (no injection, nothing anti-cheat sees),
//! so it shows over borderless and windowed games; an exclusive-fullscreen game minimizes when it
//! takes focus, as with any window.

use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub const KEY: &str = "Ctrl+Alt+S";
const LABEL: &str = "social-overlay";
const W: f64 = 420.0;
const H: f64 = 660.0;

pub fn register_key(app: &AppHandle) {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
    let Ok(shortcut) = KEY.parse::<Shortcut>() else { return };
    let r = app.global_shortcut().on_shortcut(shortcut, |app, _, e| {
        if e.state == ShortcutState::Pressed {
            // building a webview on the shortcut's (main) thread can deadlock
            let app = app.clone();
            std::thread::spawn(move || toggle(&app));
        }
    });
    if let Err(e) = r {
        log::warn!("overlay: {KEY} not registered: {e}");
    }
}

fn toggle(app: &AppHandle) {
    if app.get_webview_window(LABEL).is_some() {
        return close(app);
    }
    let built = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html#social-overlay".into()))
        .title("SOV Social")
        .inner_size(W, H)
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build();
    let w = match built {
        Ok(w) => w,
        Err(e) => return log::warn!("overlay: no window: {e}"),
    };
    if let Ok(Some(m)) = app.primary_monitor() {
        let area = m.work_area();
        let scale = m.scale_factor();
        let gap = (16.0 * scale) as i32;
        let x = area.position.x + area.size.width as i32 - (W * scale) as i32 - gap;
        let y = area.position.y + ((area.size.height as i32 - (H * scale) as i32) / 2).max(gap);
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    }
    let _ = w.show();
    let _ = w.set_focus();
    // clicking back into the game closes it (not in the first moment, while focus settles)
    let opened = Instant::now();
    let handle = app.clone();
    w.on_window_event(move |e| {
        if let WindowEvent::Focused(false) = e {
            if opened.elapsed() > Duration::from_millis(400) {
                let app = handle.clone();
                std::thread::spawn(move || close(&app));
            }
        }
    });
}

/// Esc in the overlay.
#[tauri::command]
pub fn overlay_close(app: AppHandle) {
    std::thread::spawn(move || close(&app));
}

fn close(app: &AppHandle) {
    let Some(w) = app.get_webview_window(LABEL) else { return };
    // the main window may be gone for a game: closing the last window must not quit SOV
    if app.get_webview_window("main").is_none() {
        crate::commands::HIDDEN.store(true, Ordering::SeqCst);
    }
    let _ = w.destroy();
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_key_parses_and_is_not_a_music_key() {
        use tauri_plugin_global_shortcut::Shortcut;
        assert!(super::KEY.parse::<Shortcut>().is_ok());
        assert!(crate::media::KEYS.iter().all(|(k, _)| *k != super::KEY));
    }
}
