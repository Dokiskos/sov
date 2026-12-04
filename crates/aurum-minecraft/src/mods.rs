//! Mod indeksi (`<instance>/.doki/mods.json`) ve geri alma.
//!
//! Geri alma düzeni: `<instance>/.doki/history/<unix>-<etiket>/` altında
//! - `mods.json`: o andaki indeksin kopyası (yoksa dosya da yok),
//! - `listing.json`: o anda `mods/` içindeki dosya adları (`.disabled` dahil),
//! - `jars/`: sonradan kaldırılan ya da değiştirilen jar dosyaları (silinmez,
//!   en yeni kayda taşınır; kayıt yoksa `kaldir` etiketli bir kayıt açılır).
//!
//! `undo_last`: eksik dosyaları (önce `.disabled` karşılığı yeniden adlandırılarak,
//! yoksa `jars/` içinden) geri koyar, listede olmayanları siler, `mods.json`
//! dosyasını yükler ve kullanılan kaydı siler. En yeni 10 kayıt tutulur.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::modrinth::ModFile;
use crate::McError;

const KEEP: usize = 10;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ModEntry {
    pub project_id: String,
    pub version_id: String,
    pub file_name: String,
    pub sha512: String,
    pub enabled: bool,
    pub bundled: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct ModIndex {
    #[serde(default)]
    pub mods: Vec<ModEntry>,
    #[serde(skip)]
    instance: PathBuf,
}

fn index_path(instance: &Path) -> PathBuf {
    instance.join(".doki").join("mods.json")
}

fn mods_dir(instance: &Path) -> PathBuf {
    instance.join("mods")
}

fn history_dir(instance: &Path) -> PathBuf {
    instance.join(".doki").join("history")
}

fn disk_name(e: &ModEntry) -> String {
    if e.enabled {
        e.file_name.clone()
    } else {
        format!("{}.disabled", e.file_name)
    }
}

/// (unix, yol) çiftleri, eskiden yeniye.
fn snapshots(instance: &Path) -> Vec<(u64, PathBuf)> {
    let mut v: Vec<(u64, PathBuf)> = std::fs::read_dir(history_dir(instance))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            let t = n.split('-').next()?.parse().ok()?;
            Some((t, e.path()))
        })
        .collect();
    v.sort();
    v
}

pub fn snapshot(instance: &Path, label: &str) -> Result<(), McError> {
    let label: String = label
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let mut ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    // Aynı saniyede birden çok kayıt olursa sıra bozulmasın.
    if let Some((last, _)) = snapshots(instance).last() {
        if ts <= *last {
            ts = last + 1;
        }
    }
    let dir = history_dir(instance).join(format!("{ts}-{label}"));
    std::fs::create_dir_all(dir.join("jars"))?;
    let ip = index_path(instance);
    if ip.exists() {
        std::fs::copy(&ip, dir.join("mods.json"))?;
    }
    let mut names: Vec<String> = std::fs::read_dir(mods_dir(instance))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_file())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    names.sort();
    aurum_library::write_atomic(&dir.join("listing.json"), &serde_json::to_vec_pretty(&names).map_err(|e| McError::Invalid(e.to_string()))?)?;
    let all = snapshots(instance);
    for (_, p) in all.iter().take(all.len().saturating_sub(KEEP)) {
        let _ = std::fs::remove_dir_all(p);
    }
    Ok(())
}

/// Bir mod dosyasını en yeni kaydın `jars/` klasörüne taşır (silmez).
fn stash(instance: &Path, file: &Path) -> Result<(), McError> {
    if !file.exists() {
        return Ok(());
    }
    if snapshots(instance).is_empty() {
        snapshot(instance, "kaldir")?;
    }
    let (_, dir) = snapshots(instance).pop().expect("kayıt var");
    let jars = dir.join("jars");
    std::fs::create_dir_all(&jars)?;
    let name = file.file_name().expect("dosya adı");
    std::fs::rename(file, jars.join(name))?;
    Ok(())
}

pub fn undo_last(instance: &Path) -> Result<(), McError> {
    let (_, dir) = snapshots(instance)
        .pop()
        .ok_or_else(|| McError::NotFound("geri alınacak kayıt yok".into()))?;
    let listing: Vec<String> = serde_json::from_slice(&std::fs::read(dir.join("listing.json"))?)
        .map_err(|e| McError::Invalid(format!("kayıt okunamadı: {e}")))?;
    let mods = mods_dir(instance);
    std::fs::create_dir_all(&mods)?;
    for name in &listing {
        let target = mods.join(name);
        if target.exists() {
            continue;
        }
        let alt = match name.strip_suffix(".disabled") {
            Some(base) => mods.join(base),
            None => mods.join(format!("{name}.disabled")),
        };
        let saved = dir.join("jars").join(name);
        if alt.exists() {
            std::fs::rename(alt, target)?;
        } else if saved.exists() {
            std::fs::rename(saved, target)?;
        }
    }
    for e in std::fs::read_dir(&mods)?.flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        if e.path().is_file() && !listing.contains(&n) {
            std::fs::remove_file(e.path())?;
        }
    }
    let ip = index_path(instance);
    let saved = dir.join("mods.json");
    if saved.exists() {
        if let Some(p) = ip.parent() {
            std::fs::create_dir_all(p)?;
        }
        aurum_library::write_atomic(&ip, &std::fs::read(saved)?)?;
    } else if ip.exists() {
        std::fs::remove_file(&ip)?;
    }
    std::fs::remove_dir_all(dir)?;
    Ok(())
}

impl ModIndex {
    /// Eksik ya da bozuk dosya -> boş indeks.
    pub fn load(instance: &Path) -> Self {
        let mut idx: ModIndex = std::fs::read(index_path(instance))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        idx.instance = instance.to_path_buf();
        idx
    }

    pub fn save(&self, instance: &Path) -> Result<(), McError> {
        let p = index_path(instance);
        if let Some(d) = p.parent() {
            std::fs::create_dir_all(d)?;
        }
        aurum_library::write_atomic(&p, &serde_json::to_vec_pretty(self).map_err(|e| McError::Invalid(e.to_string()))?)?;
        Ok(())
    }

    /// Aynı `project_id` varsa değiştirir; eski jar (adı farklıysa) kayda taşınır.
    /// İndeksi diske yazar.
    pub fn add(&mut self, files: Vec<ModFile>, bundled: bool) {
        for f in files {
            if let Some(i) = self.mods.iter().position(|m| m.project_id == f.project_id) {
                let old = self.mods.remove(i);
                if old.file_name != f.file_name {
                    let _ = stash(&self.instance, &mods_dir(&self.instance).join(disk_name(&old)));
                }
            }
            self.mods.push(ModEntry {
                project_id: f.project_id,
                version_id: f.version_id,
                file_name: f.file_name,
                sha512: f.sha512,
                enabled: true,
                bundled,
            });
        }
        let _ = self.save(&self.instance);
    }

    pub fn set_enabled(&mut self, instance: &Path, project_id: &str, on: bool) -> Result<(), McError> {
        let e = self
            .mods
            .iter_mut()
            .find(|m| m.project_id == project_id)
            .ok_or_else(|| McError::NotFound(format!("{project_id} kurulu değil")))?;
        if e.enabled != on {
            let from = mods_dir(instance).join(disk_name(e));
            e.enabled = on;
            let to = mods_dir(instance).join(disk_name(e));
            if from.exists() {
                std::fs::rename(from, to)?;
            }
        }
        self.save(instance)
    }

    pub fn remove(&mut self, instance: &Path, project_id: &str) -> Result<(), McError> {
        let i = self
            .mods
            .iter()
            .position(|m| m.project_id == project_id)
            .ok_or_else(|| McError::NotFound(format!("{project_id} kurulu değil")))?;
        if self.mods[i].bundled {
            return Err(McError::Invalid(
                "Modpack ile gelen mod kaldırılamaz, yalnızca devre dışı bırakılabilir".into(),
            ));
        }
        let e = self.mods.remove(i);
        stash(instance, &mods_dir(instance).join(disk_name(&e)))?;
        self.save(instance)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modrinth::ModFile;
    use std::fs;

    fn mf(id: &str, name: &str) -> ModFile {
        ModFile { project_id: id.into(), version_id: "v".into(), file_name: name.into(), url: String::new(), sha512: "h".into(), size: 1 }
    }

    fn setup() -> (tempfile::TempDir, std::path::PathBuf) {
        let d = tempfile::tempdir().unwrap();
        let inst = d.path().to_path_buf();
        fs::create_dir_all(inst.join("mods")).unwrap();
        (d, inst)
    }

    #[test]
    fn toggle_renames_file() {
        let (_d, inst) = setup();
        fs::write(inst.join("mods/a.jar"), "A").unwrap();
        let mut idx = ModIndex::load(&inst);
        idx.add(vec![mf("a", "a.jar")], false);
        idx.set_enabled(&inst, "a", false).unwrap();
        assert!(inst.join("mods/a.jar.disabled").exists() && !inst.join("mods/a.jar").exists());
        assert!(!ModIndex::load(&inst).mods[0].enabled);
        idx.set_enabled(&inst, "a", true).unwrap();
        assert!(inst.join("mods/a.jar").exists());
    }

    #[test]
    fn bundled_cannot_be_removed() {
        let (_d, inst) = setup();
        fs::write(inst.join("mods/a.jar"), "A").unwrap();
        let mut idx = ModIndex::load(&inst);
        idx.add(vec![mf("a", "a.jar")], true);
        assert!(matches!(idx.remove(&inst, "a"), Err(crate::McError::Invalid(_))));
        assert!(inst.join("mods/a.jar").exists());
    }

    #[test]
    fn undo_restores_previous_mods() {
        let (_d, inst) = setup();
        fs::write(inst.join("mods/a.jar"), "A").unwrap();
        let mut idx = ModIndex::load(&inst);
        idx.add(vec![mf("a", "a.jar")], false);
        idx.save(&inst).unwrap();
        snapshot(&inst, "kur").unwrap();
        fs::write(inst.join("mods/b.jar"), "B").unwrap();
        idx.add(vec![mf("b", "b.jar")], false);
        idx.remove(&inst, "a").unwrap();
        assert!(!inst.join("mods/a.jar").exists());
        undo_last(&inst).unwrap();
        assert_eq!(fs::read(inst.join("mods/a.jar")).unwrap(), b"A");
        assert!(!inst.join("mods/b.jar").exists());
        let l = ModIndex::load(&inst);
        assert_eq!(l.mods.len(), 1);
        assert_eq!(l.mods[0].project_id, "a");
    }

    #[test]
    fn undo_reverts_toggle_and_prunes_to_ten() {
        let (_d, inst) = setup();
        fs::write(inst.join("mods/a.jar"), "A").unwrap();
        let mut idx = ModIndex::load(&inst);
        idx.add(vec![mf("a", "a.jar")], false);
        idx.save(&inst).unwrap();
        snapshot(&inst, "t").unwrap();
        idx.set_enabled(&inst, "a", false).unwrap();
        undo_last(&inst).unwrap();
        assert!(inst.join("mods/a.jar").exists());
        assert!(ModIndex::load(&inst).mods[0].enabled);
        for _ in 0..13 {
            snapshot(&inst, "x").unwrap();
        }
        assert_eq!(fs::read_dir(inst.join(".doki/history")).unwrap().count(), 10);
    }
}
