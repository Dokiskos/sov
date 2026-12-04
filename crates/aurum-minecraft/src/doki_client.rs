//! Doki Client: Fabric + seçilmiş performans/HUD modları.
//!
//! Manifest (`data/doki-client.json`) `gen-doki-client` ile üretilir ve her
//! Minecraft sürümü için dosyaları `version_id` + `sha512` ile sabitler.
//! Kurulum "en yeniyi bul" yapmaz; yalnızca manifestteki dosyaları indirir.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::modrinth::{ModFile, Modrinth};
use crate::mods::{self, ModIndex};
use crate::{cmp_mc, McError};

/// Modrinth project id'leri (manifestte slug değil id tutulur).
pub const FABRIC_API_ID: &str = "P7dR8mSH";
pub const SODIUM_ID: &str = "AANobbMI";
pub const ENTITYCULLING_ID: &str = "NNAgCjsB";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct DokiClientVersion {
    pub mc: String,
    pub fabric_loader: String,
    pub verified: bool,
    pub mods: Vec<ModFile>,
}

#[derive(Serialize, Deserialize, Default)]
pub struct Manifest {
    pub versions: Vec<DokiClientVersion>,
}

const EMBEDDED: &str = include_str!("../data/doki-client.json");

/// Manifesti okur; yeni sürüm başta.
pub fn parse_manifest(s: &str) -> Result<Vec<DokiClientVersion>, McError> {
    let mut m: Manifest =
        serde_json::from_str(s).map_err(|e| McError::Invalid(format!("Doki Client manifesti okunamadı: {e}")))?;
    m.versions.sort_by(|a, b| cmp_mc(&b.mc, &a.mc));
    Ok(m.versions)
}

/// Gömülü manifest. Yeni sürüm başta.
pub fn doki_client_versions() -> Vec<DokiClientVersion> {
    parse_manifest(EMBEDDED).expect("gömülü Doki Client manifesti bozuk")
}

/// Önceki manifestte doğrulanmış ve loader + mod listesi aynı kalan sürümler
/// `verified: true` kalır; diğer her şey `false`.
pub fn carry_verified(old: &[DokiClientVersion], new: &mut [DokiClientVersion]) {
    for n in new.iter_mut() {
        n.verified = old
            .iter()
            .any(|o| o.verified && o.mc == n.mc && o.fabric_loader == n.fabric_loader && o.mods == n.mods);
    }
}

/// Taze bir örneğe manifestteki sabitlenmiş dosyaları kurar (`bundled: true`).
/// Bir indirme başarısız olursa bu çağrının staging'e koyduğu dosyalar silinir;
/// `mods/` klasörüne dokunulmaz.
pub fn install_doki_client(v: &DokiClientVersion, instance: &Path, modrinth: &Modrinth) -> Result<(), McError> {
    let staging = mods::staging_dir(instance);
    let mut staged = Vec::new();
    let res = (|| {
        for f in &v.mods {
            staged.push(modrinth.download(f, &staging)?);
        }
        mods::snapshot(instance, "doki-client")
    })();
    if let Err(e) = res {
        for p in &staged {
            let _ = std::fs::remove_file(p);
        }
        return Err(e);
    }
    ModIndex::load(instance).add(v.mods.clone(), true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha512};

    fn hex512(b: &[u8]) -> String {
        Sha512::digest(b).iter().map(|x| format!("{x:02x}")).collect()
    }

    fn file(id: &str, url: String, sha: String) -> ModFile {
        ModFile {
            project_id: id.into(),
            version_id: format!("v-{id}"),
            file_name: format!("{id}.jar"),
            url,
            sha512: sha,
            size: 3,
        }
    }

    fn ver(mc: &str, verified: bool, mods: Vec<ModFile>) -> DokiClientVersion {
        DokiClientVersion { mc: mc.into(), fabric_loader: "0.16.10".into(), verified, mods }
    }

    #[test]
    fn embedded_manifest_parses_and_is_sorted() {
        let v = doki_client_versions();
        assert!(!v.is_empty(), "manifest boş");
        for w in v.windows(2) {
            assert_eq!(cmp_mc(&w[0].mc, &w[1].mc), std::cmp::Ordering::Greater, "{} {}", w[0].mc, w[1].mc);
        }
        for d in &v {
            assert!(cmp_mc(&d.mc, "1.16.5").is_ge() && cmp_mc(&d.mc, "26.3").is_le(), "{}", d.mc);
            assert!(!d.fabric_loader.is_empty(), "{}", d.mc);
            let mut ids: Vec<_> = d.mods.iter().map(|m| m.project_id.as_str()).collect();
            ids.sort();
            ids.dedup();
            assert_eq!(ids.len(), d.mods.len(), "{}: aynı mod iki kez", d.mc);
            for m in &d.mods {
                assert!(!m.version_id.is_empty(), "{} {}", d.mc, m.file_name);
                assert_eq!(m.sha512.len(), 128, "{} {}", d.mc, m.file_name);
                assert!(m.url.starts_with("https://cdn.modrinth.com/"), "{} {}", d.mc, m.url);
            }
        }
    }

    #[test]
    fn every_version_has_fabric_api_and_sodium_or_is_marked() {
        for d in doki_client_versions() {
            let has = |id: &str| d.mods.iter().any(|m| m.project_id == id);
            assert!(has(FABRIC_API_ID), "{}: fabric-api yok", d.mc);
            assert!(has(SODIUM_ID) || has(ENTITYCULLING_ID), "{}: FPS modu yok", d.mc);
        }
    }

    #[test]
    fn parse_sorts_newest_first() {
        let s = r#"{"versions":[
            {"mc":"1.20.1","fabric_loader":"0.16.10","verified":false,"mods":[]},
            {"mc":"26.1","fabric_loader":"0.18.0","verified":true,"mods":[]},
            {"mc":"1.21.10","fabric_loader":"0.17.0","verified":false,"mods":[]},
            {"mc":"1.21.9","fabric_loader":"0.17.0","verified":false,"mods":[]}]}"#;
        let v = parse_manifest(s).unwrap();
        let mcs: Vec<_> = v.iter().map(|d| d.mc.as_str()).collect();
        assert_eq!(mcs, vec!["26.1", "1.21.10", "1.21.9", "1.20.1"]);
        assert!(v[0].verified);
    }

    #[test]
    fn bad_manifest_is_invalid() {
        assert!(matches!(parse_manifest("{"), Err(McError::Invalid(_))));
    }

    #[test]
    fn verified_kept_only_when_unchanged() {
        let a = file("a", "u".into(), "h".into());
        let b = file("b", "u".into(), "h".into());
        let mut b2 = b.clone();
        b2.version_id = "newer".into();
        let old = vec![
            ver("1.21.1", true, vec![a.clone(), b.clone()]),
            ver("1.20.1", true, vec![a.clone(), b.clone()]),
            ver("1.19.2", true, vec![a.clone()]),
            ver("1.18.2", false, vec![a.clone()]),
        ];
        let mut loader_changed = ver("1.19.2", false, vec![a.clone()]);
        loader_changed.fabric_loader = "0.17.0".into();
        let mut new = vec![
            ver("26.1", false, vec![a.clone()]),
            ver("1.21.1", false, vec![a.clone(), b.clone()]),
            ver("1.20.1", false, vec![a.clone(), b2]),
            loader_changed,
            ver("1.18.2", true, vec![a.clone()]),
        ];
        carry_verified(&old, &mut new);
        let got: Vec<_> = new.iter().map(|d| (d.mc.as_str(), d.verified)).collect();
        assert_eq!(
            got,
            vec![("26.1", false), ("1.21.1", true), ("1.20.1", false), ("1.19.2", false), ("1.18.2", false)]
        );
    }

    #[test]
    fn install_uses_pinned_hash() {
        let mut s = mockito::Server::new();
        let _a = s.mock("GET", "/f/a.jar").with_body("abc").create();
        // Sunucu manifesttekinden farklı içerik döndürüyor.
        let _b = s.mock("GET", "/f/b.jar").with_body("evil").create();
        let d = tempfile::tempdir().unwrap();
        let inst = d.path().join("inst");
        std::fs::create_dir_all(&inst).unwrap();
        let v = ver(
            "1.21.1",
            false,
            vec![
                file("a", format!("{}/f/a.jar", s.url()), hex512(b"abc")),
                file("b", format!("{}/f/b.jar", s.url()), hex512(b"xyz")),
            ],
        );
        let r = install_doki_client(&v, &inst, &Modrinth::with_base(s.url()));
        assert!(matches!(r, Err(McError::Hash { ref file }) if file == "b.jar"), "{r:?}");
        let staged = std::fs::read_dir(mods::staging_dir(&inst)).map(|r| r.count()).unwrap_or(0);
        assert_eq!(staged, 0, "staging temizlenmedi");
        assert!(!inst.join("mods").join("a.jar").exists());
        assert!(ModIndex::load(&inst).mods.is_empty());
    }

    #[test]
    fn install_adds_bundled_pinned_files() {
        let mut s = mockito::Server::new();
        let m = s.mock("GET", "/f/a.jar").with_body("abc").expect(1).create();
        let d = tempfile::tempdir().unwrap();
        let inst = d.path().join("inst");
        std::fs::create_dir_all(&inst).unwrap();
        let v = ver("1.21.1", false, vec![file("a", format!("{}/f/a.jar", s.url()), hex512(b"abc"))]);
        install_doki_client(&v, &inst, &Modrinth::with_base(s.url())).unwrap();
        m.assert();
        assert_eq!(std::fs::read(inst.join("mods").join("a.jar")).unwrap(), b"abc");
        let idx = ModIndex::load(&inst);
        assert_eq!(idx.mods.len(), 1);
        assert_eq!(idx.mods[0].version_id, "v-a");
        assert!(idx.mods[0].bundled && idx.mods[0].enabled);
    }
}
