//! "What should we play?": the parts that need no network or Windows, so they are tested anywhere.
//!
//! - [`title_key`] boils a game's name down so the Steam copy and the Epic copy of one game match.
//! - [`steam_multiplayer`] reads the Steam store's categories for a game.
//! - [`MpCache`] remembers those answers, so a library isn't looked up again every time.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;

/// Words a store puts after a game's name that don't make it another game.
const EDITIONS: &[&str] = &[
    "game of the year edition",
    "game of the year",
    "goty edition",
    "goty",
    "definitive edition",
    "complete edition",
    "deluxe edition",
    "ultimate edition",
    "gold edition",
    "standard edition",
    "enhanced edition",
    "anniversary edition",
    "digital deluxe edition",
    "digital edition",
    "premium edition",
    "for windows 10",
    "for windows",
    "windows 10 edition",
    "windows edition",
    "pc edition",
    "steam edition",
    "epic edition",
];

/// Latin letters with marks, as their plain letter, so "Pokémon" and "Pokemon" match.
fn plain(c: char) -> Option<&'static str> {
    Some(match c {
        'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' => "a",
        'æ' => "ae",
        'ç' | 'č' | 'ć' => "c",
        'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ę' => "e",
        'ì' | 'í' | 'î' | 'ï' | 'ı' | 'ī' => "i",
        'ñ' | 'ń' => "n",
        'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' => "o",
        'œ' => "oe",
        'ù' | 'ú' | 'û' | 'ü' | 'ū' => "u",
        'ý' | 'ÿ' => "y",
        'ş' | 'š' | 'ś' => "s",
        'ğ' => "g",
        'ž' | 'ź' | 'ż' => "z",
        'ł' => "l",
        'ß' => "ss",
        'đ' | 'ð' => "d",
        'þ' => "th",
        _ => return None,
    })
}

/// The name as words of a–z and 0–9 with store noise taken off: "The Witcher® 3: Wild Hunt – GOTY Edition"
/// and "The Witcher 3: Wild Hunt" both give "witcher 3 wild hunt". `None` when nothing is left (a name in
/// a script with no Latin letters), so it isn't shared under an empty key. At most 80 characters.
pub fn title_key(name: &str) -> Option<String> {
    let mut s = String::with_capacity(name.len());
    for c in name.chars().flat_map(char::to_lowercase) {
        match c {
            '™' | '®' | '©' => {}
            '&' | '+' => s.push_str(" and "),
            // "Assassin's Creed": the apostrophe joins, it doesn't split
            '\'' | '’' | '`' => {}
            c if c.is_ascii_alphanumeric() => s.push(c),
            c => match plain(c) {
                Some(p) => s.push_str(p),
                None => s.push(' '),
            },
        }
    }
    let mut words: Vec<&str> = s.split_whitespace().collect();
    // editions can stack ("Deluxe Edition" after "GOTY"): take them off from the end until none is left
    loop {
        let joined = words.join(" ");
        let Some(cut) = EDITIONS.iter().find(|e| joined.ends_with(*e) && (joined.len() == e.len() || joined.as_bytes()[joined.len() - e.len() - 1] == b' ')) else { break };
        let keep = cut.split(' ').count();
        if keep >= words.len() {
            break; // a game called just "Goty" stays itself
        }
        words.truncate(words.len() - keep);
    }
    if words.len() > 1 && words[0] == "the" {
        words.remove(0);
    }
    let mut key = words.join(" ");
    if key.len() > 80 {
        key.truncate(80);
        key = key.trim_end().to_string();
    }
    (!key.is_empty()).then_some(key)
}

/// Steam store category ids that mean people play together: multi-player, co-op, cross-platform
/// multiplayer, shared or split screen, online and LAN PvP or co-op, MMO.
const STEAM_TOGETHER: &[u64] = &[1, 9, 20, 24, 27, 36, 37, 38, 39, 44, 47, 48, 49];

/// From `store.steampowered.com/api/appdetails?appids=ID&filters=categories`: `Some(true)` for a game
/// played together, `Some(false)` when the store lists categories and none of them is, `None` when the
/// answer says nothing (unknown app, region lock, no categories).
pub fn steam_multiplayer(json: &str, appid: &str) -> Option<bool> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    let app = v.get(appid)?;
    if app.get("success")?.as_bool() != Some(true) {
        return None;
    }
    let cats = app.get("data")?.get("categories")?.as_array()?;
    if cats.is_empty() {
        return None;
    }
    Some(cats.iter().filter_map(|c| c.get("id")?.as_u64()).any(|id| STEAM_TOGETHER.contains(&id)))
}

/// What a store alone tells: Minecraft, Roblox and Riot's games are all played together.
pub fn source_multiplayer(source: &str) -> Option<bool> {
    matches!(source, "minecraft" | "roblox" | "riot").then_some(true)
}

/// Remembered multiplayer answers by game id ("steam:105600"), with when they were looked up.
#[derive(Default, Serialize, Deserialize, Debug, PartialEq)]
pub struct MpCache {
    #[serde(default)]
    entries: HashMap<String, (Option<bool>, u64)>,
}

/// A known answer is kept for 90 days; an unknown one is asked again after a week.
const KNOWN_FOR: u64 = 90 * 86_400;
const UNKNOWN_FOR: u64 = 7 * 86_400;

impl MpCache {
    pub fn load(path: &Path) -> Self {
        std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    pub fn to_json(&self) -> Vec<u8> {
        serde_json::to_vec(self).unwrap_or_default()
    }
    /// `Some(answer)` while it's fresh enough to use; `None` means look it up.
    pub fn get(&self, id: &str, now: u64) -> Option<Option<bool>> {
        let (mp, at) = *self.entries.get(id)?;
        let life = if mp.is_some() { KNOWN_FOR } else { UNKNOWN_FOR };
        (now.saturating_sub(at) < life).then_some(mp)
    }
    pub fn put(&mut self, id: &str, mp: Option<bool>, now: u64) {
        self.entries.insert(id.to_string(), (mp, now));
    }
}

/// Steam store lookups per share: the store answers a few hundred a few minutes, and the rest wait for next time.
pub const LOOKUPS: usize = 40;

/// One game as it is shared: its matching key, its name here and whether it's played together.
#[derive(Debug, PartialEq)]
pub struct Shared {
    pub key: String,
    pub name: String,
    pub mp: Option<bool>,
}

/// The list to share from (game id, name): one row per key, multiplayer from the store or the cache.
/// `lookup` asks the Steam store for an app id; it is called for at most `LOOKUPS` games.
pub fn share_list(games: &[(String, String)], cache: &mut MpCache, now: u64, mut lookup: impl FnMut(&str) -> Option<Option<bool>>) -> Vec<Shared> {
    let mut out: Vec<Shared> = Vec::new();
    let mut asked = 0;
    for (id, name) in games {
        let Some(key) = title_key(name) else { continue };
        let (source, rest) = id.split_once(':').unwrap_or((id.as_str(), ""));
        let mp = source_multiplayer(source).or_else(|| match cache.get(id, now) {
            Some(known) => known,
            None if source == "steam" && rest.chars().all(|c| c.is_ascii_digit()) && !rest.is_empty() && asked < LOOKUPS => {
                asked += 1;
                // None from `lookup`: the store couldn't be asked now, so nothing is remembered
                lookup(rest).and_then(|answer| {
                    cache.put(id, answer, now);
                    answer
                })
            }
            None => None,
        });
        match out.iter_mut().find(|s| s.key == key) {
            // the same game on two stores: one row, multiplayer if either copy says so
            Some(s) => s.mp = if s.mp == Some(true) || mp == Some(true) { Some(true) } else { s.mp.or(mp) },
            None => out.push(Shared { key, name: name.trim().chars().take(100).collect(), mp }),
        }
    }
    out.truncate(2000);
    out
}

/// The checked request for a poll action: "start" (the leader: a vote or a wheel), "vote", "cancel".
pub fn poll_request(action: &str, kind: Option<&str>, options: Option<&[String]>, seconds: Option<u32>, option: Option<&str>) -> Result<(&'static str, Value), String> {
    let key_ok = |k: &str| title_key(k).as_deref() == Some(k);
    match action {
        "start" => {
            let kind = kind.filter(|k| *k == "vote" || *k == "wheel").ok_or("A vote or a wheel?")?;
            let options = options.unwrap_or_default();
            if !(2..=12).contains(&options.len()) || !options.iter().all(|o| key_ok(o)) {
                return Err("Pick 2–12 games".into());
            }
            let seconds = seconds.unwrap_or(30);
            if kind == "vote" && !(10..=120).contains(&seconds) {
                return Err("A vote lasts 10–120 seconds".into());
            }
            Ok(("/party/poll", json!({ "kind": kind, "options": options, "seconds": seconds })))
        }
        "vote" => {
            let option = option.filter(|o| key_ok(o)).ok_or("That game isn't in the vote")?;
            Ok(("/party/poll/vote", json!({ "option": option })))
        }
        "cancel" => Ok(("/party/poll/cancel", json!({}))),
        _ => Err("Unknown action".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_game_from_two_stores_gets_one_key() {
        let k = title_key("The Witcher 3: Wild Hunt").unwrap();
        assert_eq!(k, "witcher 3 wild hunt");
        for name in ["The Witcher® 3: Wild Hunt", "The Witcher 3: Wild Hunt - Game of the Year Edition", "THE WITCHER 3: WILD HUNT – Complete Edition", "The Witcher 3 Wild Hunt GOTY"] {
            assert_eq!(title_key(name).as_deref(), Some(k.as_str()), "{name}");
        }
        assert_eq!(title_key("Tom Clancy's Rainbow Six® Siege").as_deref(), Some("tom clancys rainbow six siege"));
        assert_eq!(title_key("Tom Clancy’s Rainbow Six Siege Deluxe Edition").as_deref(), Some("tom clancys rainbow six siege"));
        assert_eq!(title_key("Pokémon™ Legends").as_deref(), Some("pokemon legends"));
        assert_eq!(title_key("Minecraft for Windows").as_deref(), Some("minecraft"));
        assert_eq!(title_key("Ori & the Blind Forest").as_deref(), title_key("Ori and the Blind Forest").as_deref());
        assert_eq!(title_key("Çay Simülatörü").as_deref(), Some("cay simulatoru"));
    }

    #[test]
    fn different_games_stay_different() {
        assert_ne!(title_key("Portal"), title_key("Portal 2"));
        assert_ne!(title_key("Doom"), title_key("Doom Eternal"));
        assert_ne!(title_key("Halo: The Master Chief Collection"), title_key("Halo Infinite"));
        // "The" is only dropped in front of more words, and an edition word that is the whole name stays
        assert_eq!(title_key("The").as_deref(), Some("the"));
        assert_eq!(title_key("Goty").as_deref(), Some("goty"));
        assert_eq!(title_key("Edition Wars Deluxe Edition").as_deref(), Some("edition wars"));
        // the key always fits what the server takes: a–z, 0–9, single spaces, 80 characters
        for name in ["  Valheim  ", "Half-Life: Alyx", "F.E.A.R.", "NieR:Automata™", &"Long ".repeat(40)] {
            let k = title_key(name).unwrap();
            assert!(k.len() <= 80 && !k.starts_with(' ') && !k.ends_with(' ') && !k.contains("  "), "{k:?}");
            assert!(k.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == ' '), "{k:?}");
        }
        assert_eq!(title_key("原神"), None);
        assert_eq!(title_key("™®"), None);
    }

    #[test]
    fn steam_categories_say_whether_people_play_together() {
        let mp = r#"{"892970":{"success":true,"data":{"categories":[{"id":2,"description":"Single-player"},{"id":1,"description":"Multi-player"},{"id":9,"description":"Co-op"}]}}}"#;
        assert_eq!(steam_multiplayer(mp, "892970"), Some(true));
        let sp = r#"{"292030":{"success":true,"data":{"categories":[{"id":2},{"id":22},{"id":28}]}}}"#;
        assert_eq!(steam_multiplayer(sp, "292030"), Some(false));
        assert_eq!(steam_multiplayer(r#"{"1":{"success":false}}"#, "1"), None);
        assert_eq!(steam_multiplayer(r#"{"1":{"success":true,"data":{}}}"#, "1"), None);
        assert_eq!(steam_multiplayer(r#"{"1":{"success":true,"data":{"categories":[]}}}"#, "1"), None);
        assert_eq!(steam_multiplayer("<html>", "1"), None);
        assert_eq!(steam_multiplayer(mp, "1"), None, "another app's answer doesn't count");
        assert_eq!(source_multiplayer("minecraft"), Some(true));
        assert_eq!(source_multiplayer("steam"), None);
    }

    #[test]
    fn cache_keeps_known_answers_longer_than_unknown_ones() {
        let mut c = MpCache::default();
        c.put("steam:1", Some(true), 1000);
        c.put("steam:2", None, 1000);
        assert_eq!(c.get("steam:1", 1000 + 30 * 86_400), Some(Some(true)));
        assert_eq!(c.get("steam:2", 1000 + 86_400), Some(None));
        assert_eq!(c.get("steam:2", 1000 + 8 * 86_400), None, "unknown: ask again after a week");
        assert_eq!(c.get("steam:1", 1000 + 91 * 86_400), None);
        assert_eq!(c.get("steam:3", 1000), None);
        let dir = std::env::temp_dir().join(format!("aurum-party-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("mp.json");
        std::fs::write(&f, c.to_json()).unwrap();
        assert_eq!(MpCache::load(&f), c);
        std::fs::write(&f, b"not json").unwrap();
        assert_eq!(MpCache::load(&f), MpCache::default(), "a broken file is a fresh start");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn one_row_per_game_and_the_store_is_asked_only_when_needed() {
        let games = [
            ("steam:892970".to_string(), "Valheim".to_string()),
            ("epic:abc".to_string(), "Valheim™".to_string()),
            ("steam:292030".to_string(), "The Witcher 3: Wild Hunt".to_string()),
            ("minecraft:java".to_string(), "Minecraft".to_string()),
            ("manual:x".to_string(), "原神".to_string()),
            ("steam:400".to_string(), "Portal".to_string()),
        ];
        let mut cache = MpCache::default();
        cache.put("steam:292030", Some(false), 100);
        let mut asked = vec![];
        let list = share_list(&games, &mut cache, 200, |id| {
            asked.push(id.to_string());
            match id {
                "892970" => Some(Some(true)),
                _ => None, // the store couldn't be reached
            }
        });
        assert_eq!(asked, ["892970", "400"], "the cached one isn't asked again");
        assert_eq!(
            list,
            [
                Shared { key: "valheim".into(), name: "Valheim".into(), mp: Some(true) },
                Shared { key: "witcher 3 wild hunt".into(), name: "The Witcher 3: Wild Hunt".into(), mp: Some(false) },
                Shared { key: "minecraft".into(), name: "Minecraft".into(), mp: Some(true) },
                Shared { key: "portal".into(), name: "Portal".into(), mp: None },
            ]
        );
        assert_eq!(cache.get("steam:892970", 200), Some(Some(true)));
        assert_eq!(cache.get("steam:400", 200), None, "an unreachable store leaves nothing behind");
    }

    #[test]
    fn poll_requests_are_checked_before_they_leave() {
        let two = ["valheim".to_string(), "terraria".to_string()];
        assert_eq!(poll_request("start", Some("wheel"), Some(&two), None, None).unwrap().0, "/party/poll");
        assert!(poll_request("start", Some("vote"), Some(&two), Some(5), None).is_err());
        assert!(poll_request("start", Some("vote"), Some(&two[..1]), None, None).is_err());
        assert!(poll_request("start", Some("poll"), Some(&two), None, None).is_err());
        assert!(poll_request("start", Some("vote"), Some(&["Valheim!".to_string(), "x".to_string()]), None, None).is_err());
        assert_eq!(poll_request("vote", None, None, None, Some("valheim")).unwrap().1, json!({ "option": "valheim" }));
        assert!(poll_request("vote", None, None, None, Some("../x")).is_err());
        assert!(poll_request("delete", None, None, None, None).is_err());
    }
}
