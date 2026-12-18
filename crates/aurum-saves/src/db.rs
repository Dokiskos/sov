//! Where popular games keep their saves. A place only counts on a PC where its folder exists, so a
//! wrong guess never shows up as a save folder; the user can always pick folders instead.

use std::path::{Path, PathBuf};

/// One game this list knows.
#[derive(Debug)]
pub struct Known {
    pub id: &'static str,
    pub name: &'static str,
    /// Steam app ids (also the folder name under Steam's `userdata/<account>/`)
    pub steam: &'static [u32],
    /// [`title_key`]s of the names stores use for it
    pub titles: &'static [&'static str],
    /// (label, path template). Templates start with a folder token: `{appdata}` (Roaming),
    /// `{localappdata}`, `{locallow}`, `{home}`, `{documents}`, `{savedgames}`, `{steam}` or
    /// `{install}` (the game's own folder); a `*` part matches any one folder.
    pub places: &'static [(&'static str, &'static str)],
    /// keeps saves in Steam Cloud, which can put its own copy back over a restore
    pub steam_cloud: bool,
}

const fn k(
    id: &'static str,
    name: &'static str,
    steam: &'static [u32],
    titles: &'static [&'static str],
    places: &'static [(&'static str, &'static str)],
    steam_cloud: bool,
) -> Known {
    Known { id, name, steam, titles, places, steam_cloud }
}

pub const KNOWN: &[Known] = &[
    k("minecraft", "Minecraft", &[], &["minecraft", "minecraftlauncher", "minecraftjavaedition", "minecraftjavabedrockedition"], &[("Worlds", "{appdata}/.minecraft/saves")], false),
    k(
        "terraria",
        "Terraria",
        &[105600],
        &["terraria"],
        &[("Players", "{documents}/My Games/Terraria/Players"), ("Worlds", "{documents}/My Games/Terraria/Worlds"), ("Steam Cloud", "{steam}/userdata/*/105600/remote")],
        true,
    ),
    k("tmodloader", "tModLoader", &[1281930], &["tmodloader"], &[("Players", "{documents}/My Games/Terraria/tModLoader/Players"), ("Worlds", "{documents}/My Games/Terraria/tModLoader/Worlds")], true),
    k("stardew", "Stardew Valley", &[413150], &["stardewvalley"], &[("Saves", "{appdata}/StardewValley/Saves")], true),
    k(
        "valheim",
        "Valheim",
        &[892970],
        &["valheim"],
        &[
            ("Characters", "{locallow}/IronGate/Valheim/characters_local"),
            ("Worlds", "{locallow}/IronGate/Valheim/worlds_local"),
            ("Characters (old)", "{locallow}/IronGate/Valheim/characters"),
            ("Worlds (old)", "{locallow}/IronGate/Valheim/worlds"),
            ("Steam Cloud", "{steam}/userdata/*/892970/remote"),
        ],
        true,
    ),
    k(
        "witcher3",
        "The Witcher 3: Wild Hunt",
        &[292030, 499450],
        &["thewitcher3wildhunt", "thewitcher3", "thewitcher3wildhuntgameoftheyearedition", "thewitcher3wildhuntcompleteedition", "witcher3wildhunt"],
        &[("Saves", "{documents}/The Witcher 3/gamesaves")],
        true,
    ),
    k("hollowknight", "Hollow Knight", &[367520], &["hollowknight"], &[("Saves", "{locallow}/Team Cherry/Hollow Knight")], true),
    k("hades", "Hades", &[1145360], &["hades"], &[("Saves", "{documents}/Saved Games/Hades")], true),
    k("hades2", "Hades II", &[1145350], &["hadesii", "hades2"], &[("Saves", "{savedgames}/Hades II")], true),
    k("eldenring", "Elden Ring", &[1245620], &["eldenring"], &[("Saves", "{appdata}/EldenRing")], true),
    k("darksouls3", "Dark Souls III", &[374320], &["darksoulsiii", "darksouls3"], &[("Saves", "{appdata}/DarkSoulsIII")], true),
    k("sekiro", "Sekiro: Shadows Die Twice", &[814380], &["sekiroshadowsdietwice", "sekiro"], &[("Saves", "{appdata}/Sekiro")], true),
    k("skyrimse", "The Elder Scrolls V: Skyrim Special Edition", &[489830], &["theelderscrollsvskyrimspecialedition", "skyrimspecialedition", "theelderscrollsvskyrimanniversaryedition"], &[("Saves", "{documents}/My Games/Skyrim Special Edition/Saves")], true),
    k("fallout4", "Fallout 4", &[377160], &["fallout4"], &[("Saves", "{documents}/My Games/Fallout4/Saves")], true),
    k("cyberpunk", "Cyberpunk 2077", &[1091500], &["cyberpunk2077"], &[("Saves", "{savedgames}/CD Projekt Red/Cyberpunk 2077")], true),
    k("bg3", "Baldur's Gate 3", &[1086940], &["baldursgate3"], &[("Saves", "{localappdata}/Larian Studios/Baldur's Gate 3/PlayerProfiles")], true),
    k("dst", "Don't Starve Together", &[322330], &["dontstarvetogether"], &[("Saves", "{documents}/Klei/DoNotStarveTogether")], true),
    k("rimworld", "RimWorld", &[294100], &["rimworld"], &[("Saves", "{locallow}/Ludeon Studios/RimWorld by Ludeon Studios/Saves")], false),
    k("factorio", "Factorio", &[427520], &["factorio"], &[("Saves", "{appdata}/Factorio/saves")], true),
    k("satisfactory", "Satisfactory", &[526870], &["satisfactory"], &[("Saves", "{localappdata}/FactoryGame/Saved/SaveGames")], true),
    k("palworld", "Palworld", &[1623730], &["palworld"], &[("Saves", "{localappdata}/Pal/Saved/SaveGames")], true),
    k("enshrouded", "Enshrouded", &[1203620], &["enshrouded"], &[("Saves", "{savedgames}/Enshrouded")], true),
    k("corekeeper", "Core Keeper", &[1621690], &["corekeeper"], &[("Saves", "{locallow}/Pugstorm/Core Keeper")], true),
    k("lethalcompany", "Lethal Company", &[1966720], &["lethalcompany"], &[("Saves", "{locallow}/ZeekerssRBLX/Lethal Company")], false),
    k("rdr2", "Red Dead Redemption 2", &[1174180], &["reddeadredemption2"], &[("Saves", "{documents}/Rockstar Games/Red Dead Redemption 2/Profiles")], false),
    k("hogwarts", "Hogwarts Legacy", &[990080], &["hogwartslegacy"], &[("Saves", "{localappdata}/Hogwarts Legacy/Saved/SaveGames")], true),
];

/// Lowercase letters and digits only: "The Witcher® 3: Wild Hunt" -> "thewitcher3wildhunt".
pub fn title_key(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// The known game for a library game: by Steam app id first, then by name.
pub fn find(title: &str, steam_appid: Option<u32>) -> Option<&'static Known> {
    if let Some(app) = steam_appid {
        if let Some(k) = KNOWN.iter().find(|k| k.steam.contains(&app)) {
            return Some(k);
        }
    }
    let key = title_key(title);
    KNOWN.iter().find(|k| k.titles.contains(&key.as_str()))
}

pub fn by_id(id: &str) -> Option<&'static Known> {
    KNOWN.iter().find(|k| k.id == id)
}

/// The user's folders. Missing ones leave their places out.
#[derive(Debug, Default, Clone)]
pub struct Folders {
    pub appdata: Option<PathBuf>,
    pub local_appdata: Option<PathBuf>,
    pub local_low: Option<PathBuf>,
    pub home: Option<PathBuf>,
    pub documents: Option<PathBuf>,
    pub saved_games: Option<PathBuf>,
    pub steam: Option<PathBuf>,
}

/// A save folder to back up, under the name its zip uses for it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Root {
    pub label: String,
    pub path: PathBuf,
}

/// Every folder a template names; with a `*`, one per match (its name added to `label`).
fn expand(label: &str, template: &str, f: &Folders, install: Option<&Path>) -> Vec<Root> {
    let Some(rest) = template.strip_prefix('{') else { return Vec::new() };
    let Some((token, rest)) = rest.split_once('}') else { return Vec::new() };
    let base = match token {
        "appdata" => f.appdata.clone(),
        "localappdata" => f.local_appdata.clone(),
        "locallow" => f.local_low.clone(),
        "home" => f.home.clone(),
        "documents" => f.documents.clone(),
        "savedgames" => f.saved_games.clone(),
        "steam" => f.steam.clone(),
        "install" => install.map(Path::to_owned),
        _ => None,
    };
    let Some(base) = base else { return Vec::new() };
    let mut found = vec![(label.to_owned(), base)];
    for part in rest.split('/').filter(|p| !p.is_empty()) {
        if part == ".." {
            return Vec::new();
        }
        found = if part == "*" {
            found
                .into_iter()
                .flat_map(|(l, p)| {
                    let mut subs: Vec<_> = std::fs::read_dir(&p)
                        .into_iter()
                        .flatten()
                        .flatten()
                        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                        .filter_map(|e| Some((format!("{l} ({})", e.file_name().to_str()?), e.path())))
                        .collect();
                    subs.sort();
                    subs
                })
                .collect()
        } else {
            found.into_iter().map(|(l, p)| (l, p.join(part))).collect()
        };
    }
    found.into_iter().map(|(label, path)| Root { label, path }).collect()
}

/// The known game's save folders that exist here.
pub fn roots(k: &Known, f: &Folders, install: Option<&Path>) -> Vec<Root> {
    k.places.iter().flat_map(|(label, t)| expand(label, t, f, install)).filter(|r| r.path.is_dir()).collect()
}

/// Folders the user picked, named after their last part ("Saves", "Saves 2"…).
pub fn custom_roots(folders: &[String]) -> Vec<Root> {
    let mut out: Vec<Root> = Vec::new();
    for f in folders {
        let path = PathBuf::from(f);
        let base = f.rsplit(['/', '\\']).find(|s| !s.is_empty() && !s.ends_with(':')).unwrap_or("Saves").to_owned();
        let mut label = base.clone();
        let mut n = 2;
        while out.iter().any(|r| r.label.eq_ignore_ascii_case(&label)) {
            label = format!("{base} {n}");
            n += 1;
        }
        out.push(Root { label, path });
    }
    out
}

/// Steam keeps a cloud copy of this app's files for some account on this PC.
pub fn steam_cloud_in_use(steam: Option<&Path>, appids: &[u32]) -> bool {
    let Some(steam) = steam else { return false };
    std::fs::read_dir(steam.join("userdata")).into_iter().flatten().flatten().any(|u| appids.iter().any(|a| u.path().join(a.to_string()).join("remote").is_dir()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folders(root: &Path) -> Folders {
        Folders {
            appdata: Some(root.join("Roaming")),
            local_appdata: Some(root.join("Local")),
            local_low: Some(root.join("LocalLow")),
            home: Some(root.to_owned()),
            documents: Some(root.join("Documents")),
            saved_games: Some(root.join("Saved Games")),
            steam: Some(root.join("Steam")),
        }
    }

    #[test]
    fn every_place_is_well_formed_and_ids_are_unique() {
        let tokens = ["{appdata}", "{localappdata}", "{locallow}", "{home}", "{documents}", "{savedgames}", "{steam}", "{install}"];
        for (i, k) in KNOWN.iter().enumerate() {
            assert!(KNOWN[..i].iter().all(|o| o.id != k.id), "{} twice", k.id);
            assert!(!k.places.is_empty());
            for t in k.titles {
                assert_eq!(*t, title_key(t), "{t} isn't a title key");
            }
            let labels: Vec<_> = k.places.iter().map(|p| p.0).collect();
            for (j, (label, place)) in k.places.iter().enumerate() {
                assert!(!labels[..j].contains(label), "{} label {label} twice", k.id);
                assert!(tokens.iter().any(|t| place.starts_with(t)), "{place}");
                assert!(!place.contains("..") && !place.contains('\\'), "{place}");
            }
        }
        for (i, k) in KNOWN.iter().enumerate() {
            for a in k.steam {
                assert!(KNOWN[..i].iter().all(|o| !o.steam.contains(a)), "app {a} twice");
            }
        }
    }

    #[test]
    fn finds_games_by_app_id_then_by_name() {
        assert_eq!(find("Whatever", Some(105600)).unwrap().id, "terraria");
        assert_eq!(find("The Witcher® 3: Wild Hunt", None).unwrap().id, "witcher3");
        assert_eq!(find("Stardew Valley", Some(1)).unwrap().id, "stardew");
        assert_eq!(find("Hades II", None).unwrap().id, "hades2");
        assert_eq!(find("Hades", None).unwrap().id, "hades");
        assert!(find("Some Other Game", None).is_none());
    }

    #[test]
    fn only_existing_folders_count_and_steam_accounts_expand() {
        let tmp = tempfile::tempdir().unwrap();
        let f = folders(tmp.path());
        let terraria = by_id("terraria").unwrap();
        assert!(roots(terraria, &f, None).is_empty());
        std::fs::create_dir_all(tmp.path().join("Documents/My Games/Terraria/Players")).unwrap();
        for acc in ["111", "222"] {
            std::fs::create_dir_all(tmp.path().join(format!("Steam/userdata/{acc}/105600/remote"))).unwrap();
        }
        std::fs::create_dir_all(tmp.path().join("Steam/userdata/333/999")).unwrap();
        let r = roots(terraria, &f, None);
        let labels: Vec<_> = r.iter().map(|r| r.label.as_str()).collect();
        assert_eq!(labels, ["Players", "Steam Cloud (111)", "Steam Cloud (222)"]);
        assert!(steam_cloud_in_use(f.steam.as_deref(), &[105600]));
        assert!(!steam_cloud_in_use(f.steam.as_deref(), &[413150]));
        assert!(!steam_cloud_in_use(None, &[105600]));
        // a missing user folder leaves its places out
        let none = Folders::default();
        assert!(roots(terraria, &none, None).is_empty());
        assert!(expand("x", "{install}/Saves", &f, None).is_empty());
        assert_eq!(expand("x", "{install}/Saves", &f, Some(Path::new("/g"))), vec![Root { label: "x".into(), path: PathBuf::from("/g/Saves") }]);
        assert!(expand("x", "{steam}/../x", &f, None).is_empty());
        assert!(expand("x", "{nope}/x", &f, None).is_empty());
    }

    #[test]
    fn custom_folders_get_unique_labels() {
        let r = custom_roots(&["C:\\A\\Saves".into(), "D:\\B\\saves\\".into(), "E:\\".into()]);
        let labels: Vec<_> = r.iter().map(|r| r.label.as_str()).collect();
        assert_eq!(labels, ["Saves", "saves 2", "Saves 3"]);
    }
}
