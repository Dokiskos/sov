use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::mojang::http;
use crate::{cmp_mc, McError};

const PROD_BASE: &str = "https://launchercontent.mojang.com";
/// The Minecraft Wiki keeps each update's wide banner (1170x500, the art minecraft.net uses).
const WIKI_API: &str = "https://minecraft.wiki/api.php";
const MAX_IMAGE: u64 = 10 * 1024 * 1024;
/// The wiki refuses requests without a descriptive agent, images included.
const WIKI_AGENT: &str = concat!("SovereignClient/", env!("CARGO_PKG_VERSION"), " (https://github.com/Dokiskos/sovereign-client)");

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
    wiki: String,
}

/// Where a version's picture is kept. A new folder, so the small square pictures cached by older
/// versions of the app are not shown again.
pub fn image_path(cache: &Path, mc: &str) -> PathBuf {
    cache.join("banners").join(format!("{mc}.jpg"))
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
        Self::with_bases(base, WIKI_API)
    }

    pub fn with_bases(base: impl Into<String>, wiki: impl Into<String>) -> Self {
        Self { base: base.into(), wiki: wiki.into() }
    }

    /// The version's wide banner from the wiki, else Mojang's square patch-notes picture of it
    /// (or of the newest older release), saved at `image_path`. `None` when neither is found.
    pub fn image_for(&self, mc: &str, cache: &Path) -> Option<PathBuf> {
        let dest = image_path(cache, mc);
        if dest.is_file() {
            return Some(dest);
        }
        match self.fetch_banner(mc, &dest) {
            Ok(true) => return Some(dest),
            Ok(false) => {}
            Err(e) => log::warn!("wiki banner not available ({mc}): {e}"),
        }
        match self.fetch(mc, &dest) {
            Ok(found) => found.then_some(dest),
            Err(e) => {
                log::warn!("sürüm görseli alınamadı ({mc}): {e}");
                None
            }
        }
    }

    /// The first picture named in the infobox of the wiki's "Java Edition <mc>" page that is not
    /// the title-screen screenshot ("Java Edition ….png"). Only wiki-hosted images are fetched.
    fn fetch_banner(&self, mc: &str, dest: &Path) -> Result<bool, McError> {
        let client = http()?;
        let get = |query: &[(&str, String)]| -> Result<serde_json::Value, McError> {
            client
                .get(&self.wiki)
                .header("User-Agent", WIKI_AGENT)
                .query(query)
                .send()?
                .error_for_status()?
                .json()
                .map_err(|e| McError::Invalid(format!("could not read wiki response: {e}")))
        };
        let page = get(&[
            ("action", "parse".into()),
            ("page", format!("Java Edition {mc}")),
            ("prop", "wikitext".into()),
            ("section", "0".into()),
            ("format", "json".into()),
            ("redirects", "1".into()),
        ])?;
        let text = page["parse"]["wikitext"]["*"].as_str().unwrap_or_default();
        let Some(name) = banner_name(text) else { return Ok(false) };
        let info = get(&[
            ("action", "query".into()),
            ("titles", format!("File:{name}")),
            ("prop", "imageinfo".into()),
            ("iiprop", "url".into()),
            ("format", "json".into()),
        ])?;
        let url = info["query"]["pages"].as_object().and_then(|p| p.values().next()).and_then(|p| p["imageinfo"][0]["url"].as_str());
        let origin = self.wiki.rsplit_once('/').map_or(self.wiki.as_str(), |(o, _)| o);
        let Some(url) = url.filter(|u| u.starts_with(&format!("{origin}/"))) else { return Ok(false) };
        let resp = client.get(url).header("User-Agent", WIKI_AGENT).send()?.error_for_status()?;
        let is_image = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).is_some_and(|t| t.starts_with("image/"));
        if !is_image || resp.content_length().is_some_and(|l| l > MAX_IMAGE) {
            return Ok(false);
        }
        let bytes = resp.bytes()?;
        if bytes.len() as u64 > MAX_IMAGE {
            return Ok(false);
        }
        fs::create_dir_all(dest.parent().expect("dest has parent"))?;
        aurum_library::write_atomic(dest, &bytes)?;
        Ok(true)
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
        aurum_library::write_atomic(dest, &bytes)?;
        Ok(true)
    }
}

/// "| 1-1 = 26.3 banner.jpg" -> "26.3 banner.jpg": the first image value in the infobox that is
/// not the title-screen screenshot.
fn banner_name(infobox: &str) -> Option<String> {
    infobox
        .lines()
        .take_while(|l| !l.starts_with("}}"))
        .filter_map(|l| l.split_once('=').map(|(_, v)| v.trim()))
        .find(|v| {
            let low = v.to_ascii_lowercase();
            [".jpg", ".jpeg", ".png", ".webp"].iter().any(|e| low.ends_with(e))
                && !low.starts_with("java edition ")
                && !v.contains(['[', '{', '|', '/'])
        })
        .map(String::from)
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
        let art = PatchArt::with_bases(s.url(), format!("{}/api.php", s.url()));
        let p = art.image_for("1.21.5", dir.path()).unwrap();
        assert_eq!(p, image_path(dir.path(), "1.21.5"));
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
        let art = PatchArt::with_bases(s.url(), format!("{}/api.php", s.url()));
        // 1.21.4 has no image; newest older release with image is 1.20.1
        let p = art.image_for("1.21.4", dir.path()).unwrap();
        assert_eq!(p, image_path(dir.path(), "1.21.4"));
        assert_eq!(std::fs::read(&p).unwrap(), b"OLD");
    }

    #[test]
    fn no_image_returns_none() {
        let mut s = mockito::Server::new();
        let _n = s.mock("GET", "/v2/javaPatchNotes.json").with_body(NOTES).create();
        let dir = tempfile::tempdir().unwrap();
        let art = PatchArt::with_bases(s.url(), format!("{}/api.php", s.url()));
        assert_eq!(art.image_for("1.19", dir.path()), None);
    }

    #[test]
    fn wiki_banner_wins_and_only_wiki_hosted_images_are_fetched() {
        let mut s = mockito::Server::new();
        let api = format!("{}/api.php", s.url());
        let _p = s
            .mock("GET", "/api.php")
            .match_query(mockito::Matcher::UrlEncoded("action".into(), "parse".into()))
            .with_body(r#"{"parse":{"wikitext":{"*":"{{Infobox version\n| title = Minecraft 26.3\n| 1-1 = 26.3 banner.jpg\n| 1-2 = Java Edition 26.3.png\n}}"}}}"#)
            .create();
        let _q = s
            .mock("GET", "/api.php")
            .match_query(mockito::Matcher::UrlEncoded("titles".into(), "File:26.3 banner.jpg".into()))
            .with_body(format!(r#"{{"query":{{"pages":{{"1":{{"imageinfo":[{{"url":"{}/images/26.3_banner.jpg"}}]}}}}}}}}"#, s.url()))
            .create();
        let _i = s.mock("GET", "/images/26.3_banner.jpg").with_header("content-type", "image/jpeg").with_body("WIDE").create();
        let dir = tempfile::tempdir().unwrap();
        let p = PatchArt::with_bases(s.url(), &api).image_for("26.3", dir.path()).unwrap();
        assert_eq!(std::fs::read(p).unwrap(), b"WIDE");
    }

    /// Needs the network: `cargo test -p aurum-minecraft live_banner -- --ignored`.
    #[test]
    #[ignore]
    fn live_banner() {
        let dir = tempfile::tempdir().unwrap();
        for mc in ["26.3", "1.21.1", "1.18.2"] {
            let p = PatchArt::new().image_for(mc, dir.path()).unwrap();
            assert!(std::fs::metadata(&p).unwrap().len() > 50_000, "{mc}");
            std::fs::copy(&p, std::env::temp_dir().join(format!("banner-{mc}.jpg"))).unwrap();
        }
    }

    #[test]
    fn banner_name_skips_the_title_screen_shot() {
        assert_eq!(banner_name("{{Infobox version\n| 1-1 = 22w07a.jpg\n| 1-2 = Java Edition 1.18.2.png\n}}"), Some("22w07a.jpg".into()));
        assert_eq!(banner_name("{{Infobox version\n| image = Java Edition 1.8.9.png\n}}"), None);
    }
}
