//! The disk side of a sync's settings files and of a profile's own jars, kept here so it is
//! tested on every platform.

use std::path::Path;

/// Writes `bytes` to a temporary file beside `path`, then moves it into place.
fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension(format!("{}sync-part", path.extension().map(|e| format!("{}.", e.to_string_lossy())).unwrap_or_default()));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// Jars in a `mods/` folder (on or off) that aren't in `known`: added by hand or imported.
pub fn loose_jars(mods: &Path, known: &[&str]) -> Vec<String> {
    let mut out: Vec<String> = std::fs::read_dir(mods)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_file())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .map(|n| n.strip_suffix(".disabled").map(str::to_string).unwrap_or(n))
        .filter(|n| n.to_ascii_lowercase().ends_with(".jar") && !known.contains(&n.as_str()) && crate::file_name(n, &[".jar"]))
        .collect();
    out.sort();
    out.dedup();
    out
}

/// Settings files under `config/`, small text files only (the filter picks what may travel).
pub fn config_files(instance: &Path) -> Vec<(String, Vec<u8>)> {
    let root = instance.join("config");
    let mut out = Vec::new();
    let mut stack = vec![(root.clone(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let Ok(t) = e.file_type() else { continue };
            // never follow a link out of the profile
            if t.is_symlink() {
                continue;
            }
            let p = e.path();
            if t.is_dir() && depth < 5 {
                stack.push((p, depth + 1));
            } else if t.is_file() && e.metadata().is_ok_and(|m| m.len() as usize <= crate::CONFIG_FILE_MAX) && out.len() < 2000 {
                let Ok(rel) = p.strip_prefix(instance) else { continue };
                let rel = rel.to_string_lossy().replace('\\', "/");
                if let Ok(b) = std::fs::read(&p) {
                    out.push((rel, b));
                }
            }
        }
    }
    out
}

/// Writes shared settings files; any file they replace is copied to `backup` first.
pub fn write_configs(instance: &Path, configs: &[crate::Config], backup: &Path) -> std::io::Result<()> {
    let _ = std::fs::remove_dir_all(backup);
    std::fs::create_dir_all(backup)?;
    let mut added = Vec::new();
    for c in configs {
        // checked in `parse`; checked again here, right before the write
        if !crate::safe_config(&c.path, &c.text) {
            return Err(std::io::Error::other(crate::BAD));
        }
        let target = instance.join(&c.path);
        if target.is_file() {
            let b = backup.join(&c.path);
            if let Some(d) = b.parent() {
                std::fs::create_dir_all(d)?;
            }
            std::fs::copy(&target, &b)?;
        } else {
            added.push(c.path.clone());
        }
        if let Some(d) = target.parent() {
            std::fs::create_dir_all(d)?;
        }
        write_atomic(&target, c.text.as_bytes())?;
    }
    let list = serde_json::to_vec(&added).map_err(|e| std::io::Error::other(e.to_string()))?;
    std::fs::write(backup.join(".added.json"), list)?;
    Ok(())
}

/// Puts settings back as `write_configs` found them.
pub fn restore_configs(instance: &Path, backup: &Path) {
    let added: Vec<String> = std::fs::read(backup.join(".added.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    for p in added.iter().filter(|p| crate::safe_config(p, "")) {
        let _ = std::fs::remove_file(instance.join(p));
    }
    let mut stack = vec![backup.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else if let Ok(rel) = p.strip_prefix(backup) {
                if rel != Path::new(".added.json") {
                    let _ = std::fs::copy(&p, instance.join(rel));
                }
            }
        }
    }
    let _ = std::fs::remove_dir_all(backup);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Config;

    #[test]
    fn settings_written_by_a_sync_go_back_when_it_fails() {
        let d = tempfile::tempdir().unwrap();
        let inst = d.path();
        std::fs::create_dir_all(inst.join("config/create")).unwrap();
        std::fs::write(inst.join("config/create/client.toml"), "mine = 1").unwrap();
        let backup = inst.join(".doki/sync-config-backup");
        let configs = vec![
            Config { path: "config/create/client.toml".into(), text: "theirs = 2".into() },
            Config { path: "config/sodium-options.json".into(), text: "{}".into() },
        ];
        write_configs(inst, &configs, &backup).unwrap();
        assert_eq!(std::fs::read_to_string(inst.join("config/create/client.toml")).unwrap(), "theirs = 2");
        assert!(inst.join("config/sodium-options.json").is_file());
        restore_configs(inst, &backup);
        assert_eq!(std::fs::read_to_string(inst.join("config/create/client.toml")).unwrap(), "mine = 1");
        assert!(!inst.join("config/sodium-options.json").exists());
        assert!(!backup.exists());
        // no temporary files left beside the settings
        let left: Vec<_> = std::fs::read_dir(inst.join("config")).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(left.len(), 1);
    }

    #[test]
    fn a_settings_file_that_isnt_safe_is_never_written() {
        let d = tempfile::tempdir().unwrap();
        let bad = vec![Config { path: "config/../options.txt".into(), text: "x".into() }];
        assert!(write_configs(d.path(), &bad, &d.path().join("b")).is_err());
        assert!(!d.path().join("options.txt").exists());
    }

    #[test]
    fn a_profiles_settings_are_read_from_config_only() {
        let d = tempfile::tempdir().unwrap();
        let inst = d.path();
        std::fs::create_dir_all(inst.join("config/deep/er")).unwrap();
        std::fs::write(inst.join("config/a.json"), "{}").unwrap();
        std::fs::write(inst.join("config/deep/er/b.toml"), "x=1").unwrap();
        std::fs::write(inst.join("config/big.json"), "x".repeat(crate::CONFIG_FILE_MAX + 1)).unwrap();
        std::fs::write(inst.join("options.txt"), "lastServer:1.2.3.4").unwrap();
        let mut got: Vec<String> = config_files(inst).into_iter().map(|(p, _)| p).collect();
        got.sort();
        assert_eq!(got, ["config/a.json", "config/deep/er/b.toml"]);
    }

    #[test]
    fn loose_jars_are_the_ones_the_mod_list_doesnt_know() {
        let d = tempfile::tempdir().unwrap();
        for n in ["mine.jar", "off.jar.disabled", "notes.txt", "known.jar"] {
            std::fs::write(d.path().join(n), "x").unwrap();
        }
        assert_eq!(loose_jars(d.path(), &["known.jar"]), ["mine.jar", "off.jar"]);
    }
}
