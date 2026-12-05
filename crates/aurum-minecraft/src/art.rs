use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::mojang::http;
use crate::{cmp_mc, McError};

const PROD_BASE: &str = "https://launchercontent.mojang.com";

#[derive(Deserialize)]
struct Notes {
    entries: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    #[serde(rename = "type")]
    kind: String,
    version: String,
    image: Option<Image>,
}

#[derive(Deserialize)]
struct Image {
    url: String,
}

pub struct PatchArt {
    base: String,
}

impl Default for PatchArt {
    fn default() -> Self {
        Self::with_base(PROD_BASE)
    }
}

impl PatchArt {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_base(base: impl Into<String>) -> Self {
        Self { base: base.into() }
    }

    /// `mc` sürümünün (yoksa en yakın eski release'in) görselini `cache/art/<mc>.jpg`
    /// olarak indirir. Bulunamazsa veya hata olursa `None`.
    pub fn image_for(&self, mc: &str, cache: &Path) -> Option<PathBuf> {
        let dest = cache.join("art").join(format!("{mc}.jpg"));
        if dest.is_file() {
            return Some(dest);
        }
        match self.fetch(mc, &dest) {
            Ok(found) => found.then_some(dest),
            Err(e) => {
                log::warn!("sürüm görseli alınamadı ({mc}): {e}");
                None
            }
        }
    }

    fn fetch(&self, mc: &str, dest: &Path) -> Result<bool, McError> {
        let client = http()?;
        let notes: Notes = client
            .get(format!("{}/v2/javaPatchNotes.json", self.base))
            .send()?
            .error_for_status()?
            .json()
            .map_err(|e| McError::Invalid(format!("could not read patch notes: {e}")))?;
        let with_image = |e: &&Entry| e.kind == "release" && e.image.is_some();
        let pick = notes
            .entries
            .iter()
            .filter(with_image)
            .find(|e| e.version == mc)
            .or_else(|| {
                notes
                    .entries
                    .iter()
                    .filter(with_image)
                    .filter(|e| cmp_mc(&e.version, mc).is_lt())
                    .max_by(|a, b| cmp_mc(&a.version, &b.version))
            });
        let Some(image) = pick.and_then(|e| e.image.as_ref()) else {
            return Ok(false);
        };
        let bytes = client
            .get(format!("{}{}", self.base, image.url))
            .send()?
            .error_for_status()?
            .bytes()?;
        fs::create_dir_all(dest.parent().expect("dest has parent"))?;
        fs::write(dest, &bytes)?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTES: &str = r#"{"entries":[
        {"type":"release","version":"1.21.5","image":{"url":"/v2/images/a.jpg"}},
        {"type":"release","version":"1.21.4"},
        {"type":"snapshot","version":"1.21.6","image":{"url":"/v2/images/s.jpg"}},
        {"type":"release","version":"1.20.1","image":{"url":"/v2/images/old.jpg"}}]}"#;

    #[test]
    fn exact_version_image_downloaded_and_cached() {
        let mut s = mockito::Server::new();
        let _n = s.mock("GET", "/v2/javaPatchNotes.json").with_body(NOTES).create();
        let img = s.mock("GET", "/v2/images/a.jpg").with_body("JPG").expect(1).create();
        let dir = tempfile::tempdir().unwrap();
        let art = PatchArt::with_base(s.url());
        let p = art.image_for("1.21.5", dir.path()).unwrap();
        assert_eq!(p, dir.path().join("art").join("1.21.5.jpg"));
        assert_eq!(std::fs::read(&p).unwrap(), b"JPG");
        assert_eq!(art.image_for("1.21.5", dir.path()), Some(p));
        img.assert();
    }

    #[test]
    fn falls_back_to_older_release_image() {
        let mut s = mockito::Server::new();
        let _n = s.mock("GET", "/v2/javaPatchNotes.json").with_body(NOTES).create();
        let _i = s.mock("GET", "/v2/images/old.jpg").with_body("OLD").create();
        let dir = tempfile::tempdir().unwrap();
        let art = PatchArt::with_base(s.url());
        // 1.21.4 has no image; newest older release with image is 1.20.1
        let p = art.image_for("1.21.4", dir.path()).unwrap();
        assert_eq!(p, dir.path().join("art").join("1.21.4.jpg"));
        assert_eq!(std::fs::read(&p).unwrap(), b"OLD");
    }

    #[test]
    fn no_image_returns_none() {
        let mut s = mockito::Server::new();
        let _n = s.mock("GET", "/v2/javaPatchNotes.json").with_body(NOTES).create();
        let dir = tempfile::tempdir().unwrap();
        let art = PatchArt::with_base(s.url());
        assert_eq!(art.image_for("1.19", dir.path()), None);
    }
}
