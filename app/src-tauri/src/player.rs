//! Spotify playing inside SOV (no Spotify app): Spotify's Web Playback SDK in a hidden window.
//!
//! The SDK is remote code, so it never runs in a page that can reach SOV:
//! * `spotify-host.html` (SOV's own page, hidden window `spotify-player`) only holds an `<iframe>`.
//! * The iframe is `http://127.0.0.1:PORT/player.html`, served below. A different origin, so it has no Tauri IPC and
//!   cannot touch the host; it talks to the host by `postMessage` with exact origins, checked both ways.
//! * The access token goes Rust -> host (a command only the host window may call) -> iframe, by `postMessage`.
//!   It is never served over HTTP, stored or logged, and the refresh token never leaves Rust.
//! Playing then uses the Web API against the SDK's device id, which the SDK reports once it is ready.
//! The hidden player is shared across pages and game launches. The static server starts on first play.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::Ordering;
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// The hidden window's label, the only one that may ask for a token or report the player's state.
pub const HOST: &str = "spotify-player";
/// The SDK device's name in Spotify's Connect list (player.js uses the same); SOV hides it from the picker.
pub const DEVICE_NAME: &str = "SOV Player";
/// Fixed because `frame-src` in tauri.conf.json (and the host page) name it.
pub const PORT: u16 = 43822;
/// Pages that may frame the player: SOV's own origin (Windows serves it over http, https when configured).
#[cfg(not(debug_assertions))]
const PARENTS: &[&str] = &["http://tauri.localhost", "https://tauri.localhost"];
#[cfg(debug_assertions)]
const PARENTS: &[&str] = &["http://tauri.localhost", "https://tauri.localhost", "http://localhost:1420"];

const READY_WAIT: Duration = Duration::from_secs(30);

const PAGE: &str = include_str!("../player/player.html");
const SCRIPT: &str = include_str!("../player/player.js");

pub const NOT_LINKED: &str = "Connect Spotify first";
pub const RECONNECT: &str = "Reconnect Spotify to play inside SOV";
const PORT_BUSY: &str = "SOV's Spotify player needs port 43822, but another program is using it";
const CLOSED: &str = "Spotify's player was closed. Try again";
const READY_TIMEOUT: &str = "Spotify's player did not start in time. Check your connection and try again";
const FAIL_LOAD: &str = "Could not reach Spotify's player. Check your connection and try again";
const FAIL_INIT: &str = "Spotify's player could not start inside SOV on this PC";
const FAIL_AUTH: &str = "Reconnect Spotify to continue";
const FAIL_ACCOUNT: &str = "Spotify Premium is needed to play from SOV";
const FAIL_AUTOPLAY: &str = "Spotify playback was blocked. Try another device";
const FAIL_TIMEOUT: &str = "Spotify's player timed out. Try again";

#[derive(Clone, Debug, PartialEq)]
enum Phase {
    Idle,
    Starting,
    Ready(String),
    Failed(String),
}

struct Shared {
    /// Bumped for every window (and on teardown): events and waiters of an older one are dropped.
    session: u64,
    phase: Phase,
}

// Serialize window operations without holding SHARED across the WebView2 event loop.
static WINDOWS: Mutex<()> = Mutex::new(());
static SHARED: Mutex<Shared> = Mutex::new(Shared { session: 0, phase: Phase::Idle });
static CHANGED: Condvar = Condvar::new();
static SERVER: Mutex<bool> = Mutex::new(false);

fn lock() -> Result<std::sync::MutexGuard<'static, Shared>, String> {
    SHARED.lock().map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------------------------------------------
// The frame server: two static files on 127.0.0.1, nothing else.

fn csp() -> String {
    format!(
        "default-src 'none'; script-src 'self' https://sdk.scdn.co; connect-src https://*.spotify.com wss://*.spotify.com https://*.scdn.co wss://*.scdn.co; \
         media-src blob: https://*.scdn.co https://*.spotifycdn.com; worker-src blob:; frame-src https://sdk.scdn.co; base-uri 'none'; form-action 'none'; frame-ancestors {}",
        PARENTS.join(" ")
    )
}

/// (status, content type, body) for the request head. Only GET of the two files, and only for our own Host
/// (a name that resolves to 127.0.0.1 from another site is refused).
fn route(head: &str) -> (u16, &'static str, String) {
    let mut lines = head.lines();
    let mut start = lines.next().unwrap_or("").split_whitespace();
    let (method, target, version) = (start.next(), start.next(), start.next());
    let (mut host, mut origin) = (None, None);
    for line in lines {
        let Some((k, v)) = line.split_once(':') else { continue };
        let slot = match k.trim().to_ascii_lowercase().as_str() {
            "host" => &mut host,
            "origin" => &mut origin,
            _ => continue,
        };
        if slot.replace(v.trim()).is_some() {
            return (400, "text/plain", "Bad request".into());
        }
    }
    let own = format!("127.0.0.1:{PORT}");
    if method != Some("GET") || !version.is_some_and(|v| v.starts_with("HTTP/1.")) {
        return (405, "text/plain", "Method not allowed".into());
    }
    if host != Some(own.as_str()) || origin.is_some_and(|o| o != format!("http://{own}")) {
        return (403, "text/plain", "Forbidden".into());
    }
    let parents = serde_json::to_string(PARENTS).unwrap_or_else(|_| "[]".into());
    match target {
        Some("/player.html") => (200, "text/html; charset=utf-8", PAGE.into()),
        Some("/player.js") => (200, "text/javascript; charset=utf-8", SCRIPT.replace("__PARENTS__", &parents)),
        _ => (404, "text/plain", "Not found".into()),
    }
}

fn handle(mut s: TcpStream) {
    let _ = s.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = s.set_write_timeout(Some(Duration::from_secs(3)));
    let mut head = String::new();
    let mut reader = BufReader::new((&s).take(16384));
    let start = Instant::now();
    for _ in 0..40 {
        if start.elapsed() > Duration::from_secs(3) { return; }
        let mut line = String::new();
        if !matches!(reader.read_line(&mut line), Ok(n) if n > 0 && n < 4096) {
            return;
        }
        if line.trim().is_empty() {
            break;
        }
        head.push_str(&line);
    }
    let (status, kind, body) = route(&head);
    let name = match status {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        _ => "Method Not Allowed",
    };
    let _ = write!(
        s,
        "HTTP/1.1 {status} {name}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: {}\r\nConnection: close\r\n\r\n{body}",
        body.len(),
        csp()
    );
}

/// Starts the server on first use (a port that is taken is a clear error, tried again next time).
fn serve() -> Result<(), String> {
    let mut up = SERVER.lock().map_err(|e| e.to_string())?;
    if *up {
        return Ok(());
    }
    let listener = TcpListener::bind(("127.0.0.1", PORT)).map_err(|_| PORT_BUSY.to_string())?;
    std::thread::Builder::new()
        .name("spotify-frame".into())
        .spawn(move || {
            for s in listener.incoming().flatten() {
                handle(s);
            }
        })
        .map_err(|e| e.to_string())?;
    *up = true;
    Ok(())
}

// ---------------------------------------------------------------------------------------------------------------
// State, driven by the host page's reports.

#[derive(Debug, PartialEq)]
enum Event {
    Ready(String),
    NotReady,
    Failed(&'static str),
    /// A song the SDK could not play: logged, the player itself is fine.
    Playback,
}

/// The page is untrusted input: only these words, never its text.
fn parse_event(kind: &str, device: Option<String>) -> Result<Event, String> {
    Ok(match kind {
        "ready" => match device {
            Some(d) if (1..=64).contains(&d.len()) && d.chars().all(|c| c.is_ascii_alphanumeric()) => Event::Ready(d),
            _ => return Err("Invalid player event".into()),
        },
        "not_ready" => Event::NotReady,
        "playback_error" => Event::Playback,
        "load" => Event::Failed(FAIL_LOAD),
        "initialization" => Event::Failed(FAIL_INIT),
        "authentication" => Event::Failed(FAIL_AUTH),
        "account" => Event::Failed(FAIL_ACCOUNT),
        "autoplay" => Event::Failed(FAIL_AUTOPLAY),
        "timeout" => Event::Failed(FAIL_TIMEOUT),
        _ => return Err("Invalid player event".into()),
    })
}

/// Applies an event of `session`; false when it is stale or changes nothing.
fn apply(s: &mut Shared, session: u64, ev: Event) -> bool {
    if s.session != session || matches!(s.phase, Phase::Idle | Phase::Failed(_)) {
        return false;
    }
    s.phase = match ev {
        Event::Ready(device) => Phase::Ready(device),
        Event::NotReady => Phase::Failed(CLOSED.into()),
        Event::Failed(m) => Phase::Failed(m.into()),
        Event::Playback => return false,
    };
    true
}

fn host(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(HOST)
}

/// SOV's own page, whichever way it is served (installed, or the dev server).
fn host_page(u: &tauri::Url) -> bool {
    let origin = u.origin().ascii_serialization();
    PARENTS.contains(&origin.as_str()) && u.path() == "/spotify-host.html"
}

fn build_host(app: &AppHandle, session: u64) -> Result<(), String> {
    WebviewWindowBuilder::new(app, HOST, WebviewUrl::App(format!("spotify-host.html#{session}").into()))
        .title("SOV · Spotify")
        .inner_size(380., 210.)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .focusable(false)
        .skip_taskbar(true)
        .visible(false)
        .focused(false)
        .disable_drag_drop_handler()
        .on_navigation(host_page)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .build()
        .map_err(|e| format!("Could not start Spotify's player: {e}"))?;
    Ok(())
}

/// Closing the last window would end SOV; with the main window gone for a game it must not.
fn keep_app_alive(app: &AppHandle) {
    if app.get_webview_window("main").is_none() {
        crate::commands::HIDDEN.store(true, Ordering::SeqCst);
    }
}

fn destroy_window(app: &AppHandle, keep: bool) {
    if let Some(w) = host(app) {
        if keep {
            keep_app_alive(app);
        }
        let _ = w.destroy();
        // The label is free again only once the window is gone.
        for _ in 0..40 {
            if host(app).is_none() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

/// Ends the player: window gone, state idle, every waiter told. Call off the main thread.
pub fn shutdown(app: &AppHandle) {
    teardown(app, true);
}

/// SOV's own window was closed (not for a game): the player goes with it, so closing still quits.
pub fn close_with_main(app: &AppHandle) {
    teardown(app, false);
}

fn teardown(app: &AppHandle, keep: bool) {
    let Ok(_window) = WINDOWS.lock() else { return };
    if let Ok(mut s) = SHARED.lock() {
        s.session += 1;
        s.phase = Phase::Idle;
    }
    CHANGED.notify_all();
    destroy_window(app, keep);
}

fn begin(app: &AppHandle, generation: u64) -> Result<u64, String> {
    let _window = WINDOWS.lock().map_err(|e| e.to_string())?;
    if app.get_webview_window("main").is_none() && !crate::commands::HIDDEN.load(Ordering::SeqCst) {
        return Err(CLOSED.into());
    }
    if generation != crate::spotify::generation() {
        return Err(NOT_LINKED.into());
    }
    let session = {
        let mut s = lock()?;
        if matches!(s.phase, Phase::Starting | Phase::Ready(_)) && host(app).is_some() {
            return Ok(s.session);
        }
        s.session += 1;
        s.phase = Phase::Starting;
        s.session
    };
    CHANGED.notify_all();
    destroy_window(app, true);
    build_host(app, session)?;
    Ok(session)
}

/// Blocking worker only. A failed session can never report ready again.
pub fn ensure(app: &AppHandle) -> Result<String, String> {
    let generation = crate::spotify::generation();
    if !crate::spotify::can_stream(app) {
        return Err(RECONNECT.into());
    }
    serve()?;
    let session = begin(app, generation)?;
    let result = wait_ready(session, generation);
    if result.is_err() {
        // Never leave a timed-out SDK consuming memory or connecting after a newer click.
        let _window = WINDOWS.lock().map_err(|e| e.to_string())?;
        if lock()?.session == session {
            destroy_window(app, true);
        }
    }
    result
}

fn wait_ready(session: u64, generation: u64) -> Result<String, String> {
    let deadline = Instant::now() + READY_WAIT;
    let mut s = lock()?;
    loop {
        if generation != crate::spotify::generation() || s.session != session {
            return Err(CLOSED.into());
        }
        match &s.phase {
            Phase::Idle => return Err(CLOSED.into()),
            Phase::Failed(m) => return Err(m.clone()),
            Phase::Ready(device) => return Ok(device.clone()),
            Phase::Starting => {}
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            s.phase = Phase::Failed(READY_TIMEOUT.into());
            CHANGED.notify_all();
            return Err(READY_TIMEOUT.into());
        }
        s = CHANGED.wait_timeout(s, left).map_err(|e| e.to_string())?.0;
    }
}

#[tauri::command]
pub async fn spotify_player_token(window: WebviewWindow, app: AppHandle, session: u64) -> Result<String, String> {
    let current = |s: &Shared| s.session == session && matches!(s.phase, Phase::Starting | Phase::Ready(_));
    if window.label() != HOST || !lock().is_ok_and(|s| current(&s)) {
        return Err(NOT_LINKED.into());
    }
    let token = crate::spotify::player_token(app).await?;
    if lock().is_ok_and(|s| current(&s)) { Ok(token) } else { Err(NOT_LINKED.into()) }
}

#[tauri::command]
pub async fn spotify_player_event(window: WebviewWindow, session: u64, kind: String, device: Option<String>) -> Result<(), String> {
    if window.label() != HOST {
        return Err("Not allowed".into());
    }
    let ev = parse_event(&kind, device)?;
    if ev == Event::Playback {
        log::warn!("spotify player: a song could not be played");
    }
    if apply(&mut *lock()?, session, ev) {
        CHANGED.notify_all();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEAD: &str = "GET /player.html HTTP/1.1\r\nHost: 127.0.0.1:43822\r\n";

    #[test]
    fn the_frame_server_serves_two_files_to_our_own_host_only() {
        assert_eq!(route(HEAD).0, 200);
        let js = route("GET /player.js HTTP/1.1\r\nHost: 127.0.0.1:43822\r\nOrigin: http://127.0.0.1:43822\r\n");
        assert_eq!(js.0, 200);
        assert!(js.2.contains("\"http://tauri.localhost\"") && !js.2.contains("__PARENTS__"));
        for head in [
            "GET /player.html HTTP/1.1\r\nHost: evil.example:43822\r\n",
            "GET /player.html HTTP/1.1\r\nHost: localhost:43822\r\n",
            "GET /player.html HTTP/1.1\r\n",
            "GET /player.js HTTP/1.1\r\nHost: 127.0.0.1:43822\r\nOrigin: https://evil.example\r\n",
        ] {
            assert_eq!(route(head).0, 403, "{head}");
        }
        assert_eq!(route("POST /player.html HTTP/1.1\r\nHost: 127.0.0.1:43822\r\n").0, 405);
        assert_eq!(route("GET /player.html HTTP/1.1\r\nHost: 127.0.0.1:43822\r\nHost: evil\r\n").0, 400);
        for path in ["/", "/token", "/player.html/../x", "/player.js?x=1", "/spotify.json"] {
            assert_eq!(route(&format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:43822\r\n")).0, 404, "{path}");
        }
    }

    #[test]
    fn nothing_secret_is_served_and_the_page_loads_no_other_script() {
        let all = format!("{PAGE}{SCRIPT}");
        assert!(!all.contains("access_token") && !all.contains("refresh") && !all.contains("invoke") && !all.contains("__TAURI"));
        assert!(!PAGE.contains("sdk.scdn.co") && SCRIPT.contains("https://sdk.scdn.co/spotify-player.js"));
        let csp = csp();
        assert!(csp.starts_with("default-src 'none'") && csp.contains("script-src 'self' https://sdk.scdn.co;"));
        assert!(csp.contains("frame-ancestors http://tauri.localhost https://tauri.localhost"));
        // postMessage goes to the one checked parent origin, never "*"
        assert!(!SCRIPT.contains("\"*\"") && SCRIPT.contains("postMessage({ sov: TAG, ...m }, origin)"));
        assert!(SCRIPT.contains("e.source !== window.parent || e.origin !== origin"));
        assert!(SCRIPT.contains(&format!("name: \"{DEVICE_NAME}\"")));
    }

    #[test]
    fn the_host_has_no_default_window_permissions_or_remote_scripts() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let csp = conf["app"]["security"]["csp"].as_str().unwrap();
        assert!(csp.contains(&format!("frame-src http://127.0.0.1:{PORT};")) || csp.ends_with(&format!("frame-src http://127.0.0.1:{PORT}")));
        assert!(!csp.contains("sdk.scdn.co"), "no remote script in SOV's own pages");
        assert!(!csp.contains("script-src"), "scripts stay default-src 'self'");
        let cap: serde_json::Value = serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        assert!(!cap["windows"].as_array().unwrap().iter().any(|w| w == HOST));
        assert!(cap.get("remote").is_none(), "a remote origin must never get IPC");
    }

    #[test]
    fn only_the_hosts_own_page_may_load_in_the_window() {
        assert!(host_page(&tauri::Url::parse("http://tauri.localhost/spotify-host.html").unwrap()));
        assert!(host_page(&tauri::Url::parse("https://tauri.localhost/spotify-host.html#4").unwrap()));
        assert!(!host_page(&tauri::Url::parse("http://tauri.localhost/index.html").unwrap()));
        assert!(!host_page(&tauri::Url::parse("https://evil.example/spotify-host.html").unwrap()));
        assert!(!host_page(&tauri::Url::parse("http://127.0.0.1:43822/player.html").unwrap()));
    }

    #[test]
    fn reports_are_validated_and_stale_players_cannot_come_back() {
        let ready = || parse_event("ready", Some("abc123".into())).unwrap();
        assert!(parse_event("ready", Some("a/b".into())).is_err());
        assert!(parse_event("ready", None).is_err());
        assert!(parse_event("unknown", None).is_err());
        let mut s = Shared { session: 3, phase: Phase::Starting };
        assert!(!apply(&mut s, 2, ready()));
        assert!(apply(&mut s, 3, ready()));
        assert_eq!(s.phase, Phase::Ready("abc123".into()));
        assert!(apply(&mut s, 3, Event::NotReady));
        assert!(!apply(&mut s, 3, ready()));
        s.phase = Phase::Starting;
        assert!(apply(&mut s, 3, parse_event("load", None).unwrap()));
        assert_eq!(s.phase, Phase::Failed(FAIL_LOAD.into()));
        assert!(!apply(&mut s, 3, ready()));
        s.phase = Phase::Idle;
        assert!(!apply(&mut s, 3, ready()));
    }
}
