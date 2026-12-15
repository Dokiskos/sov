use serde::Deserialize;

use super::LoaderMeta;
use crate::mojang::http;
use crate::{McError, Official};

#[derive(Deserialize)]
struct Entry {
    loader: Inner,
}

#[derive(Deserialize)]
struct Inner {
    version: String,
    #[serde(default)]
    stable: bool,
}

impl LoaderMeta {
    /// Kararlı sürümler önce; sunucu yeniden eskiye sıralar, sıra korunur.
    pub(super) fn fabric_versions(&self, mc: &str) -> Result<Vec<String>, McError> {
        let url = format!("{}/v2/versions/loader/{mc}", self.fabric_base);
        let list: Vec<Entry> = http()?
            .get(url)
            .send()?
            .error_for_status()?
            .json()
            .map_err(|e| McError::Invalid(format!("could not read Fabric version list: {e}")))?;
        let (stable, rest): (Vec<_>, Vec<_>) = list.into_iter().map(|e| e.loader).partition(|l| l.stable);
        Ok(stable.into_iter().chain(rest).map(|l| l.version).collect())
    }

    /// Profil JSON'unu `versions/<id>/<id>.json` olarak yazar; `id` JSON içindeki `id` alanıdır.
    pub(super) fn fabric_install(&self, mc: &str, lv: Option<&str>, official: &Official) -> Result<String, McError> {
        let safe = |s: &str| !s.is_empty() && s != "." && !s.contains("..") && s.chars().all(|c| c.is_ascii_alphanumeric() || "._+-".contains(c));
        // Açık sürümde kimlik öngörülebilir: ağsız kurulum için geçerli önbellek yeniden kullanılır.
        let expected = lv.filter(|v| safe(v) && safe(mc)).map(|v| format!("fabric-loader-{v}-{mc}"));
        if let Some(id) = &expected {
            let cached = std::fs::read(official.dot_minecraft.join("versions").join(id).join(format!("{id}.json")))
                .ok()
                .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok());
            if let Some(j) = cached {
                let s = |k: &str| j.get(k).and_then(|v| v.as_str());
                let libs = j.get("libraries").and_then(|v| v.as_array()).is_some_and(|l| !l.is_empty());
                if s("id") == Some(id) && s("inheritsFrom") == Some(mc) && s("mainClass").is_some_and(|m| !m.is_empty()) && libs {
                    return Ok(id.clone());
                }
            }
        }
        let lv = match lv {
            Some(v) => v.to_string(),
            None => self
                .fabric_versions(mc)?
                .into_iter()
                .next()
                .ok_or_else(|| McError::NotFound(format!("no Fabric version for {mc}")))?,
        };
        let url = format!("{}/v2/versions/loader/{mc}/{lv}/profile/json", self.fabric_base);
        let bytes = http()?.get(url).send()?.error_for_status()?.bytes()?;
        let id = serde_json::from_slice::<serde_json::Value>(&bytes)
            .map_err(|e| McError::Invalid(format!("could not read Fabric profile: {e}")))?
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .ok_or_else(|| McError::Invalid("Fabric profile has no id".into()))?;
        if id.contains(['/', '\\']) || id.contains("..") {
            return Err(McError::Invalid("invalid Fabric profile id".into()));
        }
        if expected.as_deref().is_some_and(|e| e != id) {
            return Err(McError::Invalid("Fabric profile id does not match the requested version".into()));
        }
        let dir = official.dot_minecraft.join("versions").join(&id);
        std::fs::create_dir_all(&dir)?;
        aurum_library::write_atomic(&dir.join(format!("{id}.json")), &bytes)?;
        Ok(id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "fabric-loader-0.16.10-1.21.1";

    fn offline_meta() -> LoaderMeta {
        // Kapalı port: ağa çıkan her istek hata verir.
        LoaderMeta { fabric_base: "http://127.0.0.1:1".into(), ..LoaderMeta::default() }
    }

    fn cache(o: &Official, json: &str) {
        let dir = o.dot_minecraft.join("versions").join(ID);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("{ID}.json")), json).unwrap();
    }

    #[test]
    fn cached_valid_profile_installs_without_network() {
        let d = tempfile::tempdir().unwrap();
        let o = Official { dot_minecraft: d.path().to_path_buf() };
        cache(&o, &format!(r#"{{"id":"{ID}","inheritsFrom":"1.21.1","mainClass":"x.Main","libraries":[{{"name":"a:b:1"}}]}}"#));
        assert_eq!(offline_meta().fabric_install("1.21.1", Some("0.16.10"), &o).unwrap(), ID);
    }

    #[test]
    fn mismatched_or_incomplete_cache_does_not_succeed_offline() {
        let d = tempfile::tempdir().unwrap();
        let o = Official { dot_minecraft: d.path().to_path_buf() };
        let m = offline_meta();
        for bad in [
            r#"{"id":"fabric-loader-0.1.0-1.21.1","inheritsFrom":"1.21.1","mainClass":"x","libraries":[{}]}"#.to_string(),
            format!(r#"{{"id":"{ID}","inheritsFrom":"1.20","mainClass":"x","libraries":[{{}}]}}"#),
            format!(r#"{{"id":"{ID}","inheritsFrom":"1.21.1","libraries":[{{}}]}}"#),
            format!(r#"{{"id":"{ID}","inheritsFrom":"1.21.1","mainClass":"x","libraries":[]}}"#),
        ] {
            cache(&o, &bad);
            assert!(m.fabric_install("1.21.1", Some("0.16.10"), &o).is_err(), "{bad}");
        }
        assert!(m.fabric_install("1.21.1", Some("../x"), &o).is_err());
    }

    #[test]
    fn downloaded_profile_with_wrong_id_is_rejected() {
        let mut s = mockito::Server::new();
        let _m = s
            .mock("GET", "/v2/versions/loader/1.21.1/0.16.10/profile/json")
            .with_body(r#"{"id":"fabric-loader-9.9.9-1.21.1","inheritsFrom":"1.21.1"}"#)
            .create();
        let d = tempfile::tempdir().unwrap();
        let o = Official { dot_minecraft: d.path().to_path_buf() };
        let m = LoaderMeta { fabric_base: s.url(), ..LoaderMeta::default() };
        assert!(m.fabric_install("1.21.1", Some("0.16.10"), &o).is_err());
        assert!(!d.path().join("versions").exists());
    }
}
