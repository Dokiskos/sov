//! Minecraft Sync: one person shares a profile (game version, loader, Modrinth mods, resource
//! packs, shaders and, if they choose, a few settings files), a friend makes the same profile.
//!
//! This crate holds the parts with no network or disk: the manifest's shape and its checks,
//! which settings files may travel, what a sync would change in a profile, and the check of
//! every file against what Modrinth says about it. Nothing in a manifest is trusted: every id,
//! file name and hash is checked here, and every download must be a Modrinth CDN file whose
//! sha512 is the one the sharer had.

pub mod files;

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

/// The one error a bad manifest gets; the reason stays in the log, not in front of the user.
pub const BAD: &str = "That profile doesn't look right";

pub const LOADERS: [&str; 5] = ["vanilla", "fabric", "forge", "neo_forge", "quilt"];
pub const MODS_MAX: usize = 400;
pub const PACKS_MAX: usize = 100;
pub const CONFIGS_MAX: usize = 200;
pub const CONFIG_FILE_MAX: usize = 64 * 1024;
pub const CONFIGS_TOTAL_MAX: usize = 512 * 1024;
pub const LOCAL_MAX: usize = 400;
/// The CDN every synced file comes from.
pub const CDN: &str = "https://cdn.modrinth.com/data/";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Manifest {
    pub v: u32,
    pub name: String,
    /// "custom" for a profile someone built, "sov" for one made from the SOV pack.
    #[serde(default)]
    pub kind: String,
    pub mc: String,
    pub loader: String,
    #[serde(default)]
    pub loader_version: Option<String>,
    #[serde(default)]
    pub mods: Vec<Item>,
    #[serde(default)]
    pub packs: Vec<Pack>,
    #[serde(default)]
    pub configs: Vec<Config>,
    /// Jars in the sharer's profile that aren't on Modrinth: shown, never downloaded.
    #[serde(default)]
    pub local: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Item {
    pub project: String,
    pub version: String,
    pub file: String,
    pub sha512: String,
    #[serde(default = "yes")]
    pub enabled: bool,
    #[serde(default)]
    pub title: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Pack {
    /// "resourcepack" or "shader"
    pub kind: String,
    pub project: String,
    pub version: String,
    pub file: String,
    pub sha512: String,
    #[serde(default)]
    pub title: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Config {
    /// Relative to the profile folder, always under `config/`.
    pub path: String,
    pub text: String,
}

fn yes() -> bool {
    true
}

/// A Modrinth project or version id.
pub fn modrinth_id(s: &str) -> bool {
    (2..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn sha512_hex(s: &str) -> bool {
    s.len() == 128 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// A plain file name: no folders, nothing hidden, nothing Windows treats specially.
pub fn file_name(s: &str, ext: &[&str]) -> bool {
    let lower = s.to_ascii_lowercase();
    !s.is_empty()
        && s.len() <= 200
        && !s.starts_with('.')
        && !s.ends_with(['.', ' '])
        && !s.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !s.contains("..")
        && !s.chars().any(char::is_control)
        && !reserved(lower.split('.').next().unwrap_or_default())
        && ext.iter().any(|e| lower.ends_with(e))
}

fn reserved(stem: &str) -> bool {
    matches!(stem, "con" | "prn" | "aux" | "nul")
        || (stem.len() == 4 && (stem.starts_with("com") || stem.starts_with("lpt")) && stem.as_bytes()[3].is_ascii_digit())
}

fn version_text(s: &str) -> bool {
    (1..=48).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-+".contains(&b))
}

/// Parses and checks a manifest. Any field that isn't what the app itself would write fails it.
pub fn parse(text: &str) -> Result<Manifest, String> {
    let m: Manifest = serde_json::from_str(text).map_err(|e| format!("not a manifest: {e}"))?;
    validate(&m)?;
    Ok(m)
}

pub fn validate(m: &Manifest) -> Result<(), String> {
    if m.v != 1 {
        return Err(format!("manifest version {} is not supported", m.v));
    }
    let name = m.name.trim();
    if name.is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control) {
        return Err("bad name".into());
    }
    if !matches!(m.kind.as_str(), "" | "custom" | "sov") {
        return Err("bad kind".into());
    }
    if !version_text(&m.mc) {
        return Err("bad game version".into());
    }
    if !LOADERS.contains(&m.loader.as_str()) {
        return Err(format!("unknown loader {}", m.loader));
    }
    if m.loader_version.as_deref().is_some_and(|v| !version_text(v)) {
        return Err("bad loader version".into());
    }
    if m.loader == "vanilla" && !m.mods.is_empty() {
        return Err("a Vanilla profile has no mods".into());
    }
    if m.mods.len() > MODS_MAX || m.packs.len() > PACKS_MAX || m.configs.len() > CONFIGS_MAX || m.local.len() > LOCAL_MAX {
        return Err("too many entries".into());
    }
    let mut projects = HashSet::new();
    let mut files = HashSet::new();
    for i in &m.mods {
        if !modrinth_id(&i.project) || !modrinth_id(&i.version) || !sha512_hex(&i.sha512) || !file_name(&i.file, &[".jar"]) || i.title.chars().count() > 100 {
            return Err(format!("bad mod {}", i.project));
        }
        if !projects.insert(i.project.as_str()) || !files.insert(i.file.to_ascii_lowercase()) {
            return Err(format!("mod {} is listed twice", i.project));
        }
    }
    let mut packs = HashSet::new();
    for p in &m.packs {
        let ext: &[&str] = if p.kind == "resourcepack" || p.kind == "shader" { &[".zip"] } else { &[] };
        if !modrinth_id(&p.project) || !modrinth_id(&p.version) || !sha512_hex(&p.sha512) || !file_name(&p.file, ext) || p.title.chars().count() > 100 {
            return Err(format!("bad pack {}", p.project));
        }
        if !packs.insert(p.project.as_str()) || projects.contains(p.project.as_str()) {
            return Err(format!("pack {} is listed twice", p.project));
        }
    }
    let mut total = 0;
    let mut paths = HashSet::new();
    for c in &m.configs {
        if !safe_config(&c.path, &c.text) || !paths.insert(c.path.to_ascii_lowercase()) {
            return Err(format!("settings file {} can't be shared", c.path));
        }
        total += c.text.len();
    }
    if total > CONFIGS_TOTAL_MAX {
        return Err("settings too big".into());
    }
    if m.local.iter().any(|f| !file_name(f, &[".jar"])) {
        return Err("bad local mod name".into());
    }
    Ok(())
}

const CONFIG_EXT: [&str; 12] = [".json", ".json5", ".jsonc", ".toml", ".properties", ".cfg", ".conf", ".ini", ".txt", ".yml", ".yaml", ".snbt"];
/// Words that mark a file or a line as holding something private; such a file never travels.
const SECRET: [&str; 14] = [
    "password", "passwd", "token", "secret", "apikey", "api_key", "api-key", "webhook", "session", "credential", "private_key", "privatekey", "access_key",
    "accesskey",
];

/// May this settings file travel: under `config/`, a text format, small, and with nothing in its
/// name or text that looks like a password, a token, a key or a webhook.
pub fn safe_config(path: &str, text: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let Some(rest) = lower.strip_prefix("config/") else { return false };
    let parts: Vec<&str> = rest.split('/').collect();
    let ok_parts = parts.len() <= 6
        && parts.iter().all(|p| !p.is_empty() && !p.starts_with('.') && !p.ends_with(['.', ' ']) && !p.contains(['\\', ':', '*', '?', '"', '<', '>', '|']) && !reserved(p.split('.').next().unwrap_or_default()));
    let text_lower = text.to_ascii_lowercase();
    ok_parts
        && path.len() <= 200
        && !path.chars().any(char::is_control)
        && CONFIG_EXT.iter().any(|e| lower.ends_with(e))
        && text.len() <= CONFIG_FILE_MAX
        && !text.contains('\0')
        && !SECRET.iter().any(|w| lower.contains(w) || text_lower.contains(w))
}

/// Settings files to share, from (path under the profile, bytes): only the safe ones, in path
/// order, until the total size limit. Returns (kept, left out).
pub fn pick_configs(mut files: Vec<(String, Vec<u8>)>) -> (Vec<Config>, Vec<String>) {
    files.sort_by(|a, b| a.0.cmp(&b.0));
    let (mut keep, mut skipped, mut total) = (Vec::new(), Vec::new(), 0);
    for (path, bytes) in files {
        let path = path.replace('\\', "/");
        match String::from_utf8(bytes) {
            Ok(text) if keep.len() < CONFIGS_MAX && total + text.len() <= CONFIGS_TOTAL_MAX && safe_config(&path, &text) => {
                total += text.len();
                keep.push(Config { path, text });
            }
            _ => skipped.push(path),
        }
    }
    (keep, skipped)
}

/// A mod already in the profile, as its mod list has it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Have {
    pub project: String,
    pub version: String,
    pub file: String,
    pub enabled: bool,
}

/// A resource pack or shader already in the profile.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct HavePack {
    pub project: String,
    pub file: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Plan {
    /// Mods to download.
    pub add: Vec<Item>,
    /// Mods there in another version: (what's there, what comes).
    pub change: Vec<(Have, Item)>,
    /// Mods there in the same version, switched on or off to match.
    pub toggle: Vec<(String, bool)>,
    /// Mods the shared profile doesn't have.
    pub remove: Vec<Have>,
    pub same: usize,
    pub packs_add: Vec<Pack>,
    pub packs_remove: Vec<HavePack>,
    pub packs_same: usize,
    pub configs: usize,
}

impl Plan {
    pub fn is_empty(&self) -> bool {
        self.add.is_empty() && self.change.is_empty() && self.toggle.is_empty() && self.remove.is_empty() && self.packs_add.is_empty() && self.packs_remove.is_empty() && self.configs == 0
    }
    /// Everything that has to be downloaded: (project, version).
    pub fn downloads(&self) -> Vec<(String, String)> {
        let mods = self.add.iter().chain(self.change.iter().map(|(_, i)| i)).map(|i| (i.project.clone(), i.version.clone()));
        mods.chain(self.packs_add.iter().map(|p| (p.project.clone(), p.version.clone()))).collect()
    }
}

/// What a sync would do to a profile made from this share (or to a new, empty one).
pub fn plan(m: &Manifest, mods: &[Have], packs: &[HavePack]) -> Plan {
    let mut p = Plan { configs: m.configs.len(), ..Plan::default() };
    let have: HashMap<&str, &Have> = mods.iter().map(|h| (h.project.as_str(), h)).collect();
    for i in &m.mods {
        match have.get(i.project.as_str()) {
            None => p.add.push(i.clone()),
            Some(h) if h.version != i.version => p.change.push(((*h).clone(), i.clone())),
            Some(h) if h.enabled != i.enabled => p.toggle.push((i.project.clone(), i.enabled)),
            Some(_) => p.same += 1,
        }
    }
    let want: HashSet<&str> = m.mods.iter().map(|i| i.project.as_str()).collect();
    p.remove = mods.iter().filter(|h| !want.contains(h.project.as_str())).cloned().collect();
    let have_packs: HashMap<&str, &HavePack> = packs.iter().map(|h| (h.project.as_str(), h)).collect();
    for k in &m.packs {
        match have_packs.get(k.project.as_str()) {
            Some(h) if h.file == k.file => p.packs_same += 1,
            _ => p.packs_add.push(k.clone()),
        }
    }
    let want_packs: HashSet<&str> = m.packs.iter().map(|k| k.project.as_str()).collect();
    p.packs_remove = packs.iter().filter(|h| !want_packs.contains(h.project.as_str())).cloned().collect();
    p
}

/// What Modrinth says about one version.
#[derive(Deserialize, Clone, Debug, PartialEq)]
pub struct Detail {
    pub id: String,
    pub project_id: String,
    #[serde(default)]
    pub game_versions: Vec<String>,
    #[serde(default)]
    pub loaders: Vec<String>,
    #[serde(default)]
    pub files: Vec<DetailFile>,
    #[serde(default)]
    pub dependencies: Vec<DetailDep>,
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
pub struct DetailFile {
    pub url: String,
    pub filename: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub hashes: DetailHashes,
}

#[derive(Deserialize, Clone, Debug, Default, PartialEq)]
pub struct DetailHashes {
    #[serde(default)]
    pub sha512: String,
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
pub struct DetailDep {
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub version_id: Option<String>,
    pub dependency_type: String,
}

/// A file cleared for download: from the CDN, with the size and hash it must have.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Download {
    pub project: String,
    pub version: String,
    pub file: String,
    pub url: String,
    pub sha512: String,
    pub size: u64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Problem {
    /// Modrinth doesn't have this version (any more).
    Gone { project: String },
    /// The version has no file with the hash the sharer had, or it isn't on the CDN.
    Changed { project: String },
    /// The version isn't made for this game version.
    WrongGame { project: String },
    /// The version isn't made for this loader.
    WrongLoader { project: String },
    /// A mod needs another that the profile doesn't have.
    MissingDep { project: String, needs: String },
    /// Two mods in the profile say they don't work together.
    Conflict { project: String, with: String },
}

impl Problem {
    /// Does it stop the sync? Missing dependencies and conflicts are shown, not blocking: the
    /// sharer plays with exactly this set.
    pub fn blocks(&self) -> bool {
        matches!(self, Problem::Gone { .. } | Problem::Changed { .. })
    }
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Checked {
    pub downloads: Vec<Download>,
    pub problems: Vec<Problem>,
}

impl Checked {
    pub fn ok(&self) -> bool {
        !self.problems.iter().any(Problem::blocks)
    }
}

/// The Modrinth loader names a profile's mods may carry; Quilt runs Fabric mods too.
pub fn loader_names(loader: &str) -> &'static [&'static str] {
    match loader {
        "fabric" => &["fabric"],
        "forge" => &["forge"],
        "neo_forge" => &["neoforge"],
        "quilt" => &["quilt", "fabric"],
        _ => &[],
    }
}

fn on_cdn(url: &str) -> bool {
    url.strip_prefix(CDN).is_some_and(|rest| !rest.is_empty() && !rest.contains("..") && !rest.contains(['?', '#', '\\', '@']))
}

/// Checks every mod and pack of `m` against Modrinth's details of its version and picks the
/// file to download: the one with the sharer's sha512, from the CDN. `wanted` is
/// [`Plan::downloads`]; mods already there are checked for dependencies and conflicts only.
pub fn check(m: &Manifest, details: &[Detail], wanted: &[(String, String)]) -> Checked {
    let by_id: HashMap<&str, &Detail> = details.iter().map(|d| (d.id.as_str(), d)).collect();
    let wanted: HashSet<(&str, &str)> = wanted.iter().map(|(p, v)| (p.as_str(), v.as_str())).collect();
    let in_profile: HashSet<&str> = m.mods.iter().map(|i| i.project.as_str()).collect();
    let loaders = loader_names(&m.loader);
    let mut out = Checked::default();
    let items = m.mods.iter().map(|i| (&i.project, &i.version, &i.file, &i.sha512, true)).chain(m.packs.iter().map(|p| (&p.project, &p.version, &p.file, &p.sha512, false)));
    for (project, version, file, sha, is_mod) in items {
        let Some(d) = by_id.get(version.as_str()).filter(|d| &d.project_id == project) else {
            out.problems.push(Problem::Gone { project: project.clone() });
            continue;
        };
        if is_mod {
            if !d.game_versions.is_empty() && !d.game_versions.contains(&m.mc) {
                out.problems.push(Problem::WrongGame { project: project.clone() });
            }
            if !d.loaders.is_empty() && !d.loaders.iter().any(|l| loaders.contains(&l.as_str())) {
                out.problems.push(Problem::WrongLoader { project: project.clone() });
            }
            for dep in &d.dependencies {
                let Some(other) = dep.project_id.as_deref() else { continue };
                match dep.dependency_type.as_str() {
                    "required" if !in_profile.contains(other) => out.problems.push(Problem::MissingDep { project: project.clone(), needs: other.to_string() }),
                    "incompatible" if in_profile.contains(other) => out.problems.push(Problem::Conflict { project: project.clone(), with: other.to_string() }),
                    _ => {}
                }
            }
        }
        if !wanted.contains(&(project.as_str(), version.as_str())) {
            continue;
        }
        match d.files.iter().find(|f| f.hashes.sha512 == *sha && on_cdn(&f.url)) {
            Some(f) => out.downloads.push(Download {
                project: project.clone(),
                version: version.clone(),
                // the sharer's file name, so the profile matches theirs; it was checked in `validate`
                file: file.clone(),
                url: f.url.clone(),
                sha512: sha.clone(),
                size: f.size,
            }),
            None => out.problems.push(Problem::Changed { project: project.clone() }),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(c: char) -> String {
        std::iter::repeat_n(c, 128).collect()
    }

    fn item(p: &str, v: &str, c: char) -> Item {
        Item { project: p.into(), version: v.into(), file: format!("{p}.jar"), sha512: h(c), enabled: true, title: String::new() }
    }

    fn manifest() -> Manifest {
        Manifest {
            v: 1,
            name: "Create with friends".into(),
            kind: "custom".into(),
            mc: "1.20.1".into(),
            loader: "fabric".into(),
            loader_version: Some("0.15.11".into()),
            mods: vec![item("AANobbMI", "v1aaaaaa", 'a'), item("P7dR8mSH", "v2bbbbbb", 'b')],
            packs: vec![Pack { kind: "shader".into(), project: "HVnmMxH1".into(), version: "v3cccccc".into(), file: "complementary.zip".into(), sha512: h('c'), title: "Complementary".into() }],
            configs: vec![Config { path: "config/sodium-options.json".into(), text: "{\"quality\":{}}".into() }],
            local: vec!["my-own.jar".into()],
        }
    }

    fn detail(p: &str, v: &str, c: char) -> Detail {
        Detail {
            id: v.into(),
            project_id: p.into(),
            game_versions: vec!["1.20.1".into()],
            loaders: vec!["fabric".into()],
            files: vec![DetailFile { url: format!("https://cdn.modrinth.com/data/{p}/versions/{v}/{p}.jar"), filename: format!("{p}-x.jar"), size: 10, hashes: DetailHashes { sha512: h(c) } }],
            dependencies: vec![],
        }
    }

    #[test]
    fn a_good_manifest_round_trips() {
        let m = manifest();
        assert_eq!(parse(&serde_json::to_string(&m).unwrap()).unwrap(), m);
    }

    #[test]
    fn anything_the_app_would_not_write_is_refused() {
        let bad = |f: &dyn Fn(&mut Manifest)| {
            let mut m = manifest();
            f(&mut m);
            validate(&m).is_err()
        };
        assert!(bad(&|m| m.v = 2));
        assert!(bad(&|m| m.name = "  ".into()));
        assert!(bad(&|m| m.loader = "rift".into()));
        assert!(bad(&|m| m.mc = "1.20 1".into()));
        assert!(bad(&|m| m.mods[0].project = "../etc".into()));
        assert!(bad(&|m| m.mods[0].file = "../../evil.jar".into()));
        assert!(bad(&|m| m.mods[0].file = "run.exe".into()));
        assert!(bad(&|m| m.mods[0].file = "CON.jar".into()));
        assert!(bad(&|m| m.mods[0].file = "a\\b.jar".into()));
        assert!(bad(&|m| m.mods[0].sha512 = "A".repeat(128)));
        assert!(bad(&|m| m.mods[1].project = m.mods[0].project.clone()));
        assert!(bad(&|m| m.mods[1].file = m.mods[0].file.to_uppercase()));
        assert!(bad(&|m| m.packs[0].kind = "datapack".into()));
        assert!(bad(&|m| m.packs[0].file = "pack.jar".into()));
        assert!(bad(&|m| m.configs[0].path = "options.txt".into()));
        assert!(bad(&|m| m.local.push("x/y.jar".into())));
        assert!(bad(&|m| {
            m.loader = "vanilla".into();
        }));
        assert!(!bad(&|m| {
            m.loader = "vanilla".into();
            m.mods.clear();
        }));
    }

    #[test]
    fn only_plain_settings_without_secrets_travel() {
        assert!(safe_config("config/sodium-options.json", "{}"));
        assert!(safe_config("config/create/client.toml", "a = 1"));
        assert!(!safe_config("options.txt", "fov:1"));
        assert!(!safe_config("config/../../evil.json", "{}"));
        assert!(!safe_config("config//x.json", "{}"));
        assert!(!safe_config("config/.hidden.json", "{}"));
        assert!(!safe_config("config/x.jar", ""));
        assert!(!safe_config("config/x.exe", ""));
        assert!(!safe_config("config/discord_webhook.json", "{}"));
        assert!(!safe_config("config/chat.json", "{\"apiKey\":\"abc\"}"));
        assert!(!safe_config("config/a.toml", "password = \"x\""));
        assert!(!safe_config("config/a.toml", &"x".repeat(CONFIG_FILE_MAX + 1)));
        let (keep, skipped) = pick_configs(vec![
            ("config\\b.json".into(), b"{}".to_vec()),
            ("config/a.json".into(), b"{}".to_vec()),
            ("config/token.json".into(), b"{}".to_vec()),
            ("config/bin.json".into(), vec![0xff, 0xfe]),
        ]);
        assert_eq!(keep.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["config/a.json", "config/b.json"]);
        assert_eq!(skipped, ["config/bin.json", "config/token.json"]);
    }

    #[test]
    fn the_plan_lists_what_changes() {
        let m = manifest();
        let mut off = item("P7dR8mSH", "v2bbbbbb", 'b');
        off.enabled = false;
        let mut m2 = m.clone();
        m2.mods[1] = off;
        m2.mods.push(item("gvQqBUqZ", "v9zzzzzz", 'd'));
        let have = vec![
            Have { project: "AANobbMI".into(), version: "old11111".into(), file: "sodium-old.jar".into(), enabled: true },
            Have { project: "P7dR8mSH".into(), version: "v2bbbbbb".into(), file: "P7dR8mSH.jar".into(), enabled: true },
            Have { project: "extra123".into(), version: "x1".into(), file: "extra.jar".into(), enabled: true },
        ];
        let packs = vec![HavePack { project: "oldpack1".into(), file: "old.zip".into() }];
        let p = plan(&m2, &have, &packs);
        assert_eq!(p.add.iter().map(|i| i.project.as_str()).collect::<Vec<_>>(), ["gvQqBUqZ"]);
        assert_eq!(p.change.len(), 1);
        assert_eq!(p.change[0].0.version, "old11111");
        assert_eq!(p.toggle, [("P7dR8mSH".to_string(), false)]);
        assert_eq!(p.remove.iter().map(|h| h.project.as_str()).collect::<Vec<_>>(), ["extra123"]);
        assert_eq!(p.packs_add.len(), 1);
        assert_eq!(p.packs_remove.len(), 1);
        assert_eq!(p.configs, 1);
        assert_eq!(p.downloads().len(), 3);
        // a profile already in step
        let same: Vec<Have> = m.mods.iter().map(|i| Have { project: i.project.clone(), version: i.version.clone(), file: i.file.clone(), enabled: i.enabled }).collect();
        let mut nothing = m.clone();
        nothing.configs.clear();
        let p = plan(&nothing, &same, &[HavePack { project: "HVnmMxH1".into(), file: "complementary.zip".into() }]);
        assert!(p.is_empty());
        assert_eq!((p.same, p.packs_same), (2, 1));
    }

    #[test]
    fn every_download_is_the_sharers_exact_file_from_the_cdn() {
        let m = manifest();
        let wanted = plan(&m, &[], &[]).downloads();
        let ds = vec![detail("AANobbMI", "v1aaaaaa", 'a'), detail("P7dR8mSH", "v2bbbbbb", 'b'), detail("HVnmMxH1", "v3cccccc", 'c')];
        let c = check(&m, &ds, &wanted);
        assert!(c.ok(), "{:?}", c.problems);
        assert_eq!(c.downloads.len(), 3);
        assert_eq!(c.downloads[0].file, "AANobbMI.jar");
        assert_eq!(c.downloads[0].size, 10);

        // a file whose hash changed, one off the CDN, and a version Modrinth no longer has
        let mut ds2 = ds.clone();
        ds2[0].files[0].hashes.sha512 = h('9');
        ds2[1].files[0].url = "https://evil.example/P7dR8mSH.jar".into();
        ds2.pop();
        let c = check(&m, &ds2, &wanted);
        assert!(!c.ok());
        assert!(c.downloads.is_empty());
        assert_eq!(
            c.problems,
            [Problem::Changed { project: "AANobbMI".into() }, Problem::Changed { project: "P7dR8mSH".into() }, Problem::Gone { project: "HVnmMxH1".into() }]
        );
        // a version id that belongs to another project is as good as gone
        let mut ds3 = ds.clone();
        ds3[0].project_id = "someone1".into();
        assert!(check(&m, &ds3, &wanted).problems.contains(&Problem::Gone { project: "AANobbMI".into() }));
        assert!(!on_cdn("https://cdn.modrinth.com/data/../x"));
        assert!(!on_cdn("https://cdn.modrinth.com.evil.net/data/x"));
    }

    #[test]
    fn wrong_game_loader_missing_dependencies_and_conflicts_are_reported() {
        let mut m = manifest();
        m.loader = "quilt".into();
        let mut ds = vec![detail("AANobbMI", "v1aaaaaa", 'a'), detail("P7dR8mSH", "v2bbbbbb", 'b'), detail("HVnmMxH1", "v3cccccc", 'c')];
        ds[0].game_versions = vec!["1.21".into()];
        ds[0].dependencies = vec![DetailDep { project_id: Some("P7dR8mSH".into()), version_id: None, dependency_type: "incompatible".into() }];
        ds[1].loaders = vec!["forge".into()];
        ds[1].dependencies = vec![
            DetailDep { project_id: Some("fabricapi".into()), version_id: None, dependency_type: "required".into() },
            DetailDep { project_id: Some("AANobbMI".into()), version_id: None, dependency_type: "required".into() },
            DetailDep { project_id: Some("optional".into()), version_id: None, dependency_type: "optional".into() },
        ];
        // shaders aren't held to the mod loader
        ds[2].loaders = vec!["iris".into()];
        let c = check(&m, &ds, &[]);
        assert_eq!(
            c.problems,
            [
                Problem::WrongGame { project: "AANobbMI".into() },
                Problem::Conflict { project: "AANobbMI".into(), with: "P7dR8mSH".into() },
                Problem::WrongLoader { project: "P7dR8mSH".into() },
                Problem::MissingDep { project: "P7dR8mSH".into(), needs: "fabricapi".into() },
            ]
        );
        // none of these stop a sync: the sharer plays with this very set
        assert!(c.ok());
        assert!(c.downloads.is_empty());
        // Fabric mods run on Quilt
        ds[1].loaders = vec!["fabric".into()];
        assert!(!check(&m, &ds, &[]).problems.contains(&Problem::WrongLoader { project: "P7dR8mSH".into() }));
    }
}
