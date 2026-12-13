//! A server's players, read from its world (`playerdata/<uuid>.dat`, gzip NBT; `stats/<uuid>.json`),
//! and the console commands the app may send about them: built here from checked parts only.

use std::io::Read;
use std::path::Path;

use serde::Serialize;

/// An NBT value; every number is kept as f64, the array tags as `Ints`.
#[derive(Debug, Clone, PartialEq)]
pub enum Nbt {
    Num(f64),
    Str(String),
    List(Vec<Nbt>),
    Compound(Vec<(String, Nbt)>),
    Ints(Vec<i64>),
}

impl Nbt {
    pub fn get(&self, key: &str) -> Option<&Nbt> {
        match self {
            Nbt::Compound(v) => v.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }
    fn num(&self) -> Option<f64> {
        if let Nbt::Num(n) = self { Some(*n) } else { None }
    }
    fn str(&self) -> Option<&str> {
        if let Nbt::Str(s) = self { Some(s) } else { None }
    }
    fn list(&self) -> &[Nbt] {
        if let Nbt::List(v) = self { v } else { &[] }
    }
}

struct Reader<'a>(&'a [u8]);

impl Reader<'_> {
    fn take(&mut self, n: usize) -> Option<&[u8]> {
        if n > self.0.len() {
            return None;
        }
        let (a, b) = self.0.split_at(n);
        self.0 = b;
        Some(a)
    }
    fn be<const N: usize>(&mut self) -> Option<[u8; N]> {
        self.take(N)?.try_into().ok()
    }
    fn len(&mut self) -> Option<usize> {
        usize::try_from(i32::from_be_bytes(self.be()?)).ok()
    }
    fn string(&mut self) -> Option<String> {
        let n = u16::from_be_bytes(self.be()?) as usize;
        Some(String::from_utf8_lossy(self.take(n)?).into_owned())
    }
    fn payload(&mut self, tag: u8, depth: u8) -> Option<Nbt> {
        if depth > 64 {
            return None;
        }
        Some(match tag {
            1 => Nbt::Num(i8::from_be_bytes(self.be()?) as f64),
            2 => Nbt::Num(i16::from_be_bytes(self.be()?) as f64),
            3 => Nbt::Num(i32::from_be_bytes(self.be()?) as f64),
            4 => Nbt::Num(i64::from_be_bytes(self.be()?) as f64),
            5 => Nbt::Num(f32::from_be_bytes(self.be()?) as f64),
            6 => Nbt::Num(f64::from_be_bytes(self.be()?)),
            7 => {
                let n = self.len()?;
                Nbt::Ints(self.take(n)?.iter().map(|b| *b as i8 as i64).collect())
            }
            8 => Nbt::Str(self.string()?),
            9 => {
                let t = self.be::<1>()?[0];
                let n = self.len()?;
                // each element is at least one byte: a bad length can't make a huge Vec
                let mut v = Vec::with_capacity(n.min(self.0.len()));
                for _ in 0..n {
                    v.push(self.payload(t, depth + 1)?);
                }
                Nbt::List(v)
            }
            10 => {
                let mut v = Vec::new();
                loop {
                    let t = self.be::<1>()?[0];
                    if t == 0 {
                        break;
                    }
                    let k = self.string()?;
                    v.push((k, self.payload(t, depth + 1)?));
                }
                Nbt::Compound(v)
            }
            11 => {
                let n = self.len()?;
                (0..n).map(|_| Some(i32::from_be_bytes(self.be()?) as i64)).collect::<Option<_>>().map(Nbt::Ints)?
            }
            12 => {
                let n = self.len()?;
                (0..n).map(|_| Some(i64::from_be_bytes(self.be()?))).collect::<Option<_>>().map(Nbt::Ints)?
            }
            _ => return None,
        })
    }
}

/// A `.dat` file: gzip (or plain) NBT with a compound root.
pub fn read_dat(bytes: &[u8]) -> Option<Nbt> {
    let mut raw = Vec::new();
    let data = if flate2::read::GzDecoder::new(bytes).read_to_end(&mut raw).is_ok() { &raw[..] } else { bytes };
    let mut r = Reader(data);
    if r.be::<1>()?[0] != 10 {
        return None;
    }
    r.string()?;
    r.payload(10, 0)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Item {
    pub slot: i32,
    pub id: String,
    pub count: u32,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Death {
    pub dimension: String,
    pub pos: [i64; 3],
}

#[derive(Serialize, Debug, PartialEq)]
pub struct PlayerInfo {
    pub uuid: String,
    pub name: Option<String>,
    pub health: f64,
    pub pos: [f64; 3],
    pub dimension: String,
    /// 0 survival, 1 creative, 2 adventure, 3 spectator
    pub game_mode: i32,
    /// in-game seconds, from the stats file
    pub play_secs: u64,
    pub last_death: Option<Death>,
    /// played seconds since that death (the game counts only while online)
    pub secs_since_death: Option<u64>,
    pub inventory: Vec<Item>,
    pub ender_chest: Vec<Item>,
}

fn items(v: Option<&Nbt>) -> Vec<Item> {
    v.map(Nbt::list)
        .unwrap_or_default()
        .iter()
        .filter_map(|i| {
            Some(Item {
                slot: i.get("Slot").and_then(Nbt::num).unwrap_or(0.0) as i32,
                id: i.get("id")?.str()?.to_string(),
                // "Count" before 1.20.5, "count" after
                count: i.get("count").or(i.get("Count")).and_then(Nbt::num).unwrap_or(1.0) as u32,
            })
        })
        .collect()
}

/// One player from their `.dat` and stats JSON.
pub fn player(uuid: &str, dat: &Nbt, stats: Option<&serde_json::Value>, name: Option<String>) -> PlayerInfo {
    let pos: Vec<f64> = dat.get("Pos").map(Nbt::list).unwrap_or_default().iter().filter_map(Nbt::num).collect();
    let dimension = match dat.get("Dimension") {
        Some(Nbt::Str(s)) => s.clone(),
        Some(Nbt::Num(n)) => ["minecraft:the_nether", "minecraft:overworld", "minecraft:the_end"].get((*n as i32 + 1) as usize).unwrap_or(&"?").to_string(),
        _ => "minecraft:overworld".into(),
    };
    let death = dat.get("LastDeathLocation").and_then(|d| {
        let Some(Nbt::Ints(p)) = d.get("pos") else { return None };
        Some(Death { dimension: d.get("dimension")?.str()?.to_string(), pos: [*p.first()?, *p.get(1)?, *p.get(2)?] })
    });
    let custom = stats.map(|s| &s["stats"]["minecraft:custom"]);
    let ticks = |k: &str| custom.and_then(|c| c[k].as_u64());
    PlayerInfo {
        uuid: uuid.to_string(),
        name: name.or_else(|| dat.get("bukkit").and_then(|b| b.get("lastKnownName")).and_then(Nbt::str).map(str::to_string)),
        health: dat.get("Health").and_then(Nbt::num).unwrap_or(0.0),
        pos: [pos.first().copied().unwrap_or(0.0), pos.get(1).copied().unwrap_or(0.0), pos.get(2).copied().unwrap_or(0.0)],
        dimension,
        game_mode: dat.get("playerGameType").and_then(Nbt::num).unwrap_or(0.0) as i32,
        play_secs: ticks("minecraft:play_time").or(ticks("minecraft:play_one_minute")).unwrap_or(0) / 20,
        secs_since_death: death.as_ref().and(ticks("minecraft:time_since_death")).map(|t| t / 20),
        last_death: death,
        inventory: items(dat.get("Inventory")),
        ender_chest: items(dat.get("EnderItems")),
    }
}

/// Everyone who ever joined `world`; names from the server's `usercache.json`.
pub fn players(world: &Path, server_dir: &Path) -> Vec<PlayerInfo> {
    let cache: Vec<serde_json::Value> = std::fs::read(server_dir.join("usercache.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let name_of = |uuid: &str| cache.iter().find(|e| e["uuid"] == uuid).and_then(|e| e["name"].as_str()).map(str::to_string);
    let mut out: Vec<PlayerInfo> = std::fs::read_dir(world.join("playerdata"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            let uuid = p.file_name()?.to_str()?.strip_suffix(".dat")?.to_string();
            let dat = read_dat(&std::fs::read(&p).ok()?)?;
            let stats: Option<serde_json::Value> = std::fs::read(world.join("stats").join(format!("{uuid}.json"))).ok().and_then(|b| serde_json::from_slice(&b).ok());
            Some(player(&uuid, &dat, stats.as_ref(), name_of(&uuid)))
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// The addresses in the server's `banned-ips.json` (friends through playit each come from their own 127.x).
pub fn banned_ips(server_dir: &Path) -> Vec<String> {
    let list: Vec<serde_json::Value> = std::fs::read(server_dir.join("banned-ips.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    list.iter().filter_map(|e| e["ip"].as_str().map(str::to_string)).collect()
}

/// `pardon-ip`: `pardon` lifts only name bans.
pub fn pardon_ip_command(ip: &str) -> Result<String, String> {
    let ip: std::net::IpAddr = ip.trim().parse().map_err(|_| "Invalid IP address")?;
    Ok(format!("pardon-ip {ip}"))
}

/// Effects the app offers (vanilla ids).
pub const EFFECTS: [&str; 14] = [
    "speed", "haste", "strength", "jump_boost", "regeneration", "resistance", "fire_resistance", "water_breathing",
    "invisibility", "night_vision", "health_boost", "absorption", "saturation", "slow_falling",
];

fn valid_name(n: &str) -> bool {
    (1..=16).contains(&n.len()) && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// A console command about one player; anything but these checked parts is refused.
pub fn player_command(action: &str, name: &str, effect: Option<&str>, seconds: u32, level: u8) -> Result<String, String> {
    if !valid_name(name) {
        return Err("Invalid player name".into());
    }
    Ok(match action {
        "kick" | "ban" | "ban-ip" | "pardon" => format!("{action} {name}"),
        "effect" => {
            let e = effect.filter(|e| EFFECTS.contains(e)).ok_or("Unknown effect")?;
            if !(1..=86_400).contains(&seconds) || level > 9 {
                return Err("Invalid effect length or level".into());
            }
            format!("effect give {name} minecraft:{e} {seconds} {level}")
        }
        _ => return Err("Unknown action".into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// Writes NBT the way the game does, for the test.
    fn s(out: &mut Vec<u8>, v: &str) {
        out.extend((v.len() as u16).to_be_bytes());
        out.extend(v.as_bytes());
    }

    #[test]
    fn reads_a_player_file() {
        let mut b = vec![10u8];
        s(&mut b, "");
        b.push(5);
        s(&mut b, "Health");
        b.extend(17.5f32.to_be_bytes());
        b.push(3);
        s(&mut b, "playerGameType");
        b.extend(1i32.to_be_bytes());
        b.push(8);
        s(&mut b, "Dimension");
        s(&mut b, "minecraft:the_nether");
        b.push(9);
        s(&mut b, "Pos");
        b.push(6);
        b.extend(3i32.to_be_bytes());
        for v in [1.5f64, 64.0, -3.0] {
            b.extend(v.to_be_bytes());
        }
        b.push(9);
        s(&mut b, "Inventory");
        b.push(10);
        b.extend(1i32.to_be_bytes());
        b.push(1);
        s(&mut b, "Slot");
        b.push(3);
        b.push(8);
        s(&mut b, "id");
        s(&mut b, "minecraft:diamond");
        b.push(3);
        s(&mut b, "count");
        b.extend(12i32.to_be_bytes());
        b.push(0);
        b.push(10);
        s(&mut b, "LastDeathLocation");
        b.push(8);
        s(&mut b, "dimension");
        s(&mut b, "minecraft:overworld");
        b.push(11);
        s(&mut b, "pos");
        b.extend(3i32.to_be_bytes());
        for v in [10i32, 70, -20] {
            b.extend(v.to_be_bytes());
        }
        b.push(0);
        b.push(0);
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        gz.write_all(&b).unwrap();
        let dat = read_dat(&gz.finish().unwrap()).unwrap();
        let stats = serde_json::json!({"stats": {"minecraft:custom": {"minecraft:play_time": 72_000, "minecraft:time_since_death": 1200}}});
        let p = player("u-1", &dat, Some(&stats), Some("Steve".into()));
        assert_eq!((p.health, p.game_mode, p.pos, p.dimension.as_str()), (17.5, 1, [1.5, 64.0, -3.0], "minecraft:the_nether"));
        assert_eq!(p.inventory, [Item { slot: 3, id: "minecraft:diamond".into(), count: 12 }]);
        assert_eq!(p.last_death, Some(Death { dimension: "minecraft:overworld".into(), pos: [10, 70, -20] }));
        assert_eq!((p.play_secs, p.secs_since_death), (3600, Some(60)));
        assert!(read_dat(&[10, 0, 0, 9]).is_none(), "a cut file is refused, not read past its end");
    }

    /// `DOKI_WORLD=<a world folder> cargo test -p aurum-minecraft live_world -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_world() {
        let w = std::path::PathBuf::from(std::env::var("DOKI_WORLD").unwrap());
        let p = players(&w, w.parent().unwrap());
        println!("{p:#?}");
        assert!(!p.is_empty());
    }

    #[test]
    fn commands_are_built_from_checked_parts_only() {
        assert_eq!(player_command("kick", "Steve_1", None, 0, 0).unwrap(), "kick Steve_1");
        assert_eq!(player_command("effect", "Alex", Some("night_vision"), 600, 1).unwrap(), "effect give Alex minecraft:night_vision 600 1");
        assert!(player_command("kick", "Steve; op Bob", None, 0, 0).is_err());
        assert!(player_command("op", "Steve", None, 0, 0).is_err());
        assert!(player_command("effect", "Alex", Some("instant_damage 1 255"), 10, 0).is_err());
        assert!(player_command("effect", "Alex", Some("speed"), 0, 0).is_err());
        assert!(player_command("kick", "", None, 0, 0).is_err());
        assert_eq!(pardon_ip_command("127.43.136.195").unwrap(), "pardon-ip 127.43.136.195");
        assert!(pardon_ip_command("1.2.3.4 && op Bob").is_err());
    }
}
