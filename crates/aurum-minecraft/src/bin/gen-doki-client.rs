//! Geliştirici aracı: `data/doki-client.json` manifestini üretir.
//!
//! `cargo run -p aurum-minecraft --bin gen-doki-client`
//!
//! 1.16.5–26.3 arasındaki her release için en yeni kararlı Fabric loader'ı ve
//! aday listesindeki her modun (zorunlu bağımlılıklarıyla) o sürüme uygun en
//! yeni dosyasını çözer. İstekler sırayla ve aralıklı gönderilir.

use std::path::PathBuf;
use std::thread::sleep;
use std::time::Duration;

use aurum_minecraft::doki_client::{carry_verified, parse_manifest, DokiClientVersion, Manifest};
use aurum_minecraft::modrinth::{ModFile, Modrinth};
use aurum_minecraft::{Loader, LoaderMeta, McError, Mojang};
use serde::Deserialize;

const MIN: &str = "1.16.5";
const MAX: &str = "26.3";
const REQUIRED: &str = "fabric-api";
/// Modrinth'e nazik olmak için her çözümleme öncesi bekleme.
const PAUSE: Duration = Duration::from_millis(400);

#[derive(Deserialize)]
struct Candidates {
    candidates: Vec<Candidate>,
}

#[derive(Deserialize)]
struct Candidate {
    slug: String,
}

fn main() {
    if let Err(e) = run() {
        eprintln!("hata: {e}");
        std::process::exit(1);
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
    let mut versions = Vec::new();
    for mc in Mojang::new().release_versions(MIN, MAX)? {
        let Some(loader) = meta.loader_versions(Loader::Fabric, &mc)?.into_iter().next() else {
            println!("sürüm yazılmadı: {mc} (Fabric loader yok)");
            continue;
        };
        let mut mods: Vec<ModFile> = Vec::new();
        let mut complete = true;
        for c in &cands.candidates {
            sleep(PAUSE);
            match modrinth.resolve(&c.slug, &mc, Loader::Fabric, &[]) {
                Ok(files) => {
                    for f in files {
                        if !mods.iter().any(|m| m.project_id == f.project_id) {
                            mods.push(f);
                        }
                    }
                }
                // Ağ hatası "yayınlanmamış" sayılmaz: yarım manifest yazmak yerine dur.
                Err(e @ McError::Network(_)) => return Err(e),
                Err(e) => {
                    println!("atlandı: {} {mc}", c.slug);
                    println!("  neden: {e}");
                    if c.slug == REQUIRED {
                        complete = false;
                        break;
                    }
                }
            }
        }
        if !complete {
            println!("sürüm yazılmadı: {mc} ({REQUIRED} yok)");
            continue;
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
