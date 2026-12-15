//! "Now playing": what a media player on this PC (Spotify first) is playing, through Windows' own
//! media session API. No account or key: it reads what the player already shows Windows.

use std::sync::Mutex;

use base64::Engine;
use serde::Serialize;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Storage::Streams::{DataReader, InputStreamOptions};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct NowPlaying {
    pub title: String,
    pub artist: String,
    /// the player's app id (e.g. "Spotify.exe")
    pub app: String,
    pub playing: bool,
    /// a data: URL, or none
    pub cover: Option<String>,
}

/// The session to show: Spotify's if there is one, else the one Windows calls current, else the first.
fn pick(apps: &[String], current: Option<&str>) -> Option<usize> {
    apps.iter()
        .position(|a| a.to_lowercase().contains("spotify"))
        .or_else(|| current.and_then(|c| apps.iter().position(|a| a == c)))
        .or((!apps.is_empty()).then_some(0))
}

/// Windows' calls need COM on the calling thread; Tauri's worker threads may not have it.
fn com() {
    // SAFETY: plain initialization; an already initialized thread just gets S_FALSE (or a mode error we ignore).
    let _ = unsafe { windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED) };
}

fn session() -> windows::core::Result<Option<Session>> {
    com();
    let m = Manager::RequestAsync()?.join()?;
    let sessions: Vec<Session> = m.GetSessions()?.into_iter().collect();
    let apps: Vec<String> = sessions.iter().map(|s| s.SourceAppUserModelId().map(|h| h.to_string()).unwrap_or_default()).collect();
    let current = m.GetCurrentSession().ok().and_then(|s| s.SourceAppUserModelId().ok()).map(|h| h.to_string());
    Ok(pick(&apps, current.as_deref()).map(|i| sessions[i].clone()))
}

/// The cover is read once per song: (title + artist, data URL).
static COVER: Mutex<Option<(String, Option<String>)>> = Mutex::new(None);

fn cover(props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties) -> Option<String> {
    let stream = props.Thumbnail().ok()?.OpenReadAsync().ok()?.join().ok()?;
    let size = u32::try_from(stream.Size().ok()?).ok()?.min(4 << 20);
    let reader = DataReader::CreateDataReader(&stream).ok()?;
    reader.SetInputStreamOptions(InputStreamOptions::ReadAhead).ok()?;
    let n = reader.LoadAsync(size).ok()?.join().ok()?;
    let mut bytes = vec![0u8; n as usize];
    reader.ReadBytes(&mut bytes).ok()?;
    let mime = if bytes.starts_with(&[0x89, b'P']) { "image/png" } else { "image/jpeg" };
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

fn now() -> windows::core::Result<Option<NowPlaying>> {
    let Some(s) = session()? else { return Ok(None) };
    let props = s.TryGetMediaPropertiesAsync()?.join()?;
    let (title, artist) = (props.Title()?.to_string(), props.Artist()?.to_string());
    if title.is_empty() {
        return Ok(None);
    }
    let playing = s.GetPlaybackInfo()?.PlaybackStatus()? == Status::Playing;
    let key = format!("{title}\n{artist}");
    let mut c = COVER.lock().unwrap_or_else(|e| e.into_inner());
    if c.as_ref().is_none_or(|(k, _)| *k != key) {
        *c = Some((key, cover(&props)));
    }
    let cover = c.as_ref().and_then(|(_, u)| u.clone());
    Ok(Some(NowPlaying { title, artist, app: s.SourceAppUserModelId()?.to_string(), playing, cover }))
}

/// What is playing, or nothing (no player, nothing loaded, or the API failed).
#[tauri::command]
pub async fn media_now() -> Option<NowPlaying> {
    tauri::async_runtime::spawn_blocking(|| now().ok().flatten()).await.ok().flatten()
}

/// "toggle", "next" or "previous" on the shown player.
#[tauri::command]
pub async fn media_control(action: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let s = session().map_err(|e| e.to_string())?.ok_or("Nothing is playing")?;
        let op = match action.as_str() {
            "toggle" => s.TryTogglePlayPauseAsync(),
            "next" => s.TrySkipNextAsync(),
            "previous" => s.TrySkipPreviousAsync(),
            _ => return Err("Unknown action".into()),
        };
        op.and_then(|o| o.join()).map(|_| ()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// In-game music keys: they act on the player, then the panel shows what plays for a few seconds.
/// The panel never takes focus or clicks: a fullscreen game would lose focus (and minimize).
/// `action` is "show", "toggle", "next" or "previous"; returns the shortcut now owned.
pub fn register_key(app: &tauri::AppHandle, key: &str, action: &'static str) -> Result<tauri_plugin_global_shortcut::Shortcut, String> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
    let shortcut: Shortcut = key.parse().map_err(|e| format!("{key}: {e}"))?;
    app.global_shortcut()
        .on_shortcut(shortcut, move |app, _, e| {
            if e.state != ShortcutState::Pressed {
                return;
            }
            let app = app.clone();
            std::thread::spawn(move || {
                if action != "show" {
                    let _ = session().ok().flatten().map(|s| match action {
                        "toggle" => s.TryTogglePlayPauseAsync().and_then(|o| o.join()),
                        "next" => s.TrySkipNextAsync().and_then(|o| o.join()),
                        _ => s.TrySkipPreviousAsync().and_then(|o| o.join()),
                    });
                    std::thread::sleep(std::time::Duration::from_millis(350)); // the player updates its title
                }
                show_panel(&app);
            });
        })
        .map_err(|e| format!("{key}: {e}"))?;
    Ok(shortcut)
}

/// The now-playing panel at the top right for 4 s; pressing again keeps it up.
fn show_panel(app: &tauri::AppHandle) {
    use std::sync::atomic::{AtomicU64, Ordering};
    use tauri::Manager;
    static SHOWN: AtomicU64 = AtomicU64::new(0);
    const LABEL: &str = "music-panel";
    const W: f64 = 340.0;
    const H: f64 = 84.0;
    let n = SHOWN.fetch_add(1, Ordering::SeqCst) + 1;
    if app.get_webview_window(LABEL).is_none() {
        let built = tauri::WebviewWindowBuilder::new(app, LABEL, tauri::WebviewUrl::App("index.html#music-panel".into()))
            .title("Now playing")
            .inner_size(W, H)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .visible(false)
            .build();
        let w = match built {
            Ok(w) => w,
            Err(e) => return log::warn!("music: no panel: {e}"),
        };
        if let Ok(Some(m)) = app.primary_monitor() {
            let area = m.work_area();
            let scale = m.scale_factor();
            let gap = (16.0 * scale) as i32;
            let x = area.position.x + area.size.width as i32 - (W * scale) as i32 - gap;
            let _ = w.set_position(tauri::PhysicalPosition::new(x, area.position.y + gap));
        }
        let _ = w.set_ignore_cursor_events(true);
        let _ = w.show();
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(4));
        if SHOWN.load(Ordering::SeqCst) == n {
            if let Some(w) = app.get_webview_window(LABEL) {
                let _ = w.destroy();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spotify_first_then_the_current_one() {
        let apps = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(pick(&apps(&["chrome", "Spotify.exe"]), Some("chrome")), Some(1));
        assert_eq!(pick(&apps(&["chrome", "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"]), None), Some(1));
        assert_eq!(pick(&apps(&["chrome", "vlc"]), Some("vlc")), Some(1));
        assert_eq!(pick(&apps(&["chrome", "vlc"]), None), Some(0));
        assert_eq!(pick(&[], None), None);
        use tauri_plugin_global_shortcut::Shortcut;
        let k = aurum_library::HotKeys::default();
        assert!([&k.social, &k.show, &k.toggle, &k.previous, &k.next].iter().all(|k| k.parse::<Shortcut>().is_ok()));
    }

    /// Needs a player running: `cargo test -p aurum-app live_media -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn live_media() {
        let n = now().unwrap();
        println!("{:?}", n.as_ref().map(|n| (&n.title, &n.artist, &n.app, n.playing, n.cover.as_ref().map(String::len))));
        assert!(n.is_some(), "nothing playing");
    }
}
