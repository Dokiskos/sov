//! The system-wide hotkeys of the Social overlay and the music panel: checked against each other
//! and the clip keys, registered at start and rebound on save without a restart.

use aurum_library::{ClipSettings, HotKeys};
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::commands::SharedState;

/// (accelerator, action, name in messages); "social" opens the overlay, the rest drive the music panel.
fn actions(k: &HotKeys) -> [(&str, &'static str, &'static str); 7] {
    [
        (&k.social, "social", "the Social overlay"),
        (&k.show, "show", "show music panel"),
        (&k.toggle, "toggle", "play/pause"),
        (&k.previous, "previous", "previous track"),
        (&k.next, "next", "next track"),
        (&k.panel, "panel", "the overlay resume tab"),
        (&k.frame, "frame", "the smoothness engine"),
    ]
}

/// Only the panel and smoothness-engine keys may be left unbound.
fn unbound(key: &str, action: &str) -> bool {
    matches!(action, "panel" | "frame") && key.is_empty()
}

fn register(app: &AppHandle, key: &str, action: &'static str) -> Result<Shortcut, String> {
    match action {
        "social" => crate::overlay::register_key(app, key, "social"),
        "show" => crate::overlay::register_key(app, key, "music"),
        "panel" => crate::overlay::register_key(app, key, "resume"),
        "frame" => crate::frame::register_key(app, key),
        _ => crate::media::register_key(app, key, action),
    }
}

/// Each key must parse, not be a bare letter (it would block typing everywhere), and differ from
/// the others and from every clip key, whether clips are on or not.
pub fn check(k: &HotKeys, c: &ClipSettings) -> Result<(), String> {
    let mut used: Vec<(_, &str)> = c.keys.iter().filter_map(|o| Some((o.hotkey.parse::<Shortcut>().ok()?.id(), "a clip key"))).collect();
    for (key, action, name) in actions(k) {
        if unbound(key, action) {
            continue;
        }
        let s: Shortcut = key.parse().map_err(|e| format!("Hotkey {key}: {e}"))?;
        let f_key = format!("{:?}", s.key).strip_prefix('F').is_some_and(|n| n.parse::<u8>().is_ok());
        if s.mods.is_empty() && !f_key {
            return Err(format!("{key} needs Ctrl, Alt or Shift, or be an F key"));
        }
        if let Some((_, who)) = used.iter().find(|(id, _)| *id == s.id()) {
            return Err(format!("{key} is already used by {who}"));
        }
        used.push((s.id(), name));
    }
    Ok(())
}

pub fn register_at_start(app: &AppHandle) {
    let state = app.state::<SharedState>();
    let k = state.lock().map(|s| s.store.hotkeys.clone()).unwrap_or_default();
    for (key, action, _) in actions(&k) {
        if unbound(key, action) {
            continue;
        }
        if let Err(e) = register(app, key, action) {
            log::warn!("hotkeys: not registered: {e}");
        }
    }
}

/// Rebinds the keys that changed. If one cannot be taken, the keys taken so far are released
/// and the old ones come back; keys that did not change are never touched.
pub fn apply(app: &AppHandle, old: &HotKeys, new: &HotKeys) -> Result<(), String> {
    let (o, n) = (actions(old), actions(new));
    let changed: Vec<usize> = (0..o.len()).filter(|&i| o[i].0 != n[i].0).collect();
    let gs = app.global_shortcut();
    for &i in &changed {
        if let Ok(s) = o[i].0.parse::<Shortcut>() {
            let _ = gs.unregister(s);
        }
    }
    let mut owned = Vec::new();
    for &i in &changed {
        if unbound(n[i].0, n[i].1) {
            continue;
        }
        match register(app, n[i].0, n[i].1) {
            Ok(s) => owned.push(s),
            Err(e) => {
                for s in owned {
                    let _ = gs.unregister(s);
                }
                for &j in &changed {
                    if !unbound(o[j].0, o[j].1) {
                        let _ = register(app, o[j].0, o[j].1);
                    }
                }
                return Err(format!("Could not use {e}. Another program may hold it."));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use aurum_library::ClipKey;

    fn keys(social: &str) -> HotKeys {
        HotKeys { social: social.into(), ..Default::default() }
    }

    fn clips(hotkey: &str, enabled: bool) -> ClipSettings {
        ClipSettings { enabled, keys: vec![ClipKey { hotkey: hotkey.into(), seconds: 30 }], ..Default::default() }
    }

    #[test]
    fn the_defaults_are_valid_next_to_the_default_clip_key() {
        assert!(check(&HotKeys::default(), &ClipSettings::default()).is_ok());
    }

    #[test]
    fn a_key_equal_to_another_is_refused_whatever_its_spelling() {
        let k = HotKeys { show: "Alt+Ctrl+m".into(), ..keys("Ctrl+Alt+M") };
        assert!(check(&k, &ClipSettings::default()).unwrap_err().contains("already used"));
    }

    #[test]
    fn a_clip_key_and_a_hotkey_conflict_both_ways_even_with_clips_off() {
        let on_f8 = keys("F8");
        assert!(check(&on_f8, &clips("F5", false)).is_ok());
        assert!(check(&on_f8, &clips("F8", false)).unwrap_err().contains("a clip key"));
        assert!(check(&HotKeys::default(), &clips("ctrl+alt+space", true)).is_err());
    }

    #[test]
    fn bare_letters_are_refused_but_f_keys_and_combos_pass() {
        assert!(check(&keys("S"), &ClipSettings::default()).is_err());
        assert!(check(&keys("Space"), &ClipSettings::default()).is_err());
        assert!(check(&keys("not a key"), &ClipSettings::default()).is_err());
        assert!(check(&keys("F2"), &ClipSettings::default()).is_ok());
        assert!(check(&keys("Shift+S"), &ClipSettings::default()).is_ok());
    }

    #[test]
    fn the_f_key_preset_is_valid_and_leaves_the_default_clip_key_alone() {
        let preset = HotKeys { social: "F2".into(), show: "F3".into(), toggle: "F4".into(), previous: "F5".into(), next: "F6".into(), panel: String::new(), frame: String::new() };
        assert!(check(&preset, &ClipSettings::default()).is_ok());
    }

    #[test]
    fn only_the_panel_key_may_be_empty() {
        assert!(check(&HotKeys::default(), &ClipSettings::default()).is_ok());
        assert!(check(&HotKeys { panel: "F7".into(), ..Default::default() }, &ClipSettings::default()).is_ok());
        assert!(check(&HotKeys { panel: "Ctrl+Alt+S".into(), ..Default::default() }, &ClipSettings::default()).unwrap_err().contains("already used"));
        assert!(check(&keys(""), &ClipSettings::default()).is_err());
    }

    #[test]
    fn the_smoothness_key_may_be_empty_but_not_taken() {
        assert!(check(&HotKeys { frame: String::new(), ..Default::default() }, &ClipSettings::default()).is_ok());
        assert!(check(&HotKeys { frame: "Ctrl+Alt+M".into(), ..Default::default() }, &ClipSettings::default()).unwrap_err().contains("already used"));
        assert!(check(&HotKeys { frame: "F8".into(), ..Default::default() }, &clips("F8", true)).is_err());
    }
}
