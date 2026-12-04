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
//! - Adayın `exclude_mc` listesindeki sürümlerde aday hiç çözülmez.
//! - Aynı proje iki adaydan farklı sürümle gelirse Modrinth `date_published`
//!   değeri daha yeni olan tutulur ve çakışma yazdırılır.
//! - Seçilen her jar indirilir (önbellek: `DOKI_JAR_CACHE` ya da
//!   `%TEMP%/doki-client-jars`), `fabric.mod.json` okunur ve
//!   `fabric_deps::check` ile `depends`/`breaks` aralıkları denetlenir.
//!   Uyumsuzlukta `fabric_deps::to_drop` ile seçilen aday (depends: bağımlı,
//!   breaks: bozulan taraf; zorunluysa öbürü) o sürümden çıkarılır ve yeniden
//!   denetlenir; iki taraf da fabric-api/sodium ise üretici durur.
//! - Release olmayan her seçim `beta: ...` / `alpha: ...` satırıyla yazdırılır.
//! - Sonda her aday için kapsam (`kapsam: <slug> N/M`) yazdırılır.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::thread::sleep;
use std::time::Duration;

use aurum_minecraft::doki_client::{
    carry_verified, merge_newer, parse_manifest, Candidate, DokiClientVersion, Manifest,
};
use aurum_minecraft::fabric_deps::{self, ModMeta};
use aurum_minecraft::modrinth::{ModFile, Modrinth, VersionInfo};
use aurum_minecraft::{Loader, LoaderMeta, McError, Mojang};
use serde::Deserialize;
use sha2::{Digest, Sha512};
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

const MIN: &str = "1.16.5";
const MAX: &str = "26.3";
/// Her sürümde bulunması zorunlu adaylar.
const CORE: [&str; 2] = ["fabric-api", "sodium"];
/// Modrinth'e nazik olmak için her istek grubundan önce bekleme.
const PAUSE: Duration = Duration::from_millis(400);

#[derive(Deserialize)]
struct Candidates {
    candidates: Vec<Candidate>,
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

/// İndirilen jar'ların önbelleği ve okunmuş `fabric.mod.json` içerikleri.
struct Jars<'a> {
    modrinth: &'a Modrinth,
    dir: PathBuf,
    metas: HashMap<String, Vec<ModMeta>>,
}

fn sha512_hex(p: &Path) -> Result<String, McError> {
    let mut f = std::fs::File::open(p)?;
    let mut h = Sha512::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

impl Jars<'_> {
    fn meta(&mut self, f: &ModFile) -> Result<&[ModMeta], McError> {
        if !self.metas.contains_key(&f.version_id) {
            let dir = self.dir.join(&f.version_id);
            let path = dir.join(&f.file_name);
            let cached = path.is_file() && sha512_hex(&path)? == f.sha512.to_lowercase();
            if !cached {
                if path.exists() {
                    std::fs::remove_file(&path)?;
                }
                sleep(PAUSE);
                self.modrinth.download(f, &dir)?;
            }
            let mods = fabric_deps::read_jar(&std::fs::read(&path)?)
                .map_err(|e| McError::Invalid(format!("{}: {e}", f.file_name)))?;
            self.metas.insert(f.version_id.clone(), mods);
        }
        Ok(&self.metas[&f.version_id])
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
    let cache = std::env::var_os("DOKI_JAR_CACHE")
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir().join("doki-client-jars"));
    println!("jar önbelleği: {}", cache.display());

    let meta = LoaderMeta::new();
    let modrinth = Modrinth::new();
    let mut infos = Infos { modrinth: &modrinth, cache: HashMap::new() };
    let mut jars = Jars { modrinth: &modrinth, dir: cache, metas: HashMap::new() };
    // project_id -> aday slug'ı (kök projeler), kapsam ve görüntü için.
    let mut roots: HashMap<String, String> = HashMap::new();
    let mut versions = Vec::new();
    'mc: for mc in Mojang::new().release_versions(MIN, MAX)? {
        let Some(loader) = meta.loader_versions(Loader::Fabric, &mc)?.into_iter().next() else {
            println!("sürüm yazılmadı: {mc} (Fabric loader yok)");
            continue;
        };
        // Aday -> çözülen dosyalar (kök başta).
        let mut resolved: Vec<(String, Vec<ModFile>)> = Vec::new();
        for c in &cands.candidates {
            if !c.applies_to(&mc) {
                println!("atlandı: {} {mc}", c.slug);
                println!("  neden: aday listesinde bu sürüm için hariç tutuldu");
                continue;
            }
            sleep(PAUSE);
            match modrinth.resolve(&c.slug, &mc, Loader::Fabric, &[]) {
                Ok(files) => {
                    roots.insert(files[0].project_id.clone(), c.slug.clone());
                    resolved.push((c.slug.clone(), files));
                }
                // Yalnızca "uyumlu dosya yok" atlanır; ağ, ayrıştırma vb. üreticiyi durdurur.
                Err(McError::NotFound(why)) => {
                    println!("atlandı: {} {mc}", c.slug);
                    println!("  neden: {why}");
                    if CORE.contains(&c.slug.as_str()) {
                        println!("sürüm yazılmadı: {mc} ({} yok)", c.slug);
                        continue 'mc;
                    }
                }
                Err(e) => return Err(e),
            }
        }
        // Birleştir -> jar'ları denetle -> uyumsuz bağımlıyı getiren adayı çıkar -> tekrar.
        let (mods, conflicts) = loop {
            let mut mods: Vec<ModFile> = Vec::new();
            let mut conflicts = Vec::new();
            let mut brought: HashMap<String, Vec<String>> = HashMap::new();
            for (slug, files) in &resolved {
                for f in files {
                    brought.entry(f.project_id.clone()).or_default().push(slug.clone());
                }
                conflicts.extend(merge_newer(&mut mods, files.clone(), |n, o| infos.is_newer(n, o))?);
            }
            let mut metas = Vec::new();
            for m in &mods {
                metas.push((m.project_id.clone(), jars.meta(m)?.to_vec()));
            }
            let problems = fabric_deps::check(&mc, &loader, &metas);
            if problems.is_empty() {
                break (mods, conflicts);
            }
            for p in &problems {
                println!("uyumsuz: {} {mc} ({} {}, seçilen {})", p.mod_id, p.dep, p.range, p.selected);
            }
            let drop = fabric_deps::to_drop(&problems, &brought, &CORE)
                .map_err(|e| McError::Invalid(format!("{mc}: {e}")))?;
            for slug in &drop {
                println!("atlandı: {slug} {mc}");
                println!("  neden: bağımlılık aralığı uyumsuz");
            }
            resolved.retain(|(slug, _)| !drop.contains(slug));
        };
        for line in conflicts {
            println!("{line} ({mc})");
        }
        let ids: Vec<&str> = mods.iter().map(|m| m.version_id.as_str()).collect();
        infos.fetch(&ids)?;
        for m in &mods {
            let i = &infos.cache[&m.version_id];
            if i.version_type != "release" {
                let name = roots.get(&m.project_id).unwrap_or(&m.project_id);
                println!("{}: {name} {mc} {}", i.version_type, i.version_number);
            }
        }
        println!("{mc}: fabric-loader {loader}, {} dosya", mods.len());
        versions.push(DokiClientVersion { mc, fabric_loader: loader, verified: false, mods });
    }
    for c in &cands.candidates {
        let pid = roots.iter().find(|(_, s)| **s == c.slug).map(|(p, _)| p.as_str());
        let have: Vec<&str> = versions
            .iter()
            .filter(|v| pid.is_some_and(|p| v.mods.iter().any(|m| m.project_id == p)))
            .map(|v| v.mc.as_str())
            .collect();
        let missing: Vec<&str> =
            versions.iter().map(|v| v.mc.as_str()).filter(|mc| !have.contains(mc)).collect();
        println!("kapsam: {} {}/{} eksik: {}", c.slug, have.len(), versions.len(), missing.join(" "));
    }
    carry_verified(&old, &mut versions);
    let json = serde_json::to_vec_pretty(&Manifest { versions })
        .map_err(|e| McError::Invalid(e.to_string()))?;
    aurum_library::write_atomic(&out, &json)?;
    println!("yazıldı: {}", out.display());
    Ok(())
}
