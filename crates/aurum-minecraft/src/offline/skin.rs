//! Local skins for offline Fabric profiles. The skin client (`sov-skin.jar`) is loaded for the
//! launching player only; nothing here touches other mods or the official launcher's profiles.
use std::path::{Path, PathBuf};

use crate::{mods::ModIndex, Loader, McProfile};

/// Built from `skin-client/`; the only jar ever handed to Fabric.
const JAR: &[u8] = include_bytes!("../../skin-client/sov-skin.jar");
const JAR_NAME: &str = "sov-skin.jar";
/// Modrinth project and Fabric mod id of the old mod that overrides every player's skin.
const OLD_MOD: &str = "dUHrybXD";
const OLD_MOD_ID: &str = "offline-skins";
const LIST_SEP: char = if cfg!(windows) { ';' } else { ':' };

pub const UNSUPPORTED: &str = "Local skins require Fabric 26.2 or 26.3";
pub const SKIN_ERROR: &str = "Choose a 64 × 64 PNG skin under 1 MB";

fn mc_ok(mc: &str) -> bool {
    let parts: Vec<&str> = mc.split('.').collect();
    let num = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    matches!(parts.as_slice(), ["26", "2" | "3"] | ["26", "2" | "3", _]) && parts.iter().all(|s| num(s))
}

pub fn supported(p: &McProfile) -> bool {
    p.loader == Loader::Fabric && mc_ok(&p.mc_version)
}

/// The offline name to skin, or the exact error for an unsupported profile.
pub fn check<'a>(p: &McProfile, name: Option<&'a str>) -> Result<&'a str, String> {
    let name = name.filter(|n| !n.is_empty() && supported(p)).ok_or(UNSUPPORTED)?;
    super::validate(p, name)?;
    Ok(name)
}

/// File stem for a player: case-folded (Windows paths are) and never a reserved device name.
fn stem(name: &str) -> Result<String, String> {
    let s = name.to_ascii_lowercase();
    let reserved = matches!(s.as_str(), "con" | "prn" | "aux" | "nul")
        || ((s.starts_with("com") || s.starts_with("lpt")) && s.len() == 4 && s.as_bytes()[3].is_ascii_digit());
    if reserved || !(3..=16).contains(&s.len()) || !s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
        return Err("Invalid player name".into());
    }
    Ok(s)
}

pub fn valid_png(bytes: &[u8]) -> bool {
    if bytes.len() > 1024 * 1024 {
        return false;
    }
    let Ok(mut decoder) = png::Decoder::new(std::io::Cursor::new(bytes)).read_info() else { return false };
    let info = decoder.info();
    if (info.width, info.height) != (64, 64) || info.animation_control.is_some() {
        return false;
    }
    decoder.next_frame(&mut [0; 64 * 64 * 8]).is_ok()
}

/// Metadata of a regular file (never followed through a link); None when absent.
fn meta(path: &Path) -> Result<Option<std::fs::Metadata>, String> {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_file() => Ok(Some(m)),
        Ok(_) => Err("Invalid skin file".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn read(path: &Path) -> Result<Option<Vec<u8>>, String> {
    let Some(m) = meta(path)? else { return Ok(None) };
    if m.len() > 1024 * 1024 {
        return Err(SKIN_ERROR.into());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    if !valid_png(&bytes) {
        return Err(SKIN_ERROR.into());
    }
    Ok(Some(bytes))
}

/// Skins from before models were stored have no model file and stay classic.
fn read_slim(path: &Path) -> Result<bool, String> {
    let Some(m) = meta(path)? else { return Ok(false) };
    if m.len() > 16 {
        return Err("Invalid skin file".into());
    }
    Ok(std::fs::read(path).map_err(|e| e.to_string())?.trim_ascii() == b"slim")
}

fn write_slim(path: &Path, slim: bool) -> Result<(), String> {
    aurum_library::write_atomic(path, if slim { b"slim" } else { b"classic" }).map_err(|e| e.to_string())
}

/// `<instance>/config/offlineskins`; neither it nor the instance or `config` may be a link.
fn dir_path(instance: &Path) -> Result<PathBuf, String> {
    let config = instance.join("config");
    let dir = config.join("offlineskins");
    if [instance, &config, &dir].iter().any(|p| p.is_symlink()) {
        return Err("Invalid skin folder".into());
    }
    Ok(dir)
}

/// `file` in `dir`, or its legacy mixed-case spelling (older mods kept the typed case, which a
/// case-sensitive filesystem treats as another file).
fn find(dir: &Path, file: &str) -> PathBuf {
    let exact = dir.join(file);
    if exact.symlink_metadata().is_ok() {
        return exact;
    }
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name())
        .filter(|n| n.to_string_lossy().to_ascii_lowercase() == file)
        .min()
        .map_or(exact, |n| dir.join(n))
}

/// Saves `bytes` (or, when None, the backup) as this player's skin. The skin it replaces, with
/// its model, becomes the backup unless both are unchanged. Every path is vetted before any write.
pub fn apply(instance: &Path, name: &str, bytes: Option<Vec<u8>>, slim: Option<bool>) -> Result<(), String> {
    let dir = dir_path(instance)?;
    let stem = stem(name)?;
    let (png, model) = (find(&dir, &format!("{stem}.png")), find(&dir, &format!("{stem}.model")));
    let (bpng, bmodel) = (dir.join(format!("{stem}.png.sov-backup")), dir.join(format!("{stem}.model.sov-backup")));
    let (new, new_slim) = match bytes {
        Some(data) if valid_png(&data) => {
            // The backup is overwritten, so only its path has to be sound.
            meta(&bpng)?;
            meta(&bmodel)?;
            (data, slim.unwrap_or(false))
        }
        Some(_) => return Err(SKIN_ERROR.into()),
        None => (read(&bpng)?.ok_or("No previous skin for this player")?, read_slim(&bmodel)?),
    };
    let (current, current_slim) = (read(&png)?, read_slim(&model)?);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if let Some(current) = current.filter(|c| *c != new || current_slim != new_slim) {
        aurum_library::write_atomic(&bpng, &current).map_err(|e| e.to_string())?;
        write_slim(&bmodel, current_slim)?;
    }
    aurum_library::write_atomic(&png, &new).map_err(|e| e.to_string())?;
    write_slim(&model, new_slim)
}

// Only the PNG and model are shared. Fabric's jar and mods still belong to the instance.
static SKINS: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn shared_root(instance: &Path, name: &str) -> Result<PathBuf, String> {
    let instances = instance.parent().filter(|p| p.ends_with("instances")).ok_or("Invalid skin folder")?;
    let root = instances.parent().ok_or("Invalid skin folder")?;
    if instances.is_symlink() || instance.is_symlink() {
        return Err("Invalid skin folder".into());
    }
    let dir = dir_path(root)?;
    let key = stem(name)?;
    if meta(&dir.join(format!("{key}.png")))?.is_some() {
        return Ok(root.into());
    }

    // Import once, newest valid profile first. Leave the originals and backups untouched.
    let mut old = Vec::new();
    for entry in std::fs::read_dir(instances).into_iter().flatten().flatten() {
        if !entry.file_type().is_ok_and(|t| t.is_dir()) { continue; }
        let Ok(folder) = dir_path(&entry.path()) else { continue };
        let file = find(&folder, &format!("{key}.png"));
        if let Ok(Some(m)) = meta(&file) {
            old.push((m.modified().ok(), file, folder));
        }
    }
    old.sort_unstable();
    for (_, file, folder) in old.into_iter().rev() {
        let Ok(Some(bytes)) = read(&file) else { continue };
        let Ok(slim) = read_slim(&find(&folder, &format!("{key}.model"))) else { continue };
        if let Ok(Some(previous)) = read(&folder.join(format!("{key}.png.sov-backup"))) {
            let model = read_slim(&folder.join(format!("{key}.model.sov-backup"))).unwrap_or(false);
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            meta(&dir.join(format!("{key}.png.sov-backup")))?;
            meta(&dir.join(format!("{key}.model.sov-backup")))?;
            aurum_library::write_atomic(&dir.join(format!("{key}.png.sov-backup")), &previous).map_err(|e| e.to_string())?;
            write_slim(&dir.join(format!("{key}.model.sov-backup")), model)?;
        }
        apply(root, name, Some(bytes), Some(slim))?;
        break;
    }
    Ok(root.into())
}

/// Return the active PNG and arm model so the wardrobe can follow restores and legacy imports.
pub fn shared_skin(instance: &Path, name: &str, change: Option<(Option<Vec<u8>>, Option<bool>)>) -> Result<Option<(Vec<u8>, bool)>, String> {
    let _guard = SKINS.lock().map_err(|e| e.to_string())?;
    let root = shared_root(instance, name)?;
    if let Some((bytes, slim)) = change {
        apply(&root, name, bytes, slim)?;
    }
    let dir = dir_path(&root)?;
    let key = stem(name)?;
    let Some(bytes) = read(&dir.join(format!("{key}.png")))? else { return Ok(None) };
    Ok(Some((bytes, read_slim(&dir.join(format!("{key}.model")))?)))
}

/// The embedded jar in `<instance>/.doki`, rewritten only when it differs.
fn install_jar(instance: &Path) -> Option<PathBuf> {
    let doki = instance.join(".doki");
    if doki.is_symlink() {
        return None;
    }
    std::fs::create_dir_all(&doki).ok()?;
    let jar = doki.join(JAR_NAME);
    if jar.is_symlink() {
        return None;
    }
    // The size is checked first so a huge file is never read.
    let same = jar.metadata().is_ok_and(|m| m.is_file() && m.len() == JAR.len() as u64)
        && std::fs::read(&jar).is_ok_and(|b| b == JAR);
    if !same {
        aurum_library::write_atomic(&jar, JAR).ok()?;
    }
    Some(jar)
}

/// Where the in-game HUD sits; the wire names are the Java mod's `sov.hud.corner` values.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Corner {
    Tl,
    Tr,
    Bl,
    Br,
}

/// Which HUD lines to draw. Only these fixed, validated values ever reach a JVM property.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HudConfig {
    pub fps: bool,
    pub coords: bool,
    pub direction: bool,
    pub clock: bool,
    pub ping: bool,
    pub corner: Corner,
    pub background: bool,
}

impl HudConfig {
    /// No properties when every line is off: the HUD is then not requested at all.
    fn props(&self) -> Vec<String> {
        if !(self.fps || self.coords || self.direction || self.clock || self.ping) {
            return Vec::new();
        }
        let corner = match self.corner {
            Corner::Tl => "tl",
            Corner::Tr => "tr",
            Corner::Bl => "bl",
            Corner::Br => "br",
        };
        let mut props = vec!["-Dsov.hud=true".to_string(), format!("-Dsov.hud.corner={corner}")];
        for (key, on) in [
            ("fps", self.fps),
            ("coords", self.coords),
            ("direction", self.direction),
            ("clock", self.clock),
            ("ping", self.ping),
            ("background", self.background),
        ] {
            if on {
                props.push(format!("-Dsov.hud.{key}=true"));
            }
        }
        props
    }
}

/// The skin properties, only when this player has a valid skin file.
fn skin_props(instance: &Path, name: &str) -> Option<Vec<String>> {
    let stem = stem(name).ok()?;
    let dir = dir_path(instance).ok()?;
    let png = find(&dir, &format!("{stem}.png"));
    read(&png).ok()??;
    let slim = read_slim(&find(&dir, &format!("{stem}.model"))).ok()?;
    if !png.is_absolute() {
        return None;
    }
    Some(vec![
        format!("-Dsov.skin.player={name}"),
        format!("-Dsov.skin.path={}", png.to_str()?),
        format!("-Dsov.skin.slim={slim}"),
    ])
}

/// One `addMods` entry plus whatever the skin and the HUD ask for; None when neither is wanted.
fn client_args(instance: &Path, name: &str, hud: Option<&HudConfig>) -> Option<Vec<String>> {
    let mut props = if instance.parent().is_some_and(|p| p.ends_with("instances")) {
        SKINS.lock().ok().and_then(|_guard| {
            let root = shared_root(instance, name).ok()?;
            skin_props(&root, name)
        })
    } else {
        skin_props(instance, name)
    }.unwrap_or_default();
    props.extend(hud.map(HudConfig::props).unwrap_or_default());
    if props.is_empty() {
        return None;
    }
    let jar = install_jar(instance)?;
    // addMods is a path list: a separator in the path would split it.
    if !jar.is_absolute() || jar.to_str()?.contains(LIST_SEP) {
        return None;
    }
    let mut args = vec![format!("-Dfabric.addMods={}", jar.to_str()?)];
    args.extend(props);
    Some(args)
}

/// JVM arguments (before the main class) for an offline Fabric launch of `name`. The old
/// OfflineSkins mod, when SOV installed it, is switched off for the run only (never deleted).
pub fn launch_args(instance: &Path, name: &str, mc: &str, hud: Option<&HudConfig>) -> Vec<String> {
    let mut args = Vec::new();
    if ModIndex::load(instance).mods.iter().any(|m| m.project_id == OLD_MOD && m.enabled) {
        args.push(format!("-Dfabric.debug.disableModIds={OLD_MOD_ID}"));
    }
    if mc_ok(mc) {
        args.extend(client_args(instance, name, hud).unwrap_or_default());
    }
    args
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(shade: u8) -> Vec<u8> {
        let mut data = Vec::new();
        png::Encoder::new(&mut data, 64, 64).write_header().unwrap().write_image_data(&[shade; 64 * 64]).unwrap();
        data
    }

    fn profile(loader: &str, mc: &str) -> McProfile {
        serde_json::from_value(serde_json::json!({"id":"p","name":"T","kind":"custom","created":0,"mc_version":mc,"loader":loader})).unwrap()
    }

    fn arg<'a>(args: &'a [String], key: &str) -> Option<&'a str> {
        args.iter().find_map(|a| a.strip_prefix(key))
    }

    /// Skin-only launches (shadows the real one, which also takes the HUD).
    fn launch_args(instance: &Path, name: &str, mc: &str) -> Vec<String> {
        super::launch_args(instance, name, mc, None)
    }

    fn hud(fps: bool, corner: Corner) -> HudConfig {
        HudConfig { fps, coords: false, direction: false, clock: false, ping: false, corner, background: false }
    }

    #[test]
    fn hud_alone_loads_the_jar_once_with_fixed_properties() {
        let d = tempfile::tempdir().unwrap();
        let i = d.path();
        let h = HudConfig { fps: true, coords: true, direction: false, clock: true, ping: true, corner: Corner::Br, background: true };
        let a = super::launch_args(i, "Cat", "26.3.1", Some(&h));
        assert_eq!(a.iter().filter(|x| x.starts_with("-Dfabric.addMods=")).count(), 1);
        assert_eq!(arg(&a, "-Dsov.hud="), Some("true"));
        assert_eq!(arg(&a, "-Dsov.hud.corner="), Some("br"));
        for on in ["fps", "coords", "clock", "ping", "background"] {
            assert_eq!(arg(&a, &format!("-Dsov.hud.{on}=")), Some("true"), "{on}");
        }
        assert_eq!(arg(&a, "-Dsov.hud.direction="), None);
        // No skin file: no skin properties, but the jar is on disk.
        assert!(arg(&a, "-Dsov.skin.player=").is_none());
        assert_eq!(std::fs::read(arg(&a, "-Dfabric.addMods=").unwrap()).unwrap(), JAR);
    }

    #[test]
    fn skin_and_hud_share_a_single_addmods() {
        let d = tempfile::tempdir().unwrap();
        let i = d.path();
        apply(i, "Ava", Some(png(1)), None).unwrap();
        let a = super::launch_args(i, "Ava", "26.2", Some(&hud(true, Corner::Tl)));
        assert_eq!(a.iter().filter(|x| x.contains("addMods")).count(), 1);
        assert_eq!(arg(&a, "-Dsov.skin.player="), Some("Ava"));
        assert_eq!(arg(&a, "-Dsov.hud.corner="), Some("tl"));
    }

    #[test]
    fn hud_is_off_without_lines_on_unsupported_versions_or_with_unsafe_paths() {
        let d = tempfile::tempdir().unwrap();
        let i = d.path();
        assert!(super::launch_args(i, "Cat", "26.2", Some(&hud(false, Corner::Tl))).is_empty());
        assert!(super::launch_args(i, "Cat", "26.2", None).is_empty());
        for mc in ["1.21.1", "26.1", "26.4", "26.2-pre1", ""] {
            assert!(super::launch_args(i, "Cat", mc, Some(&hud(true, Corner::Tl))).is_empty(), "{mc}");
        }
        assert!(!i.join(".doki").exists());
        let odd = d.path().join(format!("a{LIST_SEP}b"));
        if std::fs::create_dir(&odd).is_ok() {
            assert!(super::launch_args(&odd, "Cat", "26.2", Some(&hud(true, Corner::Tl))).is_empty());
        }
    }

    #[test]
    fn hud_config_comes_from_strict_json_only() {
        let ok = r#"{"fps":true,"coords":false,"direction":false,"clock":true,"ping":false,"corner":"tr","background":true}"#;
        let h: HudConfig = serde_json::from_str(ok).unwrap();
        assert_eq!((h.fps, h.clock, h.corner, h.background), (true, true, Corner::Tr, true));
        for bad in [
            r#"{"fps":true,"coords":false,"direction":false,"clock":true,"ping":false,"corner":"-Dx=1","background":true}"#,
            r#"{"fps":true,"coords":false,"direction":false,"clock":true,"ping":false,"corner":"tr","background":true,"extra":1}"#,
            r#"{"fps":true}"#,
        ] {
            assert!(serde_json::from_str::<HudConfig>(bad).is_err(), "{bad}");
        }
    }

    fn old_mod(instance: &Path, enabled: bool) {
        std::fs::create_dir_all(instance.join(".doki")).unwrap();
        std::fs::create_dir_all(instance.join("mods")).unwrap();
        std::fs::write(instance.join("mods/o.jar"), b"o").unwrap();
        let e = format!(r#"{{"project_id":"{OLD_MOD}","version_id":"v","file_name":"o.jar","sha512":"h","enabled":{enabled},"bundled":false}}"#);
        std::fs::write(instance.join(".doki/mods.json"), format!(r#"{{"mods":[{e}]}}"#)).unwrap();
    }

    #[test]
    fn only_fabric_26_2_and_26_3_are_supported() {
        for mc in ["26.2", "26.3", "26.2.1", "26.3.10"] {
            assert!(supported(&profile("fabric", mc)), "{mc}");
        }
        for mc in ["26.1", "26.4", "26.20", "26.2.1.1", "26.2-pre1", "126.2", "1.21.1", "26.2.", ""] {
            assert!(!supported(&profile("fabric", mc)), "{mc}");
        }
        assert!(!supported(&profile("vanilla", "26.2")));
        let p = profile("fabric", "1.21.1");
        assert_eq!(check(&p, Some("Ava")).unwrap_err(), "Local skins require Fabric 26.2 or 26.3");
        assert_eq!(check(&profile("fabric", "26.2"), None).unwrap_err(), UNSUPPORTED);
        assert_eq!(check(&profile("fabric", "26.2"), Some("Ava")).unwrap(), "Ava");
        assert!(check(&profile("fabric", "26.2"), Some("a b")).is_err());
    }

    #[test]
    fn png_dimensions_and_data_are_checked() {
        assert!(valid_png(&png(0)));
        assert!(!valid_png(&png(0)[..32]));
        assert!(!valid_png(b"not an image"));
        let mut tiny = Vec::new();
        png::Encoder::new(&mut tiny, 1, 1).write_header().unwrap().write_image_data(&[0]).unwrap();
        assert!(!valid_png(&tiny));
    }

    #[test]
    fn unsafe_player_paths_are_refused() {
        for n in ["CON", "nul", "Com1", "lpt9", "..", "a/b", "a\\b", "ab", "x".repeat(17).as_str()] {
            assert!(stem(n).is_err(), "{n}");
        }
        assert_eq!(stem("Ava_1").unwrap(), "ava_1");
        let d = tempfile::tempdir().unwrap();
        assert!(apply(d.path(), "../evil", Some(png(1)), None).is_err());
    }

    #[test]
    fn shared_skin_migrates_and_restores_across_existing_and_future_profiles() {
        let d = tempfile::tempdir().unwrap();
        let instances = d.path().join("instances");
        let a = instances.join("a");
        let b = instances.join("b");
        apply(&a, "Ava", Some(png(1)), None).unwrap();
        apply(&b, "Ava", Some(png(2)), None).unwrap();
        apply(&b, "Ava", Some(png(3)), Some(true)).unwrap();
        let old = a.join("config/offlineskins/ava.png");
        std::fs::OpenOptions::new().write(true).open(&old).unwrap().set_modified(std::time::SystemTime::UNIX_EPOCH).unwrap();
        assert_eq!(shared_skin(&a, "ava", None).unwrap(), Some((png(3), true)));
        shared_skin(&a, "Ava", Some((None, None))).unwrap();
        assert_eq!(shared_skin(&b, "AVA", None).unwrap(), Some((png(2), false)));
        shared_skin(&b, "ava", Some((Some(png(4)), Some(true)))).unwrap();
        for instance in [&a, &b, &instances.join("new")] {
            let args = launch_args(instance, "Ava", "26.3");
            assert_eq!(std::fs::read(arg(&args, "-Dsov.skin.path=").unwrap()).unwrap(), png(4));
            assert_eq!(arg(&args, "-Dsov.skin.slim="), Some("true"));
            assert!(launch_args(instance, "Bob", "26.3").is_empty());
        }
        assert_eq!(std::fs::read(old).unwrap(), png(1));
        shared_skin(&a, "Ava", Some((None, None))).unwrap();
        assert_eq!(shared_skin(&b, "ava", None).unwrap(), Some((png(2), false)));
    }

    #[test]
    fn two_accounts_stay_isolated_and_only_the_launching_one_is_attached() {
        let d = tempfile::tempdir().unwrap();
        let i = d.path();
        apply(i, "Ava", Some(png(1)), Some(true)).unwrap();
        apply(i, "Bob", Some(png(2)), None).unwrap();
        let ava = launch_args(i, "Ava", "26.2.1");
        let bob = launch_args(i, "Bob", "26.3");
        assert_eq!(arg(&ava, "-Dsov.skin.player="), Some("Ava"));
        assert_eq!(arg(&ava, "-Dsov.skin.slim="), Some("true"));
        assert_eq!(arg(&bob, "-Dsov.skin.player="), Some("Bob"));
        assert_eq!(arg(&bob, "-Dsov.skin.slim="), Some("false"));
        let (pa, pb) = (arg(&ava, "-Dsov.skin.path=").unwrap(), arg(&bob, "-Dsov.skin.path=").unwrap());
        assert_eq!(std::fs::read(pa).unwrap(), png(1));
        assert_eq!(std::fs::read(pb).unwrap(), png(2));
        let jar = arg(&ava, "-Dfabric.addMods=").unwrap();
        assert!(Path::new(jar).is_absolute() && Path::new(jar).starts_with(i.join(".doki")));
        assert_eq!(std::fs::read(jar).unwrap(), JAR);
        // A third user without a skin gets nothing: no jar argument, no override.
        assert!(launch_args(i, "Cat", "26.2").is_empty());
        // Unsupported versions never attach the client.
        assert!(launch_args(i, "Ava", "1.21.1").is_empty());
    }

    #[test]
    fn old_offline_skins_is_disabled_for_the_run_without_touching_files() {
        let d = tempfile::tempdir().unwrap();
        let i = d.path();
        old_mod(i, true);
        let want = "-Dfabric.debug.disableModIds=offline-skins";
        // A user without a skin, and an unsupported version, still lose the global override.
        assert_eq!(launch_args(i, "Cat", "26.2"), [want]);
        assert_eq!(launch_args(i, "Cat", "1.21.1"), [want]);
        // A legacy PNG (no model file) keeps working as classic.
        let dir = i.join("config/offlineskins");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Ava.png"), png(3)).unwrap();
        let args = launch_args(i, "Ava", "26.2");
        assert_eq!(args[0], want);
        assert_eq!(arg(&args, "-Dsov.skin.slim="), Some("false"));
        assert!(i.join("mods/o.jar").exists() && !i.join("mods/o.jar.disabled").exists());
        // An off mod or no mod at all adds nothing.
        old_mod(i, false);
        assert!(launch_args(i, "Cat", "26.2").is_empty());
    }

    #[test]
    fn backup_and_restore_keep_the_model_too() {
        let d = tempfile::tempdir().unwrap();
        let i = d.path();
        apply(i, "Ava", Some(png(1)), Some(true)).unwrap();
        assert!(!i.join("config/offlineskins/ava.png.sov-backup").exists());
        apply(i, "Ava", Some(png(2)), Some(false)).unwrap();
        apply(i, "Ava", Some(png(2)), Some(false)).unwrap();
        apply(i, "Ava", None, None).unwrap();
        let a = launch_args(i, "Ava", "26.2");
        assert_eq!(std::fs::read(arg(&a, "-Dsov.skin.path=").unwrap()).unwrap(), png(1));
        assert_eq!(arg(&a, "-Dsov.skin.slim="), Some("true"));
        // The skin just replaced is the new backup, so restoring again swaps back.
        apply(i, "Ava", None, None).unwrap();
        let a = launch_args(i, "Ava", "26.2");
        assert_eq!(std::fs::read(arg(&a, "-Dsov.skin.path=").unwrap()).unwrap(), png(2));
        assert_eq!(arg(&a, "-Dsov.skin.slim="), Some("false"));
        // Same PNG, other model: the previous model is backed up and restorable.
        apply(i, "Ava", Some(png(2)), Some(true)).unwrap();
        assert_eq!(arg(&launch_args(i, "Ava", "26.2"), "-Dsov.skin.slim="), Some("true"));
        let b = i.join("config/offlineskins/ava.png.sov-backup");
        assert_eq!(read(&b).unwrap().unwrap(), png(2));
        assert!(!read_slim(&i.join("config/offlineskins/ava.model.sov-backup")).unwrap());
        apply(i, "Ava", None, None).unwrap();
        assert_eq!(arg(&launch_args(i, "Ava", "26.2"), "-Dsov.skin.slim="), Some("false"));
        assert!(apply(i, "Bob", None, None).is_err());
        assert!(apply(i, "Ava", Some(b"junk".to_vec()), None).is_err());
    }

    #[test]
    fn bad_model_or_backup_paths_fail_before_the_skin_changes() {
        let d = tempfile::tempdir().unwrap();
        let i = d.path();
        apply(i, "Ava", Some(png(1)), None).unwrap();
        let dir = i.join("config/offlineskins");
        let png_now = || std::fs::read(dir.join("ava.png")).unwrap();
        // Oversized model, then a folder where the backup model belongs.
        std::fs::write(dir.join("ava.model"), vec![b'x'; 4096]).unwrap();
        assert!(apply(i, "Ava", Some(png(2)), None).is_err());
        assert_eq!(png_now(), png(1));
        std::fs::write(dir.join("ava.model"), b"classic").unwrap();
        std::fs::create_dir(dir.join("ava.model.sov-backup")).unwrap();
        assert!(apply(i, "Ava", Some(png(2)), None).is_err());
        assert_eq!(png_now(), png(1));
        // A bad model also keeps the client off at launch.
        std::fs::write(dir.join("ava.model"), vec![b'x'; 4096]).unwrap();
        assert!(launch_args(i, "Ava", "26.2").is_empty());
    }

    #[test]
    fn legacy_mixed_case_files_are_used_and_replaced_in_place() {
        let d = tempfile::tempdir().unwrap();
        let i = d.path();
        let dir = i.join("config/offlineskins");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Ava.png"), png(3)).unwrap();
        std::fs::write(dir.join("Ava.model"), b"slim").unwrap();
        let a = launch_args(i, "Ava", "26.2");
        assert_eq!(std::fs::read(arg(&a, "-Dsov.skin.path=").unwrap()).unwrap(), png(3));
        assert_eq!(arg(&a, "-Dsov.skin.slim="), Some("true"));
        apply(i, "Ava", Some(png(4)), Some(false)).unwrap();
        let names: Vec<String> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_lowercase()).collect();
        assert_eq!(names.iter().filter(|n| *n == "ava.png" || *n == "ava.model").count(), 2);
        let a = launch_args(i, "Ava", "26.2");
        assert_eq!(std::fs::read(arg(&a, "-Dsov.skin.path=").unwrap()).unwrap(), png(4));
        assert_eq!(arg(&a, "-Dsov.skin.slim="), Some("false"));
    }

    #[test]
    fn a_path_list_separator_or_link_disables_the_client() {
        let d = tempfile::tempdir().unwrap();
        let odd = d.path().join(format!("a{LIST_SEP}b"));
        if std::fs::create_dir(&odd).is_ok() {
            apply(&odd, "Ava", Some(png(1)), None).unwrap();
            assert!(launch_args(&odd, "Ava", "26.2").is_empty());
        }
        let i = d.path().join("inst");
        apply(&i, "Ava", Some(png(1)), None).unwrap();
        let real = i.join("config/offlineskins/ava.png");
        let moved = i.join("config/offlineskins/real.png");
        std::fs::rename(&real, &moved).unwrap();
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(&moved, &real).is_ok();
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&moved, &real).is_ok();
        if linked {
            assert!(launch_args(&i, "Ava", "26.2").is_empty());
            assert!(apply(&i, "Ava", Some(png(2)), None).is_err());
        }
        // The instance folder itself may not be a link either.
        let alias = d.path().join("alias");
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_dir(&i, &alias).is_ok();
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&i, &alias).is_ok();
        if linked {
            assert!(apply(&alias, "Bob", Some(png(1)), None).is_err());
            assert!(launch_args(&alias, "Ava", "26.2").is_empty());
        }
    }
}
