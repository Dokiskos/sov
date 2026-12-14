//! Spotify: the player's own account through Spotify's Web API (sign-in in the browser with PKCE,
//! no password or secret in the app), playlists to browse and play, and a playlist per game.
//! Kept in `spotify.json` in the app's data folder: the refresh token and the game playlists.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::PathBuf;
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
const SCOPES: &str = "user-read-playback-state user-modify-playback-state user-read-currently-playing playlist-read-private playlist-read-collaborative user-library-read";
const API: &str = "https://api.spotify.com/v1";

#[derive(Serialize, Deserialize, Default)]
struct Saved {
    refresh: Option<String>,
    #[serde(default)]
    name: Option<String>,
    /// game id -> playlist uri ("spotify:playlist:…")
    #[serde(default)]
    games: HashMap<String, String>,
}

/// The access token while it is valid.
static TOKEN: Mutex<Option<(String, Instant)>> = Mutex::new(None);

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

fn token_from(form: &[(&str, &str)]) -> Result<(String, Option<String>, u64), String> {
    let r: Value = http()?.post("https://accounts.spotify.com/api/token").form(form).send().map_err(|e| format!("Spotify: {e}"))?.json().map_err(|e| e.to_string())?;
    let access = r["access_token"].as_str().ok_or_else(|| format!("Spotify: {}", r["error_description"].as_str().or(r["error"].as_str()).unwrap_or("sign-in failed")))?;
    Ok((access.to_string(), r["refresh_token"].as_str().map(str::to_string), r["expires_in"].as_u64().unwrap_or(3600)))
}

/// A valid access token, refreshed when needed.
fn access(app: &AppHandle) -> Result<String, String> {
    // Playlists and liked songs load together. Refresh a rotating token only once.
    let mut token = TOKEN.lock().map_err(|e| e.to_string())?;
    if let Some((t, until)) = token.as_ref() {
        if Instant::now() < *until {
            return Ok(t.clone());
        }
    }
    let mut saved = load(app);
    let refresh = saved.refresh.clone().ok_or("Connect Spotify first")?;
    let (t, new_refresh, secs) = token_from(&[("grant_type", "refresh_token"), ("refresh_token", &refresh), ("client_id", CLIENT_ID)])?;
    if let Some(r) = new_refresh {
        saved.refresh = Some(r);
        store(app, &saved)?;
    }
    *token = Some((t.clone(), Instant::now() + Duration::from_secs(secs.saturating_sub(60))));
    Ok(t)
}

/// A Web API call; Spotify's own message on an error (403 on play: Premium only).
fn api(app: &AppHandle, method: reqwest::Method, path: &str, body: Option<Value>) -> Result<Value, String> {
    let t = access(app)?;
    let mut rq = http()?.request(method, format!("{API}{path}")).bearer_auth(t);
    if let Some(b) = body {
        rq = rq.json(&b);
    }
    let r = rq.send().map_err(|e| format!("Spotify: {e}"))?;
    let status = r.status();
    let text = r.text().unwrap_or_default();
    if status.is_success() {
        return Ok(serde_json::from_str(&text).unwrap_or(Value::Null));
    }
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    Err(match (status.as_u16(), v["error"]["reason"].as_str()) {
        (403, Some("PREMIUM_REQUIRED")) => "Spotify Premium is needed to play from SOV".into(),
        (404, Some("NO_ACTIVE_DEVICE")) | (404, _) if path.starts_with("/me/player") => "Open Spotify on this PC first".into(),
        (401, _) => "Reconnect Spotify to continue".into(),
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
}

#[tauri::command]
pub fn spotify_status(app: AppHandle) -> SpotifyStatus {
    let s = load(&app);
    SpotifyStatus { linked: s.refresh.is_some(), name: s.name, games: s.games }
}

fn open_spotify_link(url: &str) -> Result<(), String> {
    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

    // Pass the complete URI to the system handler. Explorer can interpret
    // long OAuth queries as folder arguments and silently open a window.
    let target = HSTRING::from(url);
    // SAFETY: target stays alive for the call and both optional strings are null.
    let result = unsafe {
        ShellExecuteW(None, w!("open"), &target, PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL)
    };
    let code = result.0 as isize;
    if code <= 32 {
        return Err(format!("Could not open Spotify link (Windows error {code})"));
    }
    Ok(())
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
        open_spotify_link(&url)?;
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
        let (t, refresh, secs) = token_from(&[
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("redirect_uri", REDIRECT),
            ("client_id", CLIENT_ID),
            ("code_verifier", &verifier),
        ])?;
        *TOKEN.lock().map_err(|e| e.to_string())? = Some((t, Instant::now() + Duration::from_secs(secs.saturating_sub(60))));
        let mut saved = load(&app);
        saved.refresh = refresh;
        saved.name = api(&app, reqwest::Method::GET, "/me", None).ok().and_then(|m| m["display_name"].as_str().map(str::to_string));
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
pub fn spotify_unlink(app: AppHandle) -> Result<(), String> {
    *TOKEN.lock().map_err(|e| e.to_string())? = None;
    let mut s = load(&app);
    s.refresh = None;
    s.name = None;
    store(&app, &s)
}

#[derive(Serialize)]
pub struct Playlist {
    id: String,
    uri: String,
    name: String,
    image: Option<String>,
    tracks: u64,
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

fn page<T>(v: &Value, offset: u32, parse: fn(&Value) -> Option<T>) -> Result<Page<T>, String> {
    let rows = v["items"].as_array().ok_or("Invalid Spotify response")?;
    // Skip unavailable items in the UI, but count them for Spotify's next offset.
    let next = if v["next"].is_string() && !rows.is_empty() {
        offset.checked_add(rows.len() as u32)
    } else {
        None
    };
    Ok(Page { items: rows.iter().filter_map(parse).collect(), next })
}

fn playlist(p: &Value) -> Option<Playlist> {
    Some(Playlist {
        id: p["id"].as_str()?.to_string(),
        uri: p["uri"].as_str()?.to_string(),
        name: p["name"].as_str()?.to_string(),
        image: p["images"][0]["url"].as_str().map(str::to_string),
        tracks: p["items"]["total"].as_u64().or_else(|| p["tracks"]["total"].as_u64()).unwrap_or(0),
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
        page(&api(&app, reqwest::Method::GET, &path, None)?, offset, playlist)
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

/// Plays a playlist (from `offset`, a track uri in it) or a single track, on this PC's Spotify.
fn play_on(app: &AppHandle, context: Option<&str>, track: Option<&str>) -> Result<(), String> {
    let mut body = json!({});
    if let Some(c) = context {
        body["context_uri"] = json!(c);
        if let Some(t) = track {
            body["offset"] = json!({ "uri": t });
        }
    } else if let Some(t) = track {
        body["uris"] = json!([t]);
    }
    // this PC's Spotify app, if Spotify knows it; else whatever device is active
    let devices = api(app, reqwest::Method::GET, "/me/player/devices", None).unwrap_or(Value::Null);
    let pc = devices["devices"].as_array().into_iter().flatten().find(|d| d["type"] == "Computer").and_then(|d| d["id"].as_str()).map(str::to_string);
    let path = pc.map_or("/me/player/play".to_string(), |id| format!("/me/player/play?device_id={id}"));
    api(app, reqwest::Method::PUT, &path, Some(body)).map(|_| ())
}

#[tauri::command]
pub async fn spotify_play(context: Option<String>, track: Option<String>, app: AppHandle) -> Result<(), String> {
    if context.iter().chain(&track).any(|u| !valid_uri(u)) {
        return Err("Invalid Spotify link".into());
    }
    off(move || play_on(&app, context.as_deref(), track.as_deref())).await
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

/// When a game starts: its playlist plays (with an account), or opens in Spotify (without).
pub fn game_started(app: &AppHandle, game: &str) {
    let saved = load(app);
    let Some(uri) = saved.games.get(game).cloned() else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        let played = saved.refresh.is_some() && play_on(&app, Some(&uri), None).map_err(|e| log::warn!("spotify: {e}")).is_ok();
        if !played && valid_uri(&uri) {
            let _ = open_spotify_link(&uri);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "opens the Windows default browser"]
    fn browser_receives_full_query() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let path = format!("/authorize?scope={}&redirect_uri={}&state={}", crate::clips::urlencode(SCOPES), crate::clips::urlencode(REDIRECT), "a".repeat(128));
        open_spotify_link(&format!("http://{}{path}", listener.local_addr().unwrap())).unwrap();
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
        assert_eq!(playlist(&json!({"id":"p","name":"List","uri":"spotify:playlist:p","items":{"total":84}})).unwrap().tracks,84);
        assert!(page(&Value::Null, 0, playlist_track).is_err());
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
