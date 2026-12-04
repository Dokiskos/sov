use std::collections::HashSet;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use super::{cmp_loader_version, JavaFinder, LoaderMeta};
use crate::mojang::http;
use crate::{Loader, McError, Official};

const TIMEOUT: Duration = Duration::from_secs(600);

const NO_JAVA: &str = "Java bulunamadı. Resmî launcher'da bu sürümü bir kez açman gerekiyor, sonra tekrar dene.";

/// Forge: sürüm `<mc>-<forge>` biçiminde. NeoForge: `<X>.<Y>.<build>` (1.X.Y için) veya
/// `26.<minor>.<patch>.<build>`.
///
/// NeoForge önek kuralı gerçek metadata (maven.neoforged.net, 2026-12) ile doğrulandı:
/// - 1.21.1 -> `21.1.`, 1.21 -> `21.0.` (patch yoksa 0).
/// - 26.x: sürüm `26.<minor>.<patch>.<build>`; MC `26.1.2` -> `26.1.2.`, MC `26.1` -> `26.1.0.`
///   (patch yoksa 0; yoksa `26.1.` önceki yama sürümlerini de yakalardı).
/// - `26.1.0.0-alpha.N+snapshot-N` gibi ön sürümler listeden çıkarılır.
fn neoforge_prefix(mc: &str) -> Option<String> {
    let p: Vec<&str> = mc.split('.').collect();
    match p.as_slice() {
        ["1", x, rest @ ..] if rest.len() <= 1 => {
            let x: u32 = x.parse().ok()?;
            let y: u32 = rest.first().map_or(Some(0), |s| s.parse().ok())?;
            // NeoForge 1.20.2 ve sonrası.
            if (x, y) < (20, 2) {
                return None;
            }
            Some(format!("{x}.{y}."))
        }
        [major, minor, rest @ ..] if rest.len() <= 1 && major.parse::<u32>().ok()? >= 26 => {
            let patch = rest.first().copied().unwrap_or("0");
            minor.parse::<u32>().ok()?;
            patch.parse::<u32>().ok()?;
            Some(format!("{major}.{minor}.{patch}."))
        }
        _ => None,
    }
}

fn maven_versions(url: &str) -> Result<Vec<String>, McError> {
    let body = http()?.get(url).send()?.error_for_status()?.text()?;
    let doc = roxmltree::Document::parse(&body).map_err(|e| McError::Invalid(format!("maven-metadata okunamadı: {e}")))?;
    Ok(doc
        .descendants()
        .filter(|n| n.has_tag_name("version"))
        .filter_map(|n| n.text())
        .map(|t| t.trim().to_string())
        .collect())
}

impl LoaderMeta {
    pub(super) fn forge_versions(&self, mc: &str) -> Result<Vec<String>, McError> {
        let all = maven_versions(&format!("{}/net/minecraftforge/forge/maven-metadata.xml", self.forge_maven))?;
        let prefix = format!("{mc}-");
        let mut v: Vec<String> = all.into_iter().filter(|s| s.starts_with(&prefix)).collect();
        v.sort_by(|a, b| cmp_loader_version(&b[prefix.len()..], &a[prefix.len()..]));
        // Önerilen sürüm başa; promotions alınamazsa sadece yeniden eskiye.
        if let Some(rec) = self.forge_recommended(mc) {
            let full = format!("{prefix}{rec}");
            if let Some(i) = v.iter().position(|s| *s == full) {
                let r = v.remove(i);
                v.insert(0, r);
            }
        }
        Ok(v)
    }

    fn forge_recommended(&self, mc: &str) -> Option<String> {
        let j: serde_json::Value = http().ok()?.get(&self.forge_promotions).send().ok()?.error_for_status().ok()?.json().ok()?;
        j.get("promos")?.get(format!("{mc}-recommended"))?.as_str().map(str::to_string)
    }

    pub(super) fn neoforge_versions(&self, mc: &str) -> Result<Vec<String>, McError> {
        let Some(prefix) = neoforge_prefix(mc) else { return Ok(vec![]) };
        let all = maven_versions(&format!("{}/net/neoforged/neoforge/maven-metadata.xml", self.neoforge_maven))?;
        let mut v: Vec<String> = all
            .into_iter()
            .filter(|s| s.starts_with(&prefix) && !s.contains("alpha"))
            .collect();
        v.sort_by(|a, b| cmp_loader_version(b, a));
        Ok(v)
    }

    pub(super) fn run_installer(
        &self,
        loader: Loader,
        mc: &str,
        lv: Option<&str>,
        official: &Official,
        java: &JavaFinder,
    ) -> Result<String, McError> {
        let java_exe = java.find().ok_or_else(|| McError::NotFound(NO_JAVA.into()))?;
        let lv = match lv {
            Some(v) => v.to_string(),
            None => self
                .loader_versions(loader, mc)?
                .into_iter()
                .next()
                .ok_or_else(|| McError::NotFound(format!("{mc} için {loader:?} sürümü yok")))?,
        };
        // Sürüm dizin/URL parçası olarak kullanılıyor.
        if lv.is_empty() || lv.contains(['/', '\\', ' ']) || lv.contains("..") {
            return Err(McError::Invalid("Yükleyici sürümü geçersiz".into()));
        }
        // Bayraklar kurucu jar'ının SimpleInstaller sınıfındaki seçenek adlarından alındı
        // (Forge 1.21.1-52.1.0: `installClient`; NeoForge 21.1.222: `install-client`).
        // `--help` ile çalıştırılarak DOĞRULANMADI (bu makinede Java yok) -> Görev 10'da denenecek.
        let (url, flag) = match loader {
            Loader::Forge => (
                format!("{0}/net/minecraftforge/forge/{lv}/forge-{lv}-installer.jar", self.forge_maven),
                "--installClient",
            ),
            _ => (
                format!("{0}/net/neoforged/neoforge/{lv}/neoforge-{lv}-installer.jar", self.neoforge_maven),
                "--install-client",
            ),
        };
        let dir = std::env::temp_dir().join("doki-launcher").join("installers");
        std::fs::create_dir_all(&dir)?;
        let jar = dir.join(format!("{}-{lv}-installer.jar", if loader == Loader::Forge { "forge" } else { "neoforge" }));
        let dl = reqwest::blocking::Client::builder().timeout(Duration::from_secs(300)).build()?;
        let bytes = dl.get(url).send()?.error_for_status()?.bytes()?;
        aurum_library::write_atomic(&jar, &bytes)?;

        let versions = official.dot_minecraft.join("versions");
        let before = dir_names(&versions);
        run_with_timeout(&java_exe, &jar, flag, &official.dot_minecraft, TIMEOUT)?;
        let after = dir_names(&versions);
        let new: Vec<&String> = after.difference(&before).collect();
        let pick = new
            .iter()
            .find(|n| n.contains(&lv) || lv.split_once('-').is_some_and(|(_, f)| n.contains(f)))
            .or(new.first())
            .map(|s| s.to_string())
            // Zaten kurulu olabilir: adında sürüm geçen klasör.
            .or_else(|| {
                after
                    .iter()
                    .find(|n| n.contains(lv.split_once('-').map_or(lv.as_str(), |(_, f)| f)) && n.to_lowercase().contains(if loader == Loader::Forge { "forge" } else { "neoforge" }))
                    .cloned()
            });
        pick.ok_or_else(|| McError::Invalid("Kurulumdan sonra yeni sürüm klasörü bulunamadı".into()))
    }
}

fn dir_names(dir: &Path) -> HashSet<String> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().into_string().ok())
        .collect()
}

/// `java -jar <jar> <flag> <dir>`; süre dolarsa süreç öldürülür.
fn run_with_timeout(java: &Path, jar: &Path, flag: &str, dir: &Path, limit: Duration) -> Result<(), McError> {
    let mut cmd = Command::new(java);
    cmd.arg("-jar").arg(jar).arg(flag).arg(dir).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn()?;
    let start = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            return if status.success() {
                Ok(())
            } else {
                Err(McError::Invalid(format!("Yükleyici hata ile bitti ({status})")))
            };
        }
        if start.elapsed() >= limit {
            let _ = child.kill();
            let _ = child.wait();
            return Err(McError::Invalid("Yükleyici 10 dakikada bitmedi, durduruldu".into()));
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}
