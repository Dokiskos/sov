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
    /// Fabric says; Quilt doesn't
    #[serde(default)]
    stable: Option<bool>,
}

/// Fabric and Quilt serve their loaders the same way: a version list, then a launcher profile JSON.
struct Meta<'a> {
    base: &'a str,
    /// "v2" (Fabric) or "v3" (Quilt)
    api: &'a str,
    /// the profile id's prefix, "fabric-loader" / "quilt-loader"
    prefix: &'a str,
    name: &'a str,
}

impl LoaderMeta {
    fn fabric_meta(&self) -> Meta<'_> {
        Meta { base: &self.fabric_base, api: "v2", prefix: "fabric-loader", name: "Fabric" }
    }

    fn quilt_meta(&self) -> Meta<'_> {
        Meta { base: &self.quilt_base, api: "v3", prefix: "quilt-loader", name: "Quilt" }
    }

    /// Kararlı sürümler önce; sunucu yeniden eskiye sıralar, sıra korunur.
    pub(super) fn fabric_versions(&self, mc: &str) -> Result<Vec<String>, McError> {
        meta_versions(&self.fabric_meta(), mc)
    }

    /// Quilt's list has no stable flag: a version without a "-beta" style suffix counts as stable.
    pub(super) fn quilt_versions(&self, mc: &str) -> Result<Vec<String>, McError> {
        meta_versions(&self.quilt_meta(), mc)
    }

    /// Profil JSON'unu `versions/<id>/<id>.json` olarak yazar; `id` JSON içindeki `id` alanıdır.
    pub(super) fn fabric_install(&self, mc: &str, lv: Option<&str>, official: &Official) -> Result<String, McError> {
        meta_install(&self.fabric_meta(), mc, lv, official)
    }

    pub(super) fn quilt_install(&self, mc: &str, lv: Option<&str>, official: &Official) -> Result<String, McError> {
        meta_install(&self.quilt_meta(), mc, lv, official)
    }
}

fn meta_versions(m: &Meta, mc: &str) -> Result<Vec<String>, McError> {
    let url = format!("{}/{}/versions/loader/{mc}", m.base, m.api);
    let list: Vec<Entry> = http()?
        .get(url)
        .send()?
        .error_for_status()?
        .json()
        .map_err(|e| McError::Invalid(format!("could not read {} version list: {e}", m.name)))?;
    let (stable, rest): (Vec<_>, Vec<_>) =
        list.into_iter().map(|e| e.loader).partition(|l| l.stable.unwrap_or(!l.version.contains('-')));
    Ok(stable.into_iter().chain(rest).map(|l| l.version).collect())
}

fn meta_install(m: &Meta, mc: &str, lv: Option<&str>, official: &Official) -> Result<String, McError> {
    let safe = |s: &str| !s.is_empty() && s != "." && !s.contains("..") && s.chars().all(|c| c.is_ascii_alphanumeric() || "._+-".contains(c));
    // Açık sürümde kimlik öngörülebilir: ağsız kurulum için geçerli önbellek yeniden kullanılır.
    let expected = lv.filter(|v| safe(v) && safe(mc)).map(|v| format!("{}-{v}-{mc}", m.prefix));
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
        None => meta_versions(m, mc)?
            .into_iter()
            .next()
            .ok_or_else(|| McError::NotFound(format!("no {} version for {mc}", m.name)))?,
    };
    let url = format!("{}/{}/versions/loader/{mc}/{lv}/profile/json", m.base, m.api);
    let bytes = http()?.get(url).send()?.error_for_status()?.bytes()?;
    let id = serde_json::from_slice::<serde_json::Value>(&bytes)
        .map_err(|e| McError::Invalid(format!("could not read {} profile: {e}", m.name)))?
        .get("id")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .ok_or_else(|| McError::Invalid(format!("{} profile has no id", m.name)))?;
    if id.contains(['/', '\\']) || id.contains("..") {
        return Err(McError::Invalid(format!("invalid {} profile id", m.name)));
    }
    if expected.as_deref().is_some_and(|e| e != id) {
        return Err(McError::Invalid(format!("{} profile id does not match the requested version", m.name)));
    }
    let dir = official.dot_minecraft.join("versions").join(&id);
    std::fs::create_dir_all(&dir)?;
    aurum_library::write_atomic(&dir.join(format!("{id}.json")), &bytes)?;
    Ok(id)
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

    #[test]
    fn quilt_uses_its_own_meta_and_id() {
        let mut s = mockito::Server::new();
        let _l = s
            .mock("GET", "/v3/versions/loader/1.20.1")
            .with_body(r#"[{"loader":{"version":"0.27.0-beta.1"}},{"loader":{"version":"0.26.4"}}]"#)
            .create();
        let _p = s
            .mock("GET", "/v3/versions/loader/1.20.1/0.26.4/profile/json")
            .with_body(r#"{"id":"quilt-loader-0.26.4-1.20.1","inheritsFrom":"1.20.1"}"#)
            .create();
        let d = tempfile::tempdir().unwrap();
        let o = Official { dot_minecraft: d.path().to_path_buf() };
        let m = LoaderMeta { quilt_base: s.url(), ..LoaderMeta::default() };
        // a beta goes after the stable ones; with no version given the first stable one is used
        assert_eq!(m.quilt_versions("1.20.1").unwrap(), vec!["0.26.4", "0.27.0-beta.1"]);
        assert_eq!(m.quilt_install("1.20.1", None, &o).unwrap(), "quilt-loader-0.26.4-1.20.1");
        assert!(d.path().join("versions/quilt-loader-0.26.4-1.20.1/quilt-loader-0.26.4-1.20.1.json").is_file());
    }
}
