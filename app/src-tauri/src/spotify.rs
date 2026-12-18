//! Spotify: the player's own account through Spotify's Web API (sign-in in the browser with PKCE,
//! no password or secret in the app), playlists to browse and play, and a playlist per game.
//! Kept in `spotify.json` in the app's data folder: the refresh token and the game playlists.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

const CLIENT_ID: &str = "65f0e2cefae243b884ce06039ec8acc6";
const PORT: u16 = 43821;
const REDIRECT: &str = "http://127.0.0.1:43821/callback";
const SCOPES: &str = "user-read-playback-state user-modify-playback-state user-read-currently-playing playlist-read-private playlist-read-collaborative user-library-read playlist-modify-public playlist-modify-private user-library-modify streaming user-read-private user-read-email";
/// Grants older than these cannot change playlists or the library: the player has to reconnect.
const EDIT_SCOPES: [&str; 3] = ["playlist-modify-public", "playlist-modify-private", "user-library-modify"];
/// What Spotify's Web Playback SDK needs; older grants have to reconnect to play inside SOV.
const STREAM_SCOPES: [&str; 3] = ["streaming", "user-read-private", "user-read-email"];
/// The `device` of a play request that means "SOV's own player" (no device id looks like this).
pub const LOCAL_DEVICE: &str = "sov";
/// Opens the desktop app; the web player is the fallback when it is not installed.
const LAUNCH_APP: &str = "spotify:";
const LAUNCH_WEB: &str = "https://open.spotify.com/";
const API: &str = "https://api.spotify.com/v1";

#[derive(Serialize, Deserialize, Default)]
struct Saved {
    refresh: Option<String>,
    #[serde(default)]
    name: Option<String>,
    /// scopes Spotify granted, space separated
    #[serde(default)]
    scope: Option<String>,
    /// game id -> playlist uri ("spotify:playlist:…")
    #[serde(default)]
    games: HashMap<String, String>,
    /// Plays through the Spotify app (opened if needed) instead of SOV's own player.
    #[serde(default)]
    legacy: bool,
}

fn has_scopes(scope: Option<&str>, need: &[&str]) -> bool {
    need.iter().all(|e| scope.unwrap_or("").split_whitespace().any(|g| g == *e))
}

/// The access token while it is valid.
static TOKEN: Mutex<Option<(String, Instant)>> = Mutex::new(None);
/// The account's own id, to tell which playlists can be changed.
static USER_ID: Mutex<Option<String>> = Mutex::new(None);
/// One token refresh at a time.
static REFRESH: Mutex<()> = Mutex::new(());
/// Bumped on every link and unlink, so a refresh or `/me` answer that was in flight is dropped.
static GEN: AtomicU64 = AtomicU64::new(0);
/// Spotify's 404 on the player: the device is gone or nothing is active.
const NO_DEVICE: &str = "Spotify device not found. Press Refresh devices and try again";

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    let s = app.state::<crate::commands::SharedState>();
    let s = s.lock().map_err(|e| e.to_string())?;
    Ok(s.data_dir.join("spotify.json"))
}
fn load(app: &AppHandle) -> Saved {
    file(app).ok().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
fn store(app: &AppHandle, s: &Saved) -> Result<(), String> {
    aurum_library::write_atomic(&file(app)?, &serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn http() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder().user_agent("SOV").timeout(Duration::from_secs(15)).build().map_err(|e| e.to_string())
}

/// PKCE: a random verifier and its SHA-256, both base64url.
fn pkce() -> Result<(String, String), String> {
    let mut b = [0u8; 48];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let verifier = b64.encode(b);
    let challenge = b64.encode(Sha256::digest(verifier.as_bytes()));
    Ok((verifier, challenge))
}

fn token_from(form: &[(&str, &str)]) -> Result<(String, Option<String>, u64, Option<String>), String> {
    let r: Value = http()?.post("https://accounts.spotify.com/api/token").form(form).send().map_err(|e| format!("Spotify: {e}"))?.json().map_err(|e| e.to_string())?;
    let access = r["access_token"].as_str().ok_or_else(|| format!("Spotify: {}", r["error_description"].as_str().or(r["error"].as_str()).unwrap_or("sign-in failed")))?;
    Ok((access.to_string(), r["refresh_token"].as_str().map(str::to_string), r["expires_in"].as_u64().unwrap_or(3600), r["scope"].as_str().map(str::to_string)))
}

fn cached() -> Result<Option<String>, String> {
    Ok(TOKEN.lock().map_err(|e| e.to_string())?.as_ref().filter(|(_, until)| Instant::now() < *until).map(|(t, _)| t.clone()))
}

/// Bumped on every link and unlink: a request that started under another value is stale.
pub fn generation() -> u64 {
    GEN.load(Ordering::SeqCst)
}

/// The grant allows Spotify's Web Playback SDK.
pub fn can_stream(app: &AppHandle) -> bool {
    let s = load(app);
    s.refresh.is_some() && has_scopes(s.scope.as_deref(), &STREAM_SCOPES)
}

/// A fresh access token for the SDK (the refresh token stays in Rust).
pub async fn player_token(app: AppHandle) -> Result<String, String> {
    off(move || access(&app)).await
}

/// A valid access token, refreshed when needed.
fn access(app: &AppHandle) -> Result<String, String> {
    if let Some(t) = cached()? {
        return Ok(t);
    }
    // Playlists and liked songs load together: one refresh at a time (the refresh token rotates).
    // TOKEN is only held for an instant, never across the network, so unlinking cannot hang.
    let _one = REFRESH.lock().map_err(|e| e.to_string())?;
    if let Some(t) = cached()? {
        return Ok(t);
    }
    let generation = GEN.load(Ordering::SeqCst);
    let mut saved = load(app);
    let refresh = saved.refresh.clone().ok_or("Connect Spotify first")?;
    let (t, new_refresh, secs, scope) = token_from(&[("grant_type", "refresh_token"), ("refresh_token", &refresh), ("client_id", CLIENT_ID)])?;
    // Disconnected or reconnected while Spotify answered: drop this result.
    if GEN.load(Ordering::SeqCst) != generation {
        return Err("Connect Spotify first".into());
    }
    if new_refresh.is_some() || (scope.is_some() && scope != saved.scope) {
        saved.refresh = new_refresh.or(saved.refresh);
        saved.scope = scope.or(saved.scope);
        store(app, &saved)?;
    }
    let mut token = TOKEN.lock().map_err(|e| e.to_string())?;
    if GEN.load(Ordering::SeqCst) != generation {
        return Err("Connect Spotify first".into());
    }
    *token = Some((t.clone(), Instant::now() + Duration::from_secs(secs.saturating_sub(60))));
    Ok(t)
}

fn api_request(
    client: &reqwest::blocking::Client,
    method: reqwest::Method,
    url: &str,
    body: Option<Value>,
) -> reqwest::blocking::RequestBuilder {
    let needs_length = matches!(method, reqwest::Method::PUT | reqwest::Method::POST);
    let rq = client.request(method, url);
    match body {
        Some(b) => rq.json(&b),
        // Spotify can reject bodyless player commands with HTTP 411 if the length is implicit.
        None if needs_length => rq.header(reqwest::header::CONTENT_LENGTH, "0"),
        None => rq,
    }
}

/// A Web API call; Spotify's own message on an error (403 on play: Premium only).
fn api(app: &AppHandle, method: reqwest::Method, path: &str, body: Option<Value>) -> Result<Value, String> {
    let t = access(app)?;
    let write = method != reqwest::Method::GET;
    let rq = api_request(&http()?, method, &format!("{API}{path}"), body).bearer_auth(t);
    let r = rq.send().map_err(|e| if e.is_timeout() || e.is_connect() { "Could not reach Spotify. Check your connection".to_string() } else { format!("Spotify: {e}") })?;
    let status = r.status();
    let text = r.text().unwrap_or_default();
    if status.is_success() {
        return Ok(serde_json::from_str(&text).unwrap_or(Value::Null));
    }
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    let msg = v["error"]["message"].as_str().unwrap_or("").to_lowercase();
    Err(match (status.as_u16(), v["error"]["reason"].as_str()) {
        (403, Some("PREMIUM_REQUIRED")) => "Spotify Premium is needed to play from SOV".into(),
        (403, _) if msg.contains("scope") => "Reconnect Spotify to allow song changes".into(),
        (403, _) if path.starts_with("/me/player") && msg.contains("restriction") => "This Spotify device does not allow remote control".into(),
        (404, _) if path.starts_with("/me/player") => NO_DEVICE.into(),
        (401, _) => "Reconnect Spotify to continue".into(),
        (403 | 404, _) if write && path.starts_with("/playlists/") => "Spotify only lets you change playlists you own or share".into(),
        (403 | 404, _) if path.starts_with("/playlists/") => "Spotify denied access to this playlist's songs".into(),
        (429, _) => "Spotify is busy. Try again later".into(),
        _ => format!("Spotify: {}", v["error"]["message"].as_str().unwrap_or(status.as_str())),
    })
}

#[derive(Serialize)]
pub struct SpotifyStatus {
    linked: bool,
    name: Option<String>,
    games: HashMap<String, String>,
    /// false for a sign-in from before song changes were requested
    can_edit: bool,
    /// false for a sign-in from before SOV's own player: reconnect to play inside SOV
    can_stream: bool,
    /// plays through the Spotify app instead of SOV's own player
    legacy: bool,
}

#[tauri::command]
pub fn spotify_status(app: AppHandle) -> SpotifyStatus {
    let s = load(&app);
    let can_edit = has_scopes(s.scope.as_deref(), &EDIT_SCOPES);
    let can_stream = has_scopes(s.scope.as_deref(), &STREAM_SCOPES);
    SpotifyStatus { linked: s.refresh.is_some(), name: s.name, games: s.games, can_edit, can_stream, legacy: s.legacy }
}

/// Chooses SOV's own player (default) or, with `legacy`, the Spotify app for songs and game playlists.
#[tauri::command]
pub async fn spotify_set_legacy(legacy: bool, app: AppHandle) -> Result<(), String> {
    off(move || {
        let mut s = load(&app);
        if s.legacy == legacy {
            return Ok(());
        }
        s.legacy = legacy;
        store(&app, &s)?;
        if legacy {
            crate::player::shutdown(&app); // frees the hidden window
        }
        Ok(())
    }).await
}

/// Opens Spotify's sign-in in the browser and waits (up to 5 minutes) for its answer on 127.0.0.1.
#[tauri::command]
pub async fn spotify_link(app: AppHandle) -> Result<SpotifyStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (verifier, challenge) = pkce()?;
        let (state, _) = pkce()?;
        let listener = TcpListener::bind(("127.0.0.1", PORT)).map_err(|e| format!("Spotify sign-in could not listen: {e}"))?;
        let url = format!(
            "https://accounts.spotify.com/authorize?response_type=code&client_id={CLIENT_ID}&scope={}&redirect_uri={}&code_challenge_method=S256&code_challenge={challenge}&state={state}",
            crate::clips::urlencode(SCOPES),
            crate::clips::urlencode(REDIRECT)
        );
        crate::shell::link(&url)?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let end = Instant::now() + Duration::from_secs(300);
        let code = loop {
            if Instant::now() > end {
                return Err("Spotify sign-in timed out".into());
            }
            let Ok((mut s, _)) = listener.accept() else {
                std::thread::sleep(Duration::from_millis(200));
                continue;
            };
            let _ = s.set_nonblocking(false);
            let mut line = String::new();
            let _ = BufReader::new(&s).read_line(&mut line);
            let q = callback_query(&line);
            let ok = q.get("state").is_some_and(|s| *s == state) && q.contains_key("code");
            let page = if ok { "SOV is connected to Spotify. You can close this tab." } else { "Spotify sign-in was cancelled. You can close this tab." };
            let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\n\r\n<!doctype html><title>SOV</title><body style=\"font:16px system-ui;background:#111;color:#eee;display:grid;place-items:center;height:90vh\">{page}</body>");
            if !line.contains("/callback") {
                continue; // favicon and the like
            }
            if !ok {
                return Err("Spotify sign-in was cancelled".into());
            }
            break q["code"].clone();
        };
        let (t, refresh, secs, scope) = token_from(&[
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("redirect_uri", REDIRECT),
            ("client_id", CLIENT_ID),
            ("code_verifier", &verifier),
        ])?;
        GEN.fetch_add(1, Ordering::SeqCst);
        crate::player::shutdown(&app);
        *TOKEN.lock().map_err(|e| e.to_string())? = Some((t, Instant::now() + Duration::from_secs(secs.saturating_sub(60))));
        *USER_ID.lock().map_err(|e| e.to_string())? = None;
        let mut saved = load(&app);
        saved.refresh = refresh;
        saved.scope = scope;
        // /me may lack an id or a display name: then no playlist counts as owned, and the name stays empty.
        let me = api(&app, reqwest::Method::GET, "/me", None).ok();
        *USER_ID.lock().map_err(|e| e.to_string())? = me.as_ref().and_then(|m| m["id"].as_str()).map(str::to_string);
        saved.name = me.as_ref().and_then(|m| m["display_name"].as_str().or(m["id"].as_str())).map(str::to_string);
        store(&app, &saved)?;
        Ok(spotify_status(app))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The query of "GET /callback?a=b&c=d HTTP/1.1", decoded.
fn callback_query(request_line: &str) -> HashMap<String, String> {
    let target = request_line.split_whitespace().nth(1).unwrap_or("");
    let q = target.split_once('?').map(|(_, q)| q).unwrap_or("");
    q.split('&')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (k.to_string(), percent_decode(v)))
        .collect()
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%' && i + 2 < b.len()).then(|| std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
        match (b[i], hex) {
            (_, Some(v)) => {
                out.push(v);
                i += 3;
                continue;
            }
            (b'+', _) => out.push(b' '),
            (c, _) => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[tauri::command]
pub async fn spotify_unlink(app: AppHandle) -> Result<(), String> {
    off(move || {
        GEN.fetch_add(1, Ordering::SeqCst);
        crate::player::shutdown(&app);
        *TOKEN.lock().map_err(|e| e.to_string())? = None;
        *USER_ID.lock().map_err(|e| e.to_string())? = None;
        let mut s = load(&app);
        s.refresh = None;
        s.name = None;
        s.scope = None;
        store(&app, &s)?;
        Ok(())
    }).await
}

#[derive(Serialize)]
pub struct Playlist {
    id: String,
    uri: String,
    name: String,
    image: Option<String>,
    tracks: u64,
    /// the account owns it or is a collaborator
    editable: bool,
}

#[derive(Serialize)]
pub struct Track {
    uri: String,
    name: String,
    artists: String,
    album: String,
    image: Option<String>,
    ms: u64,
}

fn track(t: &Value) -> Option<Track> {
    Some(Track {
        uri: t["uri"].as_str()?.to_string(),
        name: t["name"].as_str()?.to_string(),
        artists: t["artists"].as_array().map(|a| a.iter().filter_map(|x| x["name"].as_str()).collect::<Vec<_>>().join(", ")).unwrap_or_default(),
        album: t["album"]["name"].as_str().unwrap_or_default().to_string(),
        image: t["album"]["images"].as_array().and_then(|i| i.last().or(i.first())).and_then(|i| i["url"].as_str()).map(str::to_string),
        ms: t["duration_ms"].as_u64().unwrap_or(0),
    })
}

/// Blocking calls go off the command thread.
async fn off<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct Page<T> {
    items: Vec<T>,
    next: Option<u32>,
}

fn page<T>(v: &Value, offset: u32, parse: impl Fn(&Value) -> Option<T>) -> Result<Page<T>, String> {
    let rows = v["items"].as_array().ok_or("Invalid Spotify response")?;
    // Skip unavailable items in the UI, but count them for Spotify's next offset.
    let next = if v["next"].is_string() && !rows.is_empty() {
        offset.checked_add(rows.len() as u32)
    } else {
        None
    };
    Ok(Page { items: rows.iter().filter_map(parse).collect(), next })
}

fn playlist(p: &Value, me: &str) -> Option<Playlist> {
    Some(Playlist {
        id: p["id"].as_str()?.to_string(),
        uri: p["uri"].as_str()?.to_string(),
        name: p["name"].as_str()?.to_string(),
        image: p["images"][0]["url"].as_str().map(str::to_string),
        tracks: p["items"]["total"].as_u64().or_else(|| p["tracks"]["total"].as_u64()).unwrap_or(0),
        editable: p["collaborative"] == true || (!me.is_empty() && p["owner"]["id"].as_str() == Some(me)),
    })
}

fn playlist_track(row: &Value) -> Option<Track> {
    // Saved songs use "track", playlist entries use "item".
    let item = row.get("item").unwrap_or(&row["track"]);
    if item["is_local"] == true || item["is_playable"] == false {
        return None;
    }
    track(item)
}

#[tauri::command]
pub async fn spotify_playlists(offset: u32, app: AppHandle) -> Result<Page<Playlist>, String> {
    off(move || {
        let path = format!("/me/playlists?limit=50&offset={offset}");
        let me = my_id(&app).unwrap_or_default();
        page(&api(&app, reqwest::Method::GET, &path, None)?, offset, |p| playlist(p, &me))
    }).await
}

#[tauri::command]
pub async fn spotify_tracks(id: String, offset: u32, app: AppHandle) -> Result<Page<Track>, String> {
    off(move || {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err("Invalid playlist".into());
        }
        let path = if id == "liked" {
            format!("/me/tracks?limit=50&offset={offset}")
        } else {
            format!("/playlists/{id}/items?limit=50&offset={offset}")
        };
        page(&api(&app, reqwest::Method::GET, &path, None)?, offset, playlist_track)
    }).await
}

#[tauri::command]
pub async fn spotify_search(query: String, offset: u32, app: AppHandle) -> Result<Page<Track>, String> {
    off(move || {
        let q = query.trim();
        if q.is_empty() || q.len() > 200 {
            return Ok(Page { items: vec![], next: None });
        }
        let path = format!("/search?type=track&limit=10&offset={offset}&q={}", crate::clips::urlencode(q));
        let v = api(&app, reqwest::Method::GET, &path, None)?;
        page(&v["tracks"], offset, track)
    }).await
}

fn valid_uri(u: &str) -> bool {
    let mut p = u.split(':');
    p.next() == Some("spotify")
        && matches!(p.next(), Some("track" | "playlist" | "album" | "collection" | "user"))
        && u.len() < 120
        && u.chars().all(|c| c.is_ascii_alphanumeric() || c == ':')
}

/// The account's own id, fetched once.
fn my_id(app: &AppHandle) -> Result<String, String> {
    if let Some(id) = USER_ID.lock().map_err(|e| e.to_string())?.clone() {
        return Ok(id);
    }
    let generation = GEN.load(Ordering::SeqCst);
    let id = api(app, reqwest::Method::GET, "/me", None)?["id"].as_str().ok_or("Invalid Spotify response")?.to_string();
    if GEN.load(Ordering::SeqCst) == generation {
        *USER_ID.lock().map_err(|e| e.to_string())? = Some(id.clone());
    }
    Ok(id)
}

#[derive(Serialize, Clone)]
pub struct Device {
    id: String,
    name: String,
    kind: String,
    active: bool,
    restricted: bool,
}

fn device(d: &Value) -> Option<Device> {
    Some(Device {
        id: d["id"].as_str()?.to_string(),
        name: d["name"].as_str().unwrap_or("Spotify").to_string(),
        kind: d["type"].as_str().unwrap_or("").to_string(),
        active: d["is_active"] == true,
        restricted: d["is_restricted"] == true,
    })
}

fn devices(app: &AppHandle) -> Result<Vec<Device>, String> {
    let v = api(app, reqwest::Method::GET, "/me/player/devices", None)?;
    Ok(v["devices"].as_array().into_iter().flatten().filter_map(device).collect())
}

/// With no device chosen: the active one that takes commands, else a computer. Never an idle phone or speaker.
fn pick(devs: &[Device]) -> Option<&Device> {
    let ok = || devs.iter().filter(|d| !d.restricted);
    ok().find(|d| d.active).or_else(|| ok().find(|d| d.kind == "Computer"))
}

fn desktop_installed() -> bool {
    let at = |var: &str, rest: &str| std::env::var_os(var).is_some_and(|b| PathBuf::from(b).join(rest).is_file());
    at("APPDATA", "Spotify\\Spotify.exe") || at("LOCALAPPDATA", "Microsoft\\WindowsApps\\Spotify.exe")
}

/// A device that can play. A chosen device is used or refused, never swapped for another.
/// With none chosen and nothing suitable, Spotify is opened on this PC and waited for (bounded, an API error stops it).
fn ensure_device(app: &AppHandle, want: Option<&str>) -> Result<String, String> {
    let devs = devices(app)?;
    if let Some(w) = want {
        return match devs.iter().find(|d| d.id == w) {
            Some(d) if !d.restricted => Ok(d.id.clone()),
            Some(_) => Err("This Spotify device does not allow remote control".into()),
            None => Err("That Spotify device is gone. Press Refresh devices and pick another".into()),
        };
    }
    if let Some(d) = pick(&devs) {
        return Ok(d.id.clone());
    }
    crate::shell::link(if desktop_installed() { LAUNCH_APP } else { LAUNCH_WEB })?;
    for _ in 0..10 {
        std::thread::sleep(Duration::from_millis(1500));
        if let Some(d) = pick(&devices(app)?) {
            return Ok(d.id.clone());
        }
    }
    Err("Spotify did not start. Open it on this PC, then press Refresh".into())
}

#[tauri::command]
pub async fn spotify_devices(app: AppHandle) -> Result<Vec<Device>, String> {
    off(move || devices(&app).map(|d| d.into_iter().filter(|d| d.name != crate::player::DEVICE_NAME).collect())).await
}

#[derive(Serialize)]
pub struct Playback {
    playing: bool,
    track: Option<Track>,
    device: Option<String>,
}

/// What Spotify is playing now; `None` when nothing is active.
#[tauri::command]
pub async fn spotify_playback(app: AppHandle) -> Result<Option<Playback>, String> {
    off(move || {
        let v = api(&app, reqwest::Method::GET, "/me/player", None)?;
        if v.is_null() {
            return Ok(None);
        }
        Ok(Some(Playback { playing: v["is_playing"] == true, track: track(&v["item"]), device: v["device"]["name"].as_str().map(str::to_string) }))
    }).await
}

fn control_endpoint(action: &str) -> Result<(reqwest::Method, &'static str), String> {
    Ok(match action {
        "pause" => (reqwest::Method::PUT, "/me/player/pause"),
        "resume" => (reqwest::Method::PUT, "/me/player/play"),
        "next" => (reqwest::Method::POST, "/me/player/next"),
        "previous" => (reqwest::Method::POST, "/me/player/previous"),
        _ => return Err("Invalid Spotify action".into()),
    })
}

/// "pause", "resume", "next" or "previous" on the active device.
#[tauri::command]
pub async fn spotify_control(action: String, app: AppHandle) -> Result<(), String> {
    let (m, path) = control_endpoint(&action)?;
    off(move || api(&app, m, path, None).map(|_| ())).await
}

fn track_uri(u: &str) -> Result<(), String> {
    if valid_uri(u) && u.starts_with("spotify:track:") { Ok(()) } else { Err("Invalid Spotify link".into()) }
}

fn playlist_id(id: &str) -> Result<(), String> {
    if !id.is_empty() && id != "liked" && id.chars().all(|c| c.is_ascii_alphanumeric()) { Ok(()) } else { Err("Invalid playlist".into()) }
}

/// Adds a song to the end of a playlist. Spotify allows a song twice; the page checks what it has loaded.
#[tauri::command]
pub async fn spotify_playlist_add(id: String, uri: String, app: AppHandle) -> Result<(), String> {
    playlist_id(&id)?;
    track_uri(&uri)?;
    off(move || api(&app, reqwest::Method::POST, &format!("/playlists/{id}/items"), Some(json!({ "uris": [uri] }))).map(|_| ())).await
}

/// Removes every copy of a song from a playlist.
#[tauri::command]
pub async fn spotify_playlist_remove(id: String, uri: String, app: AppHandle) -> Result<(), String> {
    playlist_id(&id)?;
    track_uri(&uri)?;
    off(move || api(&app, reqwest::Method::DELETE, &format!("/playlists/{id}/items"), Some(json!({ "items": [{ "uri": uri }] }))).map(|_| ())).await
}

/// Saves (or removes) a song in the liked songs.
#[tauri::command]
pub async fn spotify_library_set(uri: String, saved: bool, app: AppHandle) -> Result<(), String> {
    track_uri(&uri)?;
    let m = if saved { reqwest::Method::PUT } else { reqwest::Method::DELETE };
    off(move || api(&app, m, &format!("/me/library?uris={}", crate::clips::urlencode(&uri)), None).map(|_| ())).await
}

/// Which of these songs are liked, in order.
#[tauri::command]
pub async fn spotify_library_has(uris: Vec<String>, app: AppHandle) -> Result<Vec<bool>, String> {
    if uris.is_empty() || uris.len() > 40 {
        return Ok(vec![]);
    }
    uris.iter().try_for_each(|u| track_uri(u))?;
    off(move || {
        let q = uris.iter().map(|u| crate::clips::urlencode(u)).collect::<Vec<_>>().join("%2C");
        let v = api(&app, reqwest::Method::GET, &format!("/me/library/contains?uris={q}"), None)?;
        Ok(v.as_array().ok_or("Invalid Spotify response")?.iter().map(|b| b == &true).collect())
    }).await
}

/// Where a song plays.
#[derive(Debug, PartialEq)]
enum Target<'a> {
    /// SOV's own player (Spotify's Web Playback SDK in a hidden window)
    Sov,
    /// one Connect device, used or refused, never swapped
    Device(&'a str),
    /// legacy: the active or a computer device, opening the Spotify app when there is none
    Auto,
}

impl<'a> Target<'a> {
    /// A request's `device`: "sov" is SOV's player, an id a Connect device, nothing the legacy automatic choice.
    fn of(device: Option<&'a str>) -> Self {
        match device {
            Some(LOCAL_DEVICE) => Target::Sov,
            Some(id) => Target::Device(id),
            None => Target::Auto,
        }
    }
}

/// Plays a playlist (from `offset`, a track uri in it) or a single track, on a device that is available.
fn play_on(app: &AppHandle, context: Option<&str>, track: Option<&str>, target: Target) -> Result<(), String> {
    let mut body = json!({});
    if let Some(c) = context {
        body["context_uri"] = json!(c);
        if let Some(t) = track {
            body["offset"] = json!({ "uri": t });
        }
    } else if let Some(t) = track {
        body["uris"] = json!([t]);
    }
    let send = |id: &str| api(app, reqwest::Method::PUT, &format!("/me/player/play?device_id={}", crate::clips::urlencode(id)), Some(body.clone())).map(|_| ());
    if target == Target::Sov {
        let generation = generation();
        // The id the SDK reported as ready, not a device list that may not show it yet.
        let id = crate::player::ensure(app)?;
        // Spotify's API can lag a moment behind the SDK's own "ready".
        for attempt in 0..4 {
            if generation != self::generation() {
                return Err(crate::player::NOT_LINKED.into());
            }
            match send(&id) {
                Err(e) if e == NO_DEVICE && attempt < 3 => std::thread::sleep(Duration::from_millis(700)),
                Err(e) if e == NO_DEVICE => {
                    crate::player::shutdown(app); // next try starts a fresh player
                    return Err("Spotify's player is not ready yet. Try again".into());
                }
                r => return r,
            }
        }
        unreachable!("the last attempt returns");
    }
    let device = match target {
        Target::Device(d) => Some(d),
        _ => None,
    };
    match send(&ensure_device(app, device)?) {
        // A stale device: look again once.
        Err(e) if e == NO_DEVICE => send(&ensure_device(app, device)?),
        r => r,
    }
}

#[tauri::command]
pub async fn spotify_play(context: Option<String>, track: Option<String>, device: Option<String>, app: AppHandle) -> Result<(), String> {
    if context.iter().chain(&track).any(|u| !valid_uri(u)) || device.as_deref().is_some_and(|d| !d.chars().all(|c| c.is_ascii_alphanumeric())) {
        return Err("Invalid Spotify link".into());
    }
    off(move || play_on(&app, context.as_deref(), track.as_deref(), Target::of(device.as_deref()))).await
}

/// Sets (or with `None`, clears) the playlist that starts with a game.
#[tauri::command]
pub fn spotify_set_game_playlist(game: String, uri: Option<String>, app: AppHandle) -> Result<(), String> {
    if uri.as_deref().is_some_and(|u| !valid_uri(u)) || game.len() > 200 {
        return Err("Invalid Spotify link".into());
    }
    let mut s = load(&app);
    match uri {
        Some(u) => s.games.insert(game, u),
        None => s.games.remove(&game),
    };
    store(&app, &s)
}

/// Only an explicit choice of external playback can launch another application.
pub fn game_started(app: &AppHandle, game: &str) {
    let saved = load(app);
    let Some(uri) = saved.games.get(game).cloned() else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        let linked = saved.refresh.is_some();
        let target = if saved.legacy { Target::Auto } else { Target::Sov };
        let played = linked && play_on(&app, Some(&uri), None, target).map_err(|e| log::warn!("spotify: {e}")).is_ok();
        if !played && saved.legacy && valid_uri(&uri) {
            let _ = crate::shell::link(&uri);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playback_controls_send_explicit_zero_length() {
        let client = reqwest::blocking::Client::builder().no_proxy().timeout(Duration::from_secs(3)).build().unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        for action in ["pause", "resume", "previous", "next"] {
            let (method, path) = control_endpoint(action).unwrap();
            let rq = api_request(&client, method, &format!("{base}{path}"), None);
            let server = listener.try_clone().unwrap();
            let peer = std::thread::spawn(move || {
                let (mut socket, _) = server.accept().unwrap();
                socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                let headers: Vec<_> = BufReader::new(&socket).lines().map(Result::unwrap).take_while(|line| !line.is_empty()).collect();
                let zero = headers.iter().any(|line| line.eq_ignore_ascii_case("Content-Length: 0"));
                let status = if zero { "204 No Content" } else { "411 Length Required" };
                write!(socket, "HTTP/1.1 {status}\r\nConnection: close\r\n\r\n").unwrap();
            });
            let status = rq.send().unwrap().status();
            peer.join().unwrap();
            assert_eq!(status, 204, "{action}");
        }
    }

    #[test]
    fn playback_reads_and_song_starts_do_not_force_zero_length() {
        let client = http().unwrap();
        let get = api_request(&client, reqwest::Method::GET, API, None).build().unwrap();
        assert!(!get.headers().contains_key(reqwest::header::CONTENT_LENGTH));
        let song = json!({"uris": ["spotify:track:test"]});
        let play = api_request(&client, reqwest::Method::PUT, API, Some(song.clone())).build().unwrap();
        assert_ne!(play.headers().get(reqwest::header::CONTENT_LENGTH).map(|v| v.as_bytes()), Some(&b"0"[..]));
        assert_eq!(play.body().unwrap().as_bytes().unwrap(), song.to_string().as_bytes());
    }

    #[test]
    #[ignore = "opens the Windows default browser"]
    fn browser_receives_full_query() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let path = format!("/authorize?scope={}&redirect_uri={}&state={}", crate::clips::urlencode(SCOPES), crate::clips::urlencode(REDIRECT), "a".repeat(128));
        crate::shell::link(&format!("http://{}{path}", listener.local_addr().unwrap())).unwrap();
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            assert!(Instant::now() < deadline, "browser did not reach loopback");
            if let Ok((mut socket, _)) = listener.accept() {
                socket.set_nonblocking(false).unwrap();
                socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                let mut line = String::new();
                BufReader::new(&socket).read_line(&mut line).unwrap();
                socket.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n").unwrap();
                assert_eq!(line.split_whitespace().nth(1), Some(path.as_str()));
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    #[test]
    fn playlist_pages_use_raw_offsets_and_accept_saved_tracks() {
        let song = json!({"name":"Test", "uri":"spotify:track:t1"});
        let rows = json!({"items":[{"item":song},{"item":null},{"track":song}],"next":"next"});
        let result = page(&rows, 50, playlist_track).unwrap();
        assert_eq!(result.items.len(), 2);
        assert_eq!(result.next, Some(53));
        assert_eq!(playlist(&json!({"id":"p","name":"List","uri":"spotify:playlist:p","items":{"total":84},"owner":{"id":"me"}}), "me").unwrap().editable, true);
        assert!(page(&Value::Null, 0, playlist_track).is_err());
    }

    #[test]
    fn playback_prefers_a_device_that_takes_commands() {
        let d = |id: &str, kind: &str, active: bool, restricted: bool| Device { id: id.into(), name: id.into(), kind: kind.into(), active, restricted };
        let devs = [d("phone", "Smartphone", false, false), d("pc", "Computer", false, false), d("tv", "TV", true, true), d("web", "Computer", true, false)];
        assert_eq!(pick(&devs).unwrap().id, "web");
        assert_eq!(pick(&devs[..2]).unwrap().id, "pc");
        assert!(pick(&devs[..1]).is_none(), "an idle phone is never picked");
        assert!(pick(&devs[2..3]).is_none());
        assert_eq!(device(&json!({"id":"a","name":"A","type":"Computer","is_active":true})).unwrap().kind, "Computer");
        assert!(device(&json!({"name":"no id"})).is_none());
    }

    #[test]
    fn edits_only_take_song_links_and_playlist_ids() {
        assert!(track_uri("spotify:track:abc123").is_ok());
        assert!(track_uri("spotify:playlist:abc").is_err());
        assert!(track_uri("spotify:track:a,b").is_err());
        assert!(playlist_id("37i9dQ").is_ok());
        assert!(playlist_id("liked").is_err());
        assert!(playlist_id("a/../b").is_err());
        assert!(LAUNCH_APP == "spotify:" && LAUNCH_WEB.starts_with("https://open.spotify.com/"));
        assert!(EDIT_SCOPES.iter().all(|s| SCOPES.split(' ').any(|x| x == *s)));
    }

    #[test]
    fn streaming_requires_new_permissions_and_a_distinct_target() {
        assert!(has_scopes(Some(SCOPES), &STREAM_SCOPES));
        assert!(!has_scopes(Some("user-read-private user-read-email"), &STREAM_SCOPES));
        assert!(!has_scopes(None, &STREAM_SCOPES));
        assert_eq!(Target::of(Some("sov")), Target::Sov);
        assert_eq!(Target::of(Some("d1")), Target::Device("d1"));
        assert_eq!(Target::of(None), Target::Auto);
        assert!(!serde_json::from_str::<Saved>("{}").unwrap().legacy);
    }

    #[test]
    fn the_callback_and_links_are_read_strictly() {
        let q = callback_query("GET /callback?code=AQ%2Bx_y&state=abc HTTP/1.1");
        assert_eq!((q["code"].as_str(), q["state"].as_str()), ("AQ+x_y", "abc"));
        assert!(callback_query("GET /favicon.ico HTTP/1.1").is_empty());
        assert_eq!(percent_decode("%C3%BC%zz%"), "ü%zz%");
        assert!(valid_uri("spotify:playlist:37i9dQZF1DXcBWIGoYBM5M"));
        assert!(!valid_uri("spotify:playlist:x&y"));
        assert!(!valid_uri("https://evil.example"));
        let (v, c) = pkce().unwrap();
        assert!(v.len() >= 43 && c.len() == 43 && !v.contains(['+', '/', '=']));
    }
}
