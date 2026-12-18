//! "What should we play?" for a SOV Party: sharing the names of installed games (opt-in), and the
//! party's vote or wheel. Only names leave the PC: no paths, playtime or store accounts.
use crate::commands::SharedState;
use crate::friends::{call, http, off};
use aurum_party::{poll_request, share_list, steam_multiplayer, MpCache};
use serde_json::{json, Value};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

/// How long a share may spend asking the Steam store whether games are multiplayer.
const LOOKUP_TIME: Duration = Duration::from_secs(20);

fn unix() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Turns sharing on (sending this PC's list again) or off (the server forgets the list).
#[tauri::command]
pub async fn games_share(share: bool, app: AppHandle) -> Result<Value, String> {
    if !share {
        return off(move || call(&app, reqwest::Method::POST, "/me/games", Some(json!({ "share": false })))).await;
    }
    let (games, cache_path) = {
        let s = app.state::<SharedState>();
        let s = s.lock().map_err(|e| e.to_string())?;
        let hidden: Vec<&str> = s.store.hidden.iter().map(|h| h.id.0.as_str()).collect();
        let games: Vec<(String, String)> = s.games.iter().filter(|g| !hidden.contains(&g.id.0.as_str())).map(|g| (g.id.0.clone(), g.name.clone())).collect();
        (games, s.data_dir.join("multiplayer.json"))
    };
    off(move || {
        let mut cache = MpCache::load(&cache_path);
        let client = http(5)?;
        let deadline = Instant::now() + LOOKUP_TIME;
        let list = share_list(&games, &mut cache, unix(), |appid| {
            if Instant::now() > deadline {
                return None;
            }
            let url = format!("https://store.steampowered.com/api/appdetails?appids={appid}&filters=categories");
            let text = client.get(url).send().ok()?.error_for_status().ok()?.text().ok()?;
            Some(steam_multiplayer(&text, appid))
        });
        let _ = aurum_library::write_atomic(&cache_path, &cache.to_json());
        let games: Vec<Value> = list.iter().map(|g| json!({ "key": g.key, "name": g.name, "mp": g.mp })).collect();
        call(&app, reqwest::Method::POST, "/me/games", Some(json!({ "share": true, "games": games })))
    })
    .await
}

/// What the party's sharers have, with counts.
#[tauri::command]
pub async fn party_games(app: AppHandle) -> Result<Value, String> {
    off(move || call(&app, reqwest::Method::GET, "/party/games", None)).await
}

/// Starts, answers or stops the party's poll; answers with the party as it is now.
#[tauri::command]
pub async fn party_poll(action: String, kind: Option<String>, options: Option<Vec<String>>, seconds: Option<u32>, option: Option<String>, app: AppHandle) -> Result<Value, String> {
    let (path, body) = poll_request(&action, kind.as_deref(), options.as_deref(), seconds, option.as_deref())?;
    off(move || call(&app, reqwest::Method::POST, path, Some(body))).await
}
