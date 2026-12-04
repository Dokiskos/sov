//! Geliştirici aracı: `data/doki-client.json` manifestini üretir.
//!
//! `cargo run -p aurum-minecraft --bin gen-doki-client`
//!
//! 1.16.5–26.3 arasındaki her release için en yeni kararlı Fabric loader'ı ve
//! aday listesindeki her modun (zorunlu bağımlılıklarıyla) o sürüme uygun
//! dosyasını çözer (`Modrinth::resolve`: release > beta > alfa). İstekler
//! sırayla ve aralıklı gönderilir.
//!
//! - Yalnızca "bu mc/loader için uyumlu dosya yok" (`McError::NotFound`)
//!   "atlandı" sayılır; diğer her hata üreticiyi durdurur, manifest yazılmaz.
//! - Aynı proje iki adaydan farklı sürümle gelirse Modrinth `date_published`
//!   değeri daha yeni olan tutulur ve çakışma yazdırılır.
//! - Adayın `exclude_mc` listesindeki sürümlerde aday hiç çözülmez.
//! - Release olmayan her seçim `beta: ...` / `alpha: ...` satırıyla yazdırılır.

use std::collections::HashMap;
use std::path::PathBuf;
use std::thread::sleep;
use std::time::Duration;

use aurum_minecraft::doki_client::{carry_verified, merge_newer, parse_manifest, DokiClientVersion, Manifest};
use aurum_minecraft::modrinth::{ModFile, Modrinth, VersionInfo};
use aurum_minecraft::{Loader, LoaderMeta, McError, Mojang};
use serde::Deserialize;
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

const MIN: &str = "1.16.5";
const MAX: &str = "26.3";
const REQUIRED: &str = "fabric-api";
/// Modrinth'e nazik olmak için her istek grubundan önce bekleme.
const PAUSE: Duration = Duration::from_millis(400);

#[derive(Deserialize)]
struct Candidates {
    candidates: Vec<Candidate>,
}

#[derive(Deserialize)]
struct Candidate {
    slug: String,
    /// Bu sürümlerde aday hiç çözülmez (ör. elle doğrulanmış uyumsuzluk).
    #[serde(default)]
    exclude_mc: Vec<String>,
}

fn main() {
    if let Err(e) = run() {
        eprintln!("hata: {e}");
        std::process::exit(1);
    }
}

/// version_id -> özet; eksikleri tek istekle getirir.
struct Infos<'a> {
    modrinth: &'a Modrinth,
    cache: HashMap<String, VersionInfo>,
}

impl Infos<'_> {
    fn fetch(&mut self, ids: &[&str]) -> Result<(), McError> {
        let missing: Vec<String> =
            ids.iter().filter(|i| !self.cache.contains_key(**i)).map(|i| i.to_string()).collect();
        if missing.is_empty() {
            return Ok(());
        }
        sleep(PAUSE);
        for v in self.modrinth.version_infos(&missing)? {
            self.cache.insert(v.id.clone(), v);
        }
        missing
            .iter()
            .find(|i| !self.cache.contains_key(*i))
            .map_or(Ok(()), |i| Err(McError::Invalid(format!("sürüm bilgisi gelmedi: {i}"))))
    }

    fn published(&self, id: &str) -> Result<OffsetDateTime, McError> {
        let d = &self.cache[id].date_published;
        OffsetDateTime::parse(d, &Rfc3339).map_err(|e| McError::Invalid(format!("{id} tarihi okunamadı ({d}): {e}")))
    }

    fn is_newer(&mut self, new: &ModFile, old: &ModFile) -> Result<bool, McError> {
        self.fetch(&[&new.version_id, &old.version_id])?;
        Ok(self.published(&new.version_id)? > self.published(&old.version_id)?)
    }
}

fn run() -> Result<(), McError> {
    let data = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("data");
    let cands: Candidates = serde_json::from_slice(&std::fs::read(data.join("doki-client-candidates.json"))?)
        .map_err(|e| McError::Invalid(format!("aday listesi okunamadı: {e}")))?;
    let out = data.join("doki-client.json");
    let old = std::fs::read_to_string(&out)
        .ok()
        .and_then(|s| parse_manifest(&s).ok())
        .unwrap_or_default();

    let meta = LoaderMeta::new();
    let modrinth = Modrinth::new();
    let mut infos = Infos { modrinth: &modrinth, cache: HashMap::new() };
    // Görüntü için project_id -> slug (adayların kendisi).
    let mut slugs: HashMap<String, String> = HashMap::new();
    let mut versions = Vec::new();
    for mc in Mojang::new().release_versions(MIN, MAX)? {
        let Some(loader) = meta.loader_versions(Loader::Fabric, &mc)?.into_iter().next() else {
            println!("sürüm yazılmadı: {mc} (Fabric loader yok)");
            continue;
        };
        let mut mods: Vec<ModFile> = Vec::new();
        let mut complete = true;
        for c in &cands.candidates {
            if c.exclude_mc.contains(&mc) {
                println!("atlandı: {} {mc}", c.slug);
                println!("  neden: aday listesinde bu sürüm için hariç tutuldu");
                continue;
            }
            sleep(PAUSE);
            match modrinth.resolve(&c.slug, &mc, Loader::Fabric, &[]) {
                Ok(files) => {
                    slugs.insert(files[0].project_id.clone(), c.slug.clone());
                    for line in merge_newer(&mut mods, files, |n, o| infos.is_newer(n, o))? {
                        println!("{line} ({mc})");
                    }
                }
                // Yalnızca "uyumlu dosya yok" atlanır; ağ, ayrıştırma vb. üreticiyi durdurur.
                Err(McError::NotFound(why)) => {
                    println!("atlandı: {} {mc}", c.slug);
                    println!("  neden: {why}");
                    if c.slug == REQUIRED {
                        complete = false;
                        break;
                    }
                }
                Err(e) => return Err(e),
            }
        }
        if !complete {
            println!("sürüm yazılmadı: {mc} ({REQUIRED} yok)");
            continue;
        }
        let ids: Vec<&str> = mods.iter().map(|m| m.version_id.as_str()).collect();
        infos.fetch(&ids)?;
        for m in &mods {
            let i = &infos.cache[&m.version_id];
            if i.version_type != "release" {
                let name = slugs.get(&m.project_id).unwrap_or(&m.project_id);
                println!("{}: {name} {mc} {}", i.version_type, i.version_number);
            }
        }
        println!("{mc}: fabric-loader {loader}, {} dosya", mods.len());
        versions.push(DokiClientVersion { mc, fabric_loader: loader, verified: false, mods });
    }
    carry_verified(&old, &mut versions);
    let json = serde_json::to_vec_pretty(&Manifest { versions })
        .map_err(|e| McError::Invalid(e.to_string()))?;
    aurum_library::write_atomic(&out, &json)?;
    println!("yazıldı: {}", out.display());
    Ok(())
}
