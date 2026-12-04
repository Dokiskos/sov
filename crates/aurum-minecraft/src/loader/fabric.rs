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
            .map_err(|e| McError::Invalid(format!("Fabric sürüm listesi okunamadı: {e}")))?;
        let (stable, rest): (Vec<_>, Vec<_>) = list.into_iter().map(|e| e.loader).partition(|l| l.stable);
        Ok(stable.into_iter().chain(rest).map(|l| l.version).collect())
    }

    /// Profil JSON'unu `versions/<id>/<id>.json` olarak yazar; `id` JSON içindeki `id` alanıdır.
    pub(super) fn fabric_install(&self, mc: &str, lv: Option<&str>, official: &Official) -> Result<String, McError> {
        let lv = match lv {
            Some(v) => v.to_string(),
            None => self
                .fabric_versions(mc)?
                .into_iter()
                .next()
                .ok_or_else(|| McError::NotFound(format!("{mc} için Fabric sürümü yok")))?,
        };
        let url = format!("{}/v2/versions/loader/{mc}/{lv}/profile/json", self.fabric_base);
        let bytes = http()?.get(url).send()?.error_for_status()?.bytes()?;
        let id = serde_json::from_slice::<serde_json::Value>(&bytes)
            .map_err(|e| McError::Invalid(format!("Fabric profili okunamadı: {e}")))?
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .ok_or_else(|| McError::Invalid("Fabric profilinde id yok".into()))?;
        if id.contains(['/', '\\']) || id.contains("..") {
            return Err(McError::Invalid("Fabric profil id'si geçersiz".into()));
        }
        let dir = official.dot_minecraft.join("versions").join(&id);
        std::fs::create_dir_all(&dir)?;
        aurum_library::write_atomic(&dir.join(format!("{id}.json")), &bytes)?;
        Ok(id)
    }
}
