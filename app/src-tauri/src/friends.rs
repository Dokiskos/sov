//! Friends and shared clips, through SOV's server (`server/` in this repo, on Cloudflare).
//! The account (a name and a token the server made) is kept in `friends.json` in the data folder.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

/// The deployed server (`server/`, `npx wrangler deploy`); `SOV_SERVER` points a dev build at `wrangler dev`.
const SERVER: &str = "https://sov-server.sov-server.workers.dev";
/// What the server takes per clip (its limit is 95 MB; a little room for the request).
const MAX_UPLOAD: u64 = 90 * 1024 * 1024;

fn server() -> String {
    std::env::var("SOV_SERVER").unwrap_or_else(|_| SERVER.into())
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Account {
    id: String,
    token: String,
    name: String,
    code: String,
}

/// The game being played now, for friends to see.
static PLAYING: Mutex<Option<String>> = Mutex::new(None);
/// The server this PC hosts (game, address, name), for friends to join.
static HOSTING: Mutex<Option<Value>> = Mutex::new(None);
/// My status as last read or set: "dnd" keeps message toasts quiet.
static STATUS: Mutex<String> = Mutex::new(String::new());
/// Chats (a friend's or a group's id) whose messages make no toast.
static MUTED: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// The call this PC is in (left when its window goes), and calls turned down here.
static IN_CALL: Mutex<Option<String>> = Mutex::new(None);
static DECLINED: Mutex<Vec<String>> = Mutex::new(Vec::new());
const CALL_WINDOW: &str = "sov-call";
const STATUSES: [&str; 4] = ["online", "idle", "dnd", "invisible"];
/// No mouse or keys for this long: shown to friends as idle.
const AWAY_AFTER: u64 = 10 * 60;

/// Seconds since the last mouse move or key press on this PC.
fn idle_secs() -> u64 {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    let mut li = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    // SAFETY: li is a valid LASTINPUTINFO with its size set, as the call requires
    if !unsafe { GetLastInputInfo(&mut li) }.as_bool() {
        return 0;
    }
    (unsafe { GetTickCount() }.wrapping_sub(li.dwTime) / 1000) as u64
}
pub fn set_hosting(h: Option<Value>) {
    if let Ok(mut x) = HOSTING.lock() {
        *x = h;
    }
}
pub fn set_playing(game: Option<String>) {
    if let Ok(mut p) = PLAYING.lock() {
        *p = game;
    }
}

fn file(app: &AppHandle) -> Result<PathBuf, String> {
    let s = app.state::<crate::commands::SharedState>();
    let s = s.lock().map_err(|e| e.to_string())?;
    Ok(s.data_dir.join("friends.json"))
}
fn account(app: &AppHandle) -> Option<Account> {
    std::fs::read(file(app).ok()?).ok().and_then(|b| serde_json::from_slice(&b).ok())
}

pub(crate) fn http(timeout: u64) -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder().user_agent("SOV").connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(timeout)).build().map_err(|e| e.to_string())
}

pub(crate) fn call(app: &AppHandle, method: reqwest::Method, path: &str, body: Option<Value>) -> Result<Value, String> {
    let a = account(app).ok_or("Pick a name on the Friends page first")?;
    let mut rq = http(20)?.request(method, format!("{}{path}", server())).bearer_auth(format!("{}.{}", a.id, a.token));
    if let Some(b) = body {
        rq = rq.json(&b);
    }
    answer(rq.send().map_err(|_| "SOV's server can't be reached".to_string())?)
}

fn answer(r: reqwest::blocking::Response) -> Result<Value, String> {
    let ok = r.status().is_success();
    let text = r.text().unwrap_or_default();
    // an empty reply (204 or no body) is fine; a success that isn't JSON (a captive portal's page) is not
    let v: Value = if text.trim().is_empty() { Value::Null } else { serde_json::from_str(&text).unwrap_or(Value::Null) };
    if ok && v.is_null() && !text.trim().is_empty() {
        return Err("SOV's server sent an unexpected reply; check your connection or Wi-Fi sign-in".into());
    }
    if ok { Ok(v) } else { Err(v["error"].as_str().unwrap_or("SOV's server failed").to_string()) }
}

/// Why a request to the server didn't go through, in words that say what to do.
fn unreachable(e: reqwest::Error) -> String {
    if e.is_timeout() { "SOV's server took too long to answer. Try again in a moment.".into() } else { "SOV's server can't be reached. Check your internet connection and try again.".into() }
}

pub(crate) async fn off<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct Me {
    linked: bool,
    name: String,
    code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    /// the picture's version (None: no picture); blocked after reports
    avatar: Option<String>,
    avatar_blocked: bool,
    status: String,
    custom_status: Option<String>,
    share_game: bool,
    share_server: bool,
    bio: Option<String>,
    banner: Option<String>,
}

/// The account, with its picture from the server when it can be reached.
#[tauri::command]
pub async fn friends_me(app: AppHandle) -> Option<Me> {
    let a = account(&app)?;
    // short timeout: the page waits on this before it can show anything
    let live = off({
        let a = a.clone();
        move || {
            let r = http(6)?.get(format!("{}/me", server())).bearer_auth(format!("{}.{}", a.id, a.token)).send().map_err(|_| "SOV's server can't be reached".to_string())?;
            answer(r)
        }
    })
    .await
    .ok();
    Some(Me {
        linked: live.as_ref().is_some_and(|v| v["linked"] == true),
        name: a.name,
        code: a.code,
        id: Some(a.id),
        avatar: live.as_ref().and_then(|v| v["avatar"].as_str().map(str::to_string)),
        avatar_blocked: live.as_ref().is_some_and(|v| v["avatar_blocked"] == true),
        status: {
            let s = live.as_ref().and_then(|v| v["status"].as_str()).unwrap_or("online").to_string();
            if let Ok(mut m) = STATUS.lock() {
                *m = s.clone();
            }
            s
        },
        custom_status: live.as_ref().and_then(|v| v["custom_status"].as_str().map(str::to_string)),
        share_game: live.as_ref().is_none_or(|v| v["share_game"] != false),
        share_server: live.as_ref().is_none_or(|v| v["share_server"] != false),
        bio: live.as_ref().and_then(|v| v["bio"].as_str().map(str::to_string)),
        banner: live.as_ref().and_then(|v| v["banner"].as_str().map(str::to_string)),
    })
}

/// My status, custom status and what friends may see; only the given ones change.
#[tauri::command]
pub async fn friends_presence(status: Option<String>, custom_status: Option<String>, share_game: Option<bool>, share_server: Option<bool>, bio: Option<String>, banner: Option<String>, app: AppHandle) -> Result<(), String> {
    if status.as_deref().is_some_and(|s| !STATUSES.contains(&s)) {
        return Err("Unknown status".into());
    }
    let mut b = serde_json::Map::new();
    if let Some(s) = &status {
        b.insert("status".into(), json!(s));
    }
    if let Some(c) = custom_status {
        b.insert("custom_status".into(), json!(c));
    }
    if let Some(g) = share_game {
        b.insert("share_game".into(), json!(g));
    }
    if let Some(s) = share_server {
        b.insert("share_server".into(), json!(s));
    }
    // "" clears either
    if let Some(s) = bio {
        b.insert("bio".into(), json!(s));
    }
    if let Some(s) = banner {
        b.insert("banner".into(), json!(s));
    }
    off(move || call(&app, reqwest::Method::POST, "/presence", Some(Value::Object(b)))).await?;
    if let (Some(s), Ok(mut m)) = (status, STATUS.lock()) {
        *m = s;
    }
    Ok(())
}

/// The muted chats, as the page keeps them.
#[tauri::command]
pub fn friends_set_muted(ids: Vec<String>) {
    if let Ok(mut m) = MUTED.lock() {
        *m = ids.into_iter().filter(|i| valid_id(i, 16)).collect();
    }
}

/// Edit or delete my message, or pin/unpin any in the chat. `action`: "edit", "delete" or "pin".
#[tauri::command]
pub async fn chat_message(action: String, scope: String, chat: String, msg: u64, text: Option<String>, app: AppHandle) -> Result<Value, String> {
    chat_ok(&scope, &chat)?;
    let method = match action.as_str() {
        "edit" => reqwest::Method::PATCH,
        "delete" => reqwest::Method::DELETE,
        "pin" => reqwest::Method::POST,
        _ => return Err("Unknown action".into()),
    };
    off(move || call(&app, method, "/message", Some(json!({ "scope": scope, "chat": chat, "msg": msg, "text": text })))).await
}

/// Text messages in one chat that contain `query` (newest first).
#[tauri::command]
pub async fn chat_search(scope: String, chat: String, query: String, app: AppHandle) -> Result<Value, String> {
    chat_ok(&scope, &chat)?;
    off(move || call(&app, reqwest::Method::POST, "/search", Some(json!({ "scope": scope, "chat": chat, "q": query })))).await
}

/// Sets my picture (already cropped, sized and checked on this PC).
#[tauri::command]
pub async fn friends_set_avatar(bytes: Vec<u8>, app: AppHandle) -> Result<String, String> {
    if bytes.len() > 300 * 1024 {
        return Err("The picture is too big".into());
    }
    off(move || {
        let a = account(&app).ok_or("Pick a name on the Friends page first")?;
        let r = http(30)?
            .put(format!("{}/avatar", server()))
            .bearer_auth(format!("{}.{}", a.id, a.token))
            .body(bytes)
            .send()
            .map_err(|_| "SOV's server can't be reached".to_string())?;
        answer(r).map(|v| v["avatar"].as_str().unwrap_or_default().to_string())
    })
    .await
}

#[tauri::command]
pub async fn friends_remove_avatar(app: AppHandle) -> Result<(), String> {
    off(move || call(&app, reqwest::Method::DELETE, "/avatar", None).map(|_| ())).await
}

/// Deletes the account on the server (messages, clips, picture, friends, all of it), then here.
#[tauri::command]
pub async fn friends_delete_account(app: AppHandle) -> Result<(), String> {
    off(move || {
        call(&app, reqwest::Method::DELETE, "/me", None)?;
        std::fs::remove_file(file(&app)?).map_err(|e| e.to_string())
    })
    .await
}

/// A friend's (or my) picture as a data URL, kept on disk per version so it is fetched once.
#[tauri::command]
pub async fn friends_avatar(id: String, version: String, app: AppHandle) -> Result<String, String> {
    if !valid_id(&id, 16) || !valid_id(&version, 8) {
        return Err("Unknown player".into());
    }
    off(move || {
        use base64::Engine;
        let dir = file(&app)?.with_file_name("avatars");
        let cached = dir.join(format!("{id}-{version}"));
        let bytes = match std::fs::read(&cached) {
            Ok(b) => b,
            Err(_) => {
                let a = account(&app).ok_or("Pick a name on the Friends page first")?;
                let r = http(20)?.get(format!("{}/avatar/{id}", server())).bearer_auth(format!("{}.{}", a.id, a.token)).send().map_err(|_| "SOV's server can't be reached".to_string())?;
                if !r.status().is_success() {
                    return Err("No picture".into());
                }
                let b = r.bytes().map_err(|e| e.to_string())?.to_vec();
                let _ = std::fs::create_dir_all(&dir);
                // older versions of this person's picture go
                for old in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
                    if old.file_name().to_string_lossy().starts_with(&format!("{id}-")) {
                        let _ = std::fs::remove_file(old.path());
                    }
                }
                let _ = std::fs::write(&cached, &b);
                b
            }
        };
        let mime = if bytes.starts_with(&[0x89, b'P']) { "image/png" } else if bytes.starts_with(&[0xff, 0xd8]) { "image/jpeg" } else { "image/webp" };
        Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
    })
    .await
}

/// Reports a friend's picture; enough reports from different friends remove it.
#[tauri::command]
pub async fn friends_report(id: String, app: AppHandle) -> Result<(), String> {
    if !valid_id(&id, 16) {
        return Err("Unknown player".into());
    }
    off(move || call(&app, reqwest::Method::POST, "/report", Some(json!({ "id": id }))).map(|_| ())).await
}

#[tauri::command]
pub async fn friends_register(name: String, app: AppHandle) -> Result<Me, String> {
    off(move || {
        let r = http(10)?.post(format!("{}/register", server())).json(&json!({ "name": name.trim() })).send().map_err(unreachable)?;
        let v = answer(r)?;
        let a: Account = serde_json::from_value(v).map_err(|_| "SOV's server failed".to_string())?;
        aurum_library::write_atomic(&file(&app)?, &serde_json::to_vec_pretty(&a).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        Ok(Me { linked: false, name: a.name, code: a.code, id: Some(a.id), avatar: None, avatar_blocked: false, status: "online".into(), custom_status: None, share_game: true, share_server: true, bio: None, banner: None })
    })
    .await
}

#[tauri::command]
pub async fn friends_list(app: AppHandle) -> Result<Value, String> {
    off(move || call(&app, reqwest::Method::GET, "/friends", None)).await
}

/// `who`: a friend code or a name.
#[tauri::command]
pub async fn friends_request(who: String, app: AppHandle) -> Result<(), String> {
    let who = who.trim().to_string();
    if who.is_empty() || who.len() > 20 || !who.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err("Unknown player".into());
    }
    off(move || call(&app, reqwest::Method::POST, "/friends/request", Some(json!({ "who": who }))).map(|_| ())).await
}

pub(crate) fn valid_id(id: &str, len: usize) -> bool {
    id.len() == len && id.chars().all(|c| c.is_ascii_hexdigit())
}

#[tauri::command]
pub async fn friends_accept(id: String, app: AppHandle) -> Result<(), String> {
    if !valid_id(&id, 16) {
        return Err("Unknown player".into());
    }
    off(move || call(&app, reqwest::Method::POST, "/friends/accept", Some(json!({ "id": id }))).map(|_| ())).await
}

/// Decline, cancel or unfriend.
#[tauri::command]
pub async fn friends_remove(id: String, app: AppHandle) -> Result<(), String> {
    if !valid_id(&id, 16) {
        return Err("Unknown player".into());
    }
    off(move || call(&app, reqwest::Method::POST, "/friends/remove", Some(json!({ "id": id }))).map(|_| ())).await
}

#[tauri::command]
pub async fn shared_inbox(app: AppHandle) -> Result<Value, String> {
    off(move || call(&app, reqwest::Method::GET, "/inbox", None)).await
}

#[tauri::command]
pub async fn chats_list(app: AppHandle) -> Result<Value, String> {
    off(move || call(&app, reqwest::Method::GET, "/chats", None)).await
}

/// A conversation's messages after `after` (0: the latest 100); reading marks them read.
#[tauri::command]
pub async fn chat_messages(friend: String, after: u64, app: AppHandle) -> Result<Value, String> {
    if !valid_id(&friend, 16) {
        return Err("Unknown player".into());
    }
    off(move || call(&app, reqwest::Method::GET, &format!("/messages/{friend}?after={after}"), None)).await
}

#[tauri::command]
pub async fn chat_send(friend: String, text: String, app: AppHandle) -> Result<(), String> {
    if !valid_id(&friend, 16) {
        return Err("Unknown player".into());
    }
    let text = text.trim().to_string();
    if text.is_empty() || text.chars().count() > 2000 {
        return Err("Messages can be up to 2000 characters".into());
    }
    off(move || call(&app, reqwest::Method::POST, &format!("/messages/{friend}"), Some(json!({ "text": text }))).map(|_| ())).await
}

/// Every minute while the app runs: online for friends, and news (new clips, requests) for the page.
pub fn heartbeat(app: AppHandle) {
    std::thread::spawn(move || {
        // messages newer than this have been shown as a notification
        let mut since = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
        loop {
            if account(&app).is_some() {
                let playing = PLAYING.lock().ok().and_then(|p| p.clone());
                let hosting = HOSTING.lock().ok().and_then(|p| p.clone());
                let away = idle_secs() >= AWAY_AFTER;
                match call(&app, reqwest::Method::POST, "/heartbeat", Some(json!({ "playing": playing, "hosting": hosting, "since": since, "away": away }))) {
                    Ok(v) => {
                        for m in v["latest"].as_array().into_iter().flatten().rev() {
                            let at = m["created"].as_u64().unwrap_or(0);
                            if at > since {
                                since = at;
                                if v["dnd"] != true { notify_message(&app, m); }
                            }
                        }
                        if v["dnd"] != true {
                            for r in v["ringing"].as_array().into_iter().flatten() {
                                ring(&app, r);
                            }
                        }
                        let _ = app.emit("friends-news", v);
                    }
                    Err(e) => log::debug!("friends: {e}"),
                }
            }
            std::thread::sleep(Duration::from_secs(15));
        }
    });
}

// ---- voice calls: their own window, so a call goes on when the main window closes for a game ----

/// A friend calls: the call window opens ringing (not in a muted chat, a call turned down, or while in one).
fn ring(app: &AppHandle, r: &Value) {
    let (Some(id), Some(chat)) = (r["id"].as_str(), r["chat"].as_str()) else { return };
    let muted = MUTED.lock().is_ok_and(|l| l.iter().any(|x| x == chat));
    let declined = DECLINED.lock().is_ok_and(|l| l.iter().any(|x| x == id));
    if muted || declined || !valid_id(id, 16) || app.get_webview_window(CALL_WINDOW).is_some() {
        return;
    }
    open_call_window(app, id, true);
}

fn open_call_window(app: &AppHandle, id: &str, ringing: bool) {
    if let Some(w) = app.get_webview_window(CALL_WINDOW) {
        let _ = w.set_focus();
        return;
    }
    let url = format!("index.html#call={id}{}", if ringing { "&ring" } else { "" });
    let built = tauri::WebviewWindowBuilder::new(app, CALL_WINDOW, tauri::WebviewUrl::App(url.into()))
        .title("SOV call")
        .inner_size(380.0, 520.0)
        .min_inner_size(320.0, 360.0)
        .always_on_top(ringing)
        .focused(!ringing)
        .build();
    let w = match built {
        Ok(w) => w,
        Err(e) => return log::warn!("call: no window: {e}"),
    };
    let handle = app.clone();
    w.on_window_event(move |e| match e {
        // the main window may be gone for a game: closing this last one must not quit SOV
        tauri::WindowEvent::CloseRequested { .. } if handle.get_webview_window("main").is_none() => {
            crate::commands::HIDDEN.store(true, std::sync::atomic::Ordering::SeqCst);
        }
        // closing the window hangs up
        tauri::WindowEvent::Destroyed => {
            if let Some(id) = IN_CALL.lock().ok().and_then(|mut c| c.take()) {
                let app = handle.clone();
                std::thread::spawn(move || call(&app, reqwest::Method::POST, &format!("/call/{id}/leave"), None));
            }
        }
        _ => {}
    });
}

/// Starts (or joins the live) call in a chat (`scope` "d": chat = a friend, "g": a group), in its window.
#[tauri::command]
pub async fn call_start(scope: String, chat: String, app: AppHandle) -> Result<(), String> {
    chat_ok(&scope, &chat)?;
    if app.get_webview_window(CALL_WINDOW).is_some() {
        return Err("You're already in a call".into());
    }
    let v = off({
        let app = app.clone();
        move || call(&app, reqwest::Method::POST, "/call", Some(json!({ "scope": scope, "chat": chat })))
    })
    .await?;
    let id = v["id"].as_str().filter(|i| valid_id(i, 16)).ok_or("SOV's server failed")?.to_string();
    std::thread::spawn(move || open_call_window(&app, &id, false));
    Ok(())
}

/// For the call window: `action` "" (read), "join", "leave", "poll" (with my state) or "signal" (to, data).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn call_api(id: String, action: String, to: Option<String>, data: Option<String>, muted: Option<bool>, deafened: Option<bool>, speaking: Option<bool>, app: AppHandle) -> Result<Value, String> {
    if !valid_id(&id, 16) {
        return Err("No such call".into());
    }
    off(move || {
        let r = match action.as_str() {
            "" => call(&app, reqwest::Method::GET, &format!("/call/{id}"), None),
            // a poll carries what the others see of me: mic off, sound off, talking
            "poll" => call(&app, reqwest::Method::POST, &format!("/call/{id}/poll"), Some(json!({ "muted": muted, "deafened": deafened, "speaking": speaking }))),
            "join" | "leave" => call(&app, reqwest::Method::POST, &format!("/call/{id}/{action}"), None),
            "signal" => call(&app, reqwest::Method::POST, &format!("/call/{id}/signal"), Some(json!({ "to": to, "data": data }))),
            _ => return Err("Unknown action".into()),
        }?;
        if let Ok(mut c) = IN_CALL.lock() {
            match action.as_str() {
                "join" => *c = Some(id),
                "leave" => *c = None,
                _ => {}
            }
        }
        Ok(r)
    })
    .await
}

#[tauri::command]
pub fn call_focus(app: AppHandle) -> Result<(), String> {
    let w = app.get_webview_window(CALL_WINDOW).ok_or("Call ended")?;
    w.unminimize().and_then(|_| w.show()).and_then(|_| w.set_focus()).map_err(|e| e.to_string())
}

/// Closes the call window; `decline`: a ringing call that should not ring here again.
#[tauri::command]
pub fn call_close(id: String, decline: bool, app: AppHandle) {
    if decline {
        if let Ok(mut d) = DECLINED.lock() {
            d.push(id);
        }
    }
    std::thread::spawn(move || {
        let Some(w) = app.get_webview_window(CALL_WINDOW) else { return };
        // the main window may be gone for a game: closing the last window must not quit SOV
        if app.get_webview_window("main").is_none() {
            crate::commands::HIDDEN.store(true, std::sync::atomic::Ordering::SeqCst);
        }
        let _ = w.destroy();
    });
}

/// A new message while SOV isn't in front (or is closed for a game): a toast at the bottom right.
fn notify_message(app: &AppHandle, m: &Value) {
    let focused = app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false) && w.is_visible().unwrap_or(false));
    // do not disturb, or a muted chat: no toasts (the badge still counts them)
    let muted = m["chat"].as_str().is_some_and(|c| MUTED.lock().is_ok_and(|l| l.iter().any(|x| x == c)));
    if focused || muted || STATUS.lock().is_ok_and(|s| *s == "dnd") {
        return;
    }
    let who = match m["grp_name"].as_str() {
        Some(g) => format!("{} · {g}", m["sender"].as_str().unwrap_or("")),
        None => m["sender"].as_str().unwrap_or("").to_string(),
    };
    let text = match m["kind"].as_str() {
        Some("clip") => "🎬 Sent a clip".to_string(),
        Some("invite") => "🎮 Invited you to a server".to_string(),
        Some("chess") => "♟ Wants to play chess".to_string(),
        Some("lobby") => "🎮 Opened a game lobby".to_string(),
        _ => match m["body"].as_str().unwrap_or("") {
            b if b.starts_with("[gif:") && b.ends_with(']') => "🎞 Sent a GIF".to_string(),
            b => b.chars().take(120).collect(),
        },
    };
    crate::clips::toast_window(app, "msg-toast", &format!("index.html#msg-toast={}|{}", crate::clips::urlencode(&who), crate::clips::urlencode(&text)), 4500);
}

// ---- reactions, typing, play time ----

/// `scope`: "d" (chat = a friend's id) or "g" (chat = a group's id).
fn chat_ok(scope: &str, chat: &str) -> Result<(), String> {
    if matches!(scope, "d" | "g") && valid_id(chat, 16) { Ok(()) } else { Err("Unknown chat".into()) }
}

#[tauri::command]
pub async fn chat_react(scope: String, chat: String, msg: u64, emoji: String, app: AppHandle) -> Result<(), String> {
    chat_ok(&scope, &chat)?;
    off(move || call(&app, reqwest::Method::POST, "/react", Some(json!({ "scope": scope, "chat": chat, "msg": msg, "emoji": emoji }))).map(|_| ())).await
}

#[tauri::command]
pub async fn chat_typing(scope: String, chat: String, app: AppHandle) -> Result<(), String> {
    chat_ok(&scope, &chat)?;
    off(move || call(&app, reqwest::Method::POST, "/typing", Some(json!({ "scope": scope, "chat": chat }))).map(|_| ())).await
}

#[tauri::command]
pub async fn chat_state(scope: String, chat: String, app: AppHandle) -> Result<Value, String> {
    chat_ok(&scope, &chat)?;
    off(move || call(&app, reqwest::Method::GET, &format!("/chat-state?scope={scope}&chat={chat}"), None)).await
}

#[tauri::command]
pub async fn friends_leaderboard(app: AppHandle) -> Result<Value, String> {
    off(move || call(&app, reqwest::Method::GET, "/leaderboard", None)).await
}

#[tauri::command]
pub async fn friends_profile(id: String, app: AppHandle) -> Result<Value, String> {
    if !valid_id(&id, 16) {
        return Err("Unknown player".into());
    }
    off(move || call(&app, reqwest::Method::GET, &format!("/profile/{id}"), None)).await
}

// ---- groups, invites, chess ----

#[tauri::command]
pub async fn groups_list(app: AppHandle) -> Result<Value, String> {
    off(move || call(&app, reqwest::Method::GET, "/groups", None)).await
}

#[tauri::command]
pub async fn group_create(name: String, members: Vec<String>, app: AppHandle) -> Result<Value, String> {
    if members.iter().any(|m| !valid_id(m, 16)) {
        return Err("Unknown player".into());
    }
    off(move || call(&app, reqwest::Method::POST, "/groups", Some(json!({ "name": name.trim(), "members": members })))).await
}

#[tauri::command]
pub async fn group_messages(id: String, after: u64, app: AppHandle) -> Result<Value, String> {
    if !valid_id(&id, 16) {
        return Err("Unknown group".into());
    }
    off(move || call(&app, reqwest::Method::GET, &format!("/groups/{id}/messages?after={after}"), None)).await
}

/// `to`: a friend id or a group id; `group` says which. A text or an invite.
#[tauri::command]
pub async fn message_send(to: String, group: bool, text: Option<String>, invite: Option<Value>, mcsync: Option<String>, reply_to: Option<u64>, app: AppHandle) -> Result<(), String> {
    if !valid_id(&to, 16) {
        return Err("Unknown player".into());
    }
    // a shared Minecraft profile goes as its id; the server checks it's mine
    if let Some(m) = mcsync {
        if !valid_id(&m, 16) {
            return Err("Unknown profile".into());
        }
        let path = if group { format!("/groups/{to}/messages") } else { format!("/messages/{to}") };
        return off(move || call(&app, reqwest::Method::POST, &path, Some(json!({ "mcsync": m, "reply_to": reply_to }))).map(|_| ())).await;
    }
    let body = match (text, invite) {
        (_, Some(i)) => json!({ "invite": i, "reply_to": reply_to }),
        (Some(t), None) if !t.trim().is_empty() && t.chars().count() <= 2000 => json!({ "text": t.trim(), "reply_to": reply_to }),
        _ => return Err("Messages can be up to 2000 characters".into()),
    };
    let path = if group { format!("/groups/{to}/messages") } else { format!("/messages/{to}") };
    off(move || call(&app, reqwest::Method::POST, &path, Some(body)).map(|_| ())).await
}

#[tauri::command]
pub async fn group_leave(id: String, app: AppHandle) -> Result<(), String> {
    if !valid_id(&id, 16) {
        return Err("Unknown group".into());
    }
    off(move || call(&app, reqwest::Method::POST, &format!("/groups/{id}/leave"), None).map(|_| ())).await
}

#[tauri::command]
pub async fn group_add(id: String, friend: String, app: AppHandle) -> Result<(), String> {
    if !valid_id(&id, 16) || !valid_id(&friend, 16) {
        return Err("Unknown player".into());
    }
    off(move || call(&app, reqwest::Method::POST, &format!("/groups/{id}/add"), Some(json!({ "id": friend }))).map(|_| ())).await
}

/// What this PC hosts right now, to invite friends with.
#[tauri::command]
pub fn friends_hosting() -> Option<Value> {
    HOSTING.lock().ok().and_then(|h| h.clone())
}

#[tauri::command]
pub async fn chess_new(friend: String, clock: Option<String>, app: AppHandle) -> Result<Value, String> {
    if !valid_id(&friend, 16) {
        return Err("Unknown player".into());
    }
    off(move || call(&app, reqwest::Method::POST, "/chess", Some(json!({ "friend": friend, "clock": clock.as_deref().unwrap_or("none") })))).await
}

/// `action`: "" (read), "accept", "move" (ply, uci) or "end" (winner, reason).
#[tauri::command]
pub async fn chess_game(id: String, action: String, ply: Option<u32>, uci: Option<String>, winner: Option<String>, reason: Option<String>, app: AppHandle) -> Result<Value, String> {
    if !valid_id(&id, 16) {
        return Err("No such game".into());
    }
    off(move || match action.as_str() {
        "" => call(&app, reqwest::Method::GET, &format!("/chess/{id}"), None),
        "accept" => call(&app, reqwest::Method::POST, &format!("/chess/{id}/accept"), None),
        "move" => call(&app, reqwest::Method::POST, &format!("/chess/{id}/move"), Some(json!({ "ply": ply, "uci": uci }))),
        "end" => call(&app, reqwest::Method::POST, &format!("/chess/{id}/end"), Some(json!({ "winner": winner, "reason": reason }))),
        _ => Err("Unknown action".into()),
    })
    .await
}

/// Opens a lobby for `game` in a chat (`scope` "d": chat = a friend, "g": a group).
#[tauri::command]
pub async fn lobby_new(scope: String, chat: String, game: String, app: AppHandle) -> Result<Value, String> {
    chat_ok(&scope, &chat)?;
    off(move || call(&app, reqwest::Method::POST, "/lobby", Some(json!({ "scope": scope, "chat": chat, "game": game })))).await
}

/// `action`: "" (read), "join", "leave", "start", "close", "ready" or "unready".
#[tauri::command]
pub async fn lobby(id: String, action: String, app: AppHandle) -> Result<Value, String> {
    if !valid_id(&id, 16) {
        return Err("No such lobby".into());
    }
    off(move || match action.as_str() {
        "" => call(&app, reqwest::Method::GET, &format!("/lobby/{id}"), None),
        "join" | "leave" | "start" | "close" => call(&app, reqwest::Method::POST, &format!("/lobby/{id}/{action}"), None),
        "ready" | "unready" => call(&app, reqwest::Method::POST, &format!("/lobby/{id}/ready"), Some(json!({ "ready": action == "ready" }))),
        _ => Err("Unknown action".into()),
    })
    .await
}

/// The clip's length in seconds, from ffmpeg's "Duration: 00:01:02.50".
fn duration(ffmpeg_stderr: &str) -> Option<f64> {
    let d = ffmpeg_stderr.split("Duration: ").nth(1)?.split(',').next()?;
    let p: Vec<f64> = d.trim().split(':').map(|x| x.parse().ok()).collect::<Option<_>>()?;
    (p.len() == 3).then(|| p[0] * 3600.0 + p[1] * 60.0 + p[2])
}

/// The video bitrate (kbit/s) that fits `secs` into the upload limit with 128 kbit/s sound;
/// None when it would be too low to watch.
fn fit_kbps(secs: f64) -> Option<u32> {
    let total = (MAX_UPLOAD as f64 * 8.0 * 0.92) / secs / 1000.0; // 8% for the container
    let video = (total - 128.0).min(6000.0);
    (video >= 400.0).then_some(video as u32)
}

/// A file small enough to share: the clip itself, or a 720p copy re-encoded to fit.
fn shareable(app: &AppHandle, path: &Path) -> Result<(PathBuf, bool), String> {
    let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size <= MAX_UPLOAD {
        return Ok((path.to_path_buf(), false));
    }
    let exe = crate::clips::ffmpeg_exe(app)?;
    let probe = crate::clips::command(&exe).arg("-hide_banner").arg("-i").arg(path).output().map_err(|e| e.to_string())?;
    let secs = duration(&String::from_utf8_lossy(&probe.stderr)).ok_or("Could not read the clip")?;
    let kbps = fit_kbps(secs).ok_or("This clip is too long to share; save a shorter one")?;
    let out = std::env::temp_dir().join(format!("sov-share-{}.mp4", std::process::id()));
    let _ = app.emit("share-progress", json!({ "step": "compress" }));
    let ok = crate::clips::command(&exe)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-i"])
        .arg(path)
        .args(["-vf", "scale=-2:'min(720,ih)'", "-c:v", "libx264", "-preset", "veryfast", "-b:v", &format!("{kbps}k"), "-maxrate", &format!("{kbps}k"), "-bufsize", &format!("{}k", kbps * 2)])
        .args(["-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"])
        .arg(&out)
        .status()
        .map_err(|e| e.to_string())?
        .success();
    if !ok || std::fs::metadata(&out).map(|m| m.len()).unwrap_or(u64::MAX) > MAX_UPLOAD {
        let _ = std::fs::remove_file(&out);
        return Err("The clip could not be made small enough to share".into());
    }
    Ok((out, true))
}

/// Counts what has been read, for the upload's progress.
struct Counting<R> {
    inner: R,
    done: u64,
    total: u64,
    app: AppHandle,
    last: u64,
}
impl<R: Read> Read for Counting<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.done += n as u64;
        if self.done - self.last >= 512 * 1024 || self.done == self.total {
            self.last = self.done;
            let _ = self.app.emit("share-progress", json!({ "step": "upload", "done": self.done, "total": self.total }));
        }
        Ok(n)
    }
}

/// Sends a saved clip to friends (ids from the friends list).
#[tauri::command]
pub async fn clip_share(path: String, to: Vec<String>, group: Option<String>, app: AppHandle) -> Result<(), String> {
    if group.as_deref().is_some_and(|g| !valid_id(g, 16)) || (group.is_none() && to.is_empty()) || to.iter().any(|id| !valid_id(id, 16)) {
        return Err("Pick who gets it".into());
    }
    let clip = crate::clips::clip_path(&app, &path)?;
    off(move || {
        let (file, temp) = shareable(&app, &clip)?;
        let r = (|| {
            let size = std::fs::metadata(&file).map_err(|e| e.to_string())?.len();
            let name = clip.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Clip".into());
            let made = call(&app, reqwest::Method::POST, "/clips", Some(json!({ "name": name, "size": size, "to": to, "group": group })))?;
            let id = made["id"].as_str().ok_or("SOV's server failed")?.to_string();
            let a = account(&app).ok_or("Pick a name on the Friends page first")?;
            let body = Counting { inner: std::fs::File::open(&file).map_err(|e| e.to_string())?, done: 0, total: size, app: app.clone(), last: 0 };
            let r = http(30 * 60)?
                .put(format!("{}/clips/{id}", server()))
                .bearer_auth(format!("{}.{}", a.id, a.token))
                .body(reqwest::blocking::Body::sized(body, size))
                .send()
                .map_err(|_| "The upload was cut off".to_string())?;
            answer(r).map(|_| ())
        })();
        if temp {
            let _ = std::fs::remove_file(&file);
        }
        r
    })
    .await
}

/// Saves a shared clip into the clips folder ("<sender> - <name>.mp4"); returns its path. One
/// already saved (same name and size) is reused, so watching it again doesn't download it again.
#[tauri::command]
pub async fn shared_download(id: String, name: String, sender: String, size: Option<u64>, app: AppHandle) -> Result<String, String> {
    if !valid_id(&id, 24) {
        return Err("This clip is gone".into());
    }
    off(move || {
        let dir = crate::clips::out_dir(&app, &crate::clips::settings(&app)?)?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let base = crate::clips::file_name(&format!("{sender} - {name}"));
        let have = dir.join(format!("{base}.mp4"));
        if size.is_some_and(|s| std::fs::metadata(&have).is_ok_and(|m| m.len() == s)) {
            return Ok(have.to_string_lossy().into_owned());
        }
        let a = account(&app).ok_or("Pick a name on the Friends page first")?;
        let mut r = http(30 * 60)?
            .get(format!("{}/clips/{id}", server()))
            .bearer_auth(format!("{}.{}", a.id, a.token))
            .send()
            .map_err(|_| "SOV's server can't be reached".to_string())?;
        if !r.status().is_success() {
            return answer(r).map(|_| String::new());
        }
        let mut out = dir.join(format!("{base}.mp4"));
        let mut n = 2;
        while out.exists() {
            out = dir.join(format!("{base} ({n}).mp4"));
            n += 1;
        }
        let part = out.with_extension("part");
        let mut f = std::fs::File::create(&part).map_err(|e| e.to_string())?;
        if let Err(e) = r.copy_to(&mut f) {
            let _ = std::fs::remove_file(&part);
            return Err(format!("The download was cut off: {e}"));
        }
        drop(f);
        std::fs::rename(&part, &out).map_err(|e| e.to_string())?;
        let p = out.to_string_lossy().into_owned();
        let _ = app.emit("clip-saved", &p);
        Ok(p)
    })
    .await
}

/// Removes a shared clip from my list (or, if I sent it, for everyone).
#[tauri::command]
pub async fn shared_delete(id: String, app: AppHandle) -> Result<(), String> {
    if !valid_id(&id, 24) {
        return Err("This clip is gone".into());
    }
    off(move || call(&app, reqwest::Method::DELETE, &format!("/clips/{id}"), None).map(|_| ())).await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The app's own requests against a running `wrangler dev`:
    /// `SOV_SERVER=http://127.0.0.1:8787 cargo test -p aurum-app live_friends -- --ignored`
    #[test]
    #[ignore]
    fn live_friends() {
        let reg = |n: &str| -> Account {
            let name = format!("{n}{}", std::process::id() % 100000);
            serde_json::from_value(answer(http(20).unwrap().post(format!("{}/register", server())).json(&json!({ "name": name })).send().unwrap()).unwrap()).unwrap()
        };
        let (a, b) = (reg("rsa"), reg("rsb"));
        let go = |who: &Account, m: reqwest::Method, path: &str, body: Value| {
            answer(http(20).unwrap().request(m, format!("{}{path}", server())).bearer_auth(format!("{}.{}", who.id, who.token)).json(&body).send().unwrap())
        };
        go(&a, reqwest::Method::POST, "/friends/request", json!({ "who": b.code })).unwrap();
        go(&b, reqwest::Method::POST, "/friends/accept", json!({ "id": a.id })).unwrap();
        let f = std::env::temp_dir().join("sov-live-share.mp4");
        std::fs::write(&f, vec![7u8; 300_000]).unwrap();
        let made = go(&a, reqwest::Method::POST, "/clips", json!({ "name": "Live", "size": 300_000, "to": [b.id] })).unwrap();
        let id = made["id"].as_str().unwrap();
        let put = http(60).unwrap().put(format!("{}/clips/{id}", server())).bearer_auth(format!("{}.{}", a.id, a.token))
            .body(reqwest::blocking::Body::sized(std::fs::File::open(&f).unwrap(), 300_000)).send().unwrap();
        answer(put).unwrap();
        let got = http(60).unwrap().get(format!("{}/clips/{id}", server())).bearer_auth(format!("{}.{}", b.id, b.token)).send().unwrap().bytes().unwrap();
        assert_eq!(got.len(), 300_000);
        assert!(got.iter().all(|x| *x == 7));
    }

    #[test]
    fn long_clips_get_a_bitrate_that_fits() {
        assert_eq!(duration("  Duration: 00:01:30.50, start: 0.0"), Some(90.5));
        assert_eq!(duration("no duration"), None);
        assert_eq!(fit_kbps(30.0), Some(6000)); // short: capped quality
        let k = fit_kbps(600.0).unwrap(); // 10 min still fits
        assert!(((k as f64 + 128.0) * 600.0 / 8.0 * 1000.0) < MAX_UPLOAD as f64);
        assert_eq!(fit_kbps(3600.0), None); // an hour would be unwatchable
        assert!(valid_id("0123456789abcdef", 16) && !valid_id("0123456789abcdeg", 16) && !valid_id("../x", 16));
    }
}

#[tauri::command]
pub async fn friends_email(app: AppHandle, action: String, purpose: String, email: String, password: String, pin: String, name: String) -> Result<(), String> {
    off(move || {
        if action == "logout" {
            // Never strand a device-only identity.
            if call(&app, reqwest::Method::GET, "/me", None)?["linked"] != true { return Err("Link your email first".into()); }
            return std::fs::remove_file(file(&app)?).map_err(|e| e.to_string());
        }
        if !matches!(action.as_str(), "send" | "finish") { return Err("Invalid request".into()); }
        let email = email.trim().to_ascii_lowercase();
        if email.len() > 254 { return Err("Invalid email".into()); }
        let mut body = json!({"purpose":purpose,"email":email,"name":name.trim(),"pin":pin.trim()});
        if action == "finish" {
            use sha2::{Digest, Sha256};
            if !(12..=128).contains(&password.chars().count()) { return Err("Use 12–128 characters".into()); }
            let mut out = [0; 32];
            let salt = Sha256::digest(format!("sov-email-v1:{email}"));
            argon2::Argon2::default().hash_password_into(password.as_bytes(), &salt, &mut out).map_err(|_| "Password error")?;
            body["secret"] = json!(out.iter().map(|b| format!("{b:02x}")).collect::<String>());
        }
        let path = format!("/auth/{action}");
        if purpose == "link" {
            call(&app, reqwest::Method::POST, &path, Some(body))?;
        } else {
            let v = answer(http(20)?.post(format!("{}{path}", server())).json(&body).send().map_err(unreachable)?)?;
            if action == "finish" {
                let a: Account = serde_json::from_value(v).map_err(|_| "Invalid account")?;
                aurum_library::write_atomic(&file(&app)?, &serde_json::to_vec(&a).map_err(|_| "Invalid account")?).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }).await
}

// ---- SOV Party ----

/// What a party action sends to the server, checked here first: a code is 8 letters or digits,
/// an id 16 hex digits, privacy one of three.
pub fn party_request(action: &str, code: Option<&str>, id: Option<&str>, privacy: Option<&str>, new_code: Option<bool>) -> Result<(reqwest::Method, &'static str, Option<Value>), String> {
    let id_ok = |id: Option<&str>| id.filter(|i| valid_id(i, 16)).map(str::to_string).ok_or_else(|| "Unknown person or party".to_string());
    let privacy_ok = |p: Option<&str>| match p {
        None => Ok(None),
        Some(p @ ("open" | "friends" | "invite")) => Ok(Some(p.to_string())),
        Some(_) => Err("Unknown privacy".to_string()),
    };
    use reqwest::Method as M;
    Ok(match action {
        "" => (M::GET, "/party", None),
        "create" => (M::POST, "/party", Some(json!({ "privacy": privacy_ok(privacy)?.unwrap_or_else(|| "friends".into()) }))),
        "join" => {
            let c = code.map(str::trim).filter(|c| c.len() == 8 && c.chars().all(|x| x.is_ascii_alphanumeric())).ok_or("That party code doesn't look right")?;
            (M::POST, "/party/join", Some(json!({ "code": c.to_ascii_uppercase() })))
        }
        "accept" => (M::POST, "/party/accept", Some(json!({ "party": id_ok(id)? }))),
        "decline" => (M::POST, "/party/decline", Some(json!({ "party": id_ok(id)? }))),
        "invite" => (M::POST, "/party/invite", Some(json!({ "id": id_ok(id)? }))),
        "kick" => (M::POST, "/party/kick", Some(json!({ "id": id_ok(id)? }))),
        "leader" => (M::POST, "/party/leader", Some(json!({ "id": id_ok(id)? }))),
        "settings" => (M::POST, "/party/settings", Some(json!({ "privacy": privacy_ok(privacy)?, "new_code": new_code == Some(true) }))),
        "leave" => (M::POST, "/party/leave", None),
        "disband" => (M::POST, "/party/disband", None),
        _ => return Err("Unknown action".into()),
    })
}

/// SOV Party: `action` "" reads my party and invites; the rest change it. Every answer is the new state.
#[tauri::command]
pub async fn party(action: String, code: Option<String>, id: Option<String>, privacy: Option<String>, new_code: Option<bool>, app: AppHandle) -> Result<Value, String> {
    let (method, path, body) = party_request(&action, code.as_deref(), id.as_deref(), privacy.as_deref(), new_code)?;
    off(move || call(&app, method, path, body)).await
}

#[cfg(test)]
mod party_tests {
    use super::*;

    #[test]
    fn party_actions_are_checked_before_they_leave_the_pc() {
        let (m, p, b) = party_request("join", Some(" ab12cd34 "), None, None, None).unwrap();
        assert_eq!((m, p), (reqwest::Method::POST, "/party/join"));
        assert_eq!(b.unwrap()["code"], "AB12CD34");
        assert!(party_request("join", Some("ab12"), None, None, None).is_err());
        assert!(party_request("join", Some("ab12cd3!"), None, None, None).is_err());
        assert!(party_request("kick", Some("x"), Some("../../me"), None, None).is_err());
        assert!(party_request("kick", None, Some("0123456789abcdef"), None, None).is_ok());
        assert!(party_request("settings", None, None, Some("everyone"), None).is_err());
        let (_, _, b) = party_request("settings", None, None, Some("invite"), Some(true)).unwrap();
        assert_eq!(b.unwrap(), json!({ "privacy": "invite", "new_code": true }));
        let (_, _, b) = party_request("create", None, None, None, None).unwrap();
        assert_eq!(b.unwrap()["privacy"], "friends");
        assert_eq!(party_request("", None, None, None, None).unwrap().0, reqwest::Method::GET);
        assert!(party_request("delete_everything", None, None, None, None).is_err());
    }
}
