//! The in-game Social overlay: its hotkey (Ctrl+Alt+S by default) opens a small always-on-top window at the right edge
//! with chats; the same key, Esc or clicking back into the game closes it.
//! It is an ordinary window, not drawn inside the game (no injection, nothing anti-cheat sees),
//! so it shows over borderless and windowed games; an exclusive-fullscreen game minimizes when it
//! takes focus, as with any window.

use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const LABEL: &str = "social-overlay";
const W: f64 = 540.0;
const H: f64 = 720.0;
const MARGIN: f64 = 16.0;

/// Right aligned, vertically centred, at most the work area minus margins: (x, y, w, h) in physical pixels.
fn layout(area: (i32, i32, u32, u32), scale: f64) -> (i32, i32, u32, u32) {
    let gap = (MARGIN * scale) as i32;
    let w = ((W * scale) as i32).min(area.2 as i32 - 2 * gap).max(1);
    let h = ((H * scale) as i32).min(area.3 as i32 - 2 * gap).max(1);
    let x = area.0 + area.2 as i32 - w - gap;
    let y = area.1 + (area.3 as i32 - h) / 2;
    (x, y, w as u32, h as u32)
}

/// `tab` is "social", "music" or "resume". Returns the shortcut now owned.
pub fn register_key(app: &AppHandle, key: &str, tab: &'static str) -> Result<tauri_plugin_global_shortcut::Shortcut, String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
    let shortcut: Shortcut = key.parse().map_err(|e| format!("{key}: {e}"))?;
    app.global_shortcut()
        .on_shortcut(shortcut, move |app, _, e| {
            if e.state == ShortcutState::Pressed {
                // building a webview on the shortcut's (main) thread can deadlock
                let app = app.clone();
                std::thread::spawn(move || open(&app, tab));
            }
        })
        .map_err(|e| format!("{key}: {e}"))?;
    Ok(shortcut)
}

fn open(app: &AppHandle, tab: &str) {
    if app.get_webview_window(LABEL).is_some() {
        // the resume key closes it; social/music switch tab (the page handles the already-shown one)
        if tab == "resume" {
            return close(app);
        }
        let _ = app.emit_to(LABEL, "overlay-tab", tab);
        return;
    }
    let built = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App(format!("index.html#social-overlay/{tab}").into()))
        .title("SOV")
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
        let a = m.work_area();
        let (x, y, pw, ph) = layout((a.position.x, a.position.y, a.size.width, a.size.height), m.scale_factor());
        let _ = w.set_size(tauri::PhysicalSize::new(pw, ph));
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

// Remote pages have a separate webview, no capability grants and no access to the launcher origin.
fn web_page(u: &tauri::Url) -> bool {
    u.scheme() == "https" && u.username().is_empty() && u.password().is_none()
        && u.host_str().is_some_and(|h| {
            let h = h.trim_end_matches('.');
            h.contains('.') && h != "localhost" && !h.ends_with(".localhost") && h.parse::<std::net::IpAddr>().is_err()
        })
}

#[tauri::command]
pub async fn mini_browser(window: tauri::WebviewWindow, url: String) -> Result<(), String> {
    if window.label() != LABEL || url.len() > 2048 { return Err("Invalid address".into()); }
    let target = tauri::Url::parse(&url).map_err(|_| "Invalid address")?;
    if !web_page(&target) { return Err("Invalid address".into()); }
    let label = "sov-mini-browser";
    if let Some(existing) = window.get_webview_window(label) {
        existing.navigate(target).map_err(|e| e.to_string())?;
        let _ = existing.unminimize();
        return existing.set_focus().map_err(|e| e.to_string());
    }
    WebviewWindowBuilder::new(window.app_handle(), label, WebviewUrl::External(target))
        .title("SOV · Web").inner_size(540., 700.).always_on_top(true)
        .incognito(true).disable_drag_drop_handler()
        .on_navigation(web_page)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .build().map(|_| ()).map_err(|e| e.to_string())
}

#[test]
fn browser_keeps_remote_pages_out_of_launcher() {
    for url in ["https://tauri.localhost/", "https://asset.localhost./", "http://example.org", "file:///C:/", "https://me@example.org"] {
        assert!(!web_page(&tauri::Url::parse(url).unwrap()));
    }
    assert!(web_page(&tauri::Url::parse("https://minecraft.wiki/").unwrap()));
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
    use super::*;

    #[test]
    fn right_aligned_and_clamped_to_the_work_area() {
        // roomy 1080p area at 100%: full size, 16 px from the right, centred
        assert_eq!(layout((0, 0, 1920, 1040), 1.0), (1920 - 540 - 16, 160, 540, 720));
        // small area: shrinks to fit inside the margins
        let (x, y, w, h) = layout((100, 50, 500, 600), 1.0);
        assert_eq!((x, y, w, h), (100 + 500 - 468 - 16, 50 + 16, 468, 568));
        // scaled: logical size grows with the factor
        assert_eq!(layout((0, 0, 3840, 2100), 2.0), (3840 - 1080 - 32, 330, 1080, 1440));
    }
}
