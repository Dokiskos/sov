//! Import a public Minecraft skin by Java name or official texture URL.
//! Only fixed Mojang HTTPS hosts are ever contacted; failures collapse to a generic string.
use std::io::Read;
use std::time::Duration;

use aurum_minecraft::offline::skin::{valid_png, SKIN_ERROR};
use base64::Engine;

const FAIL: &str = "Could not import skin";
const MAX_SKIN: usize = 1024 * 1024;
const MAX_JSON: usize = 64 * 1024;

fn is_hex(s: &str, len: std::ops::RangeInclusive<usize>) -> bool {
    len.contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Official texture link (http or https) -> its lowercase hash.
fn texture_hash(s: &str) -> Option<String> {
    let rest = s.strip_prefix("https://").or_else(|| s.strip_prefix("http://"))?;
    let hash = rest.strip_prefix("textures.minecraft.net/texture/")?;
    is_hex(hash, 56..=64).then(|| hash.to_ascii_lowercase())
}

fn texture_url(hash: &str) -> String {
    format!("https://textures.minecraft.net/texture/{hash}")
}

fn valid_name(s: &str) -> bool {
    (3..=16).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// Session-server profile JSON -> skin texture hash.
fn skin_hash(profile: &[u8]) -> Option<String> {
    let v: serde_json::Value = serde_json::from_slice(profile).ok()?;
    let value = v["properties"].as_array()?.iter().find(|p| p["name"] == "textures")?["value"].as_str()?;
    let raw = base64::engine::general_purpose::STANDARD.decode(value).ok()?;
    let t: serde_json::Value = serde_json::from_slice(&raw).ok()?;
    texture_hash(t["textures"]["SKIN"]["url"].as_str()?)
}

fn get(client: &reqwest::blocking::Client, url: &str, limit: usize) -> Result<Vec<u8>, String> {
    let resp = client.get(url).send().map_err(|_| FAIL)?;
    if !resp.status().is_success() {
        return Err(FAIL.into());
    }
    let mut buf = Vec::new();
    resp.take(limit as u64 + 1).read_to_end(&mut buf).map_err(|_| FAIL)?;
    if buf.len() > limit {
        return Err(if limit == MAX_SKIN { SKIN_ERROR } else { FAIL }.into());
    }
    Ok(buf)
}

fn import(source: &str) -> Result<Vec<u8>, String> {
    let source = source.trim();
    let client = reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .https_only(true)
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| FAIL)?;
    let hash = match texture_hash(source) {
        Some(h) => h,
        None if valid_name(source) => {
            let url = format!("https://api.minecraftservices.com/minecraft/profile/lookup/name/{source}");
            let id = serde_json::from_slice::<serde_json::Value>(&get(&client, &url, MAX_JSON)?)
                .ok()
                .and_then(|v| v["id"].as_str().map(str::to_owned))
                .filter(|id| is_hex(id, 32..=32))
                .ok_or(FAIL)?;
            let url = format!("https://sessionserver.mojang.com/session/minecraft/profile/{id}");
            skin_hash(&get(&client, &url, MAX_JSON)?).ok_or(FAIL)?
        }
        None => return Err(FAIL.into()),
    };
    let png = get(&client, &texture_url(&hash), MAX_SKIN)?;
    if valid_png(&png) { Ok(png) } else { Err(SKIN_ERROR.into()) }
}

#[tauri::command]
pub async fn mc_import_skin(source: String) -> Result<Vec<u8>, String> {
    tauri::async_runtime::spawn_blocking(move || import(&source)).await.map_err(|_| FAIL)?
}

#[cfg(test)]
mod tests {
    use super::*;

    const H: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn encode(w: u32, h: u32) -> Vec<u8> {
        let mut out = Vec::new();
        let mut enc = png::Encoder::new(&mut out, w, h);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header().unwrap().write_image_data(&vec![0; (w * h * 4) as usize]).unwrap();
        out
    }

    #[test]
    fn texture_links() {
        for scheme in ["http", "https"] {
            assert_eq!(texture_hash(&format!("{scheme}://textures.minecraft.net/texture/{H}")).as_deref(), Some(H));
        }
        assert_eq!(texture_hash(&format!("https://textures.minecraft.net/texture/{}", H.to_uppercase())).as_deref(), Some(H));
        assert_eq!(texture_url(H), format!("https://textures.minecraft.net/texture/{H}"));
        for bad in [
            format!("https://textures.minecraft.net/texture/{H}?x=1"),
            format!("https://textures.minecraft.net/texture/{H}/"),
            format!("https://evil.com/textures.minecraft.net/texture/{H}"),
            format!("https://textures.minecraft.net.evil.com/texture/{H}"),
            format!("https://user@textures.minecraft.net/texture/{H}"),
            format!("ftp://textures.minecraft.net/texture/{H}"),
            format!("textures.minecraft.net/texture/{H}"),
            "https://textures.minecraft.net/texture/abc".into(),
            format!("https://textures.minecraft.net/texture/{}g", &H[1..]),
            format!("https://textures.minecraft.net/texture/{H}0"),
        ] {
            assert!(texture_hash(&bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn names() {
        for ok in ["Abc", "a_b_c_d_e_f_g_h_", "Notch"] {
            assert!(valid_name(ok), "{ok}");
        }
        for bad in ["ab", "a_b_c_d_e_f_g_h_i", "no space", "../x", "nö", "a/b", ""] {
            assert!(!valid_name(bad), "{bad}");
        }
    }

    #[test]
    fn profile_textures() {
        let enc = |s: &str| base64::engine::general_purpose::STANDARD.encode(s);
        let profile = |v: &str| format!(r#"{{"id":"x","properties":[{{"name":"other","value":"e30="}},{{"name":"textures","value":"{v}"}}]}}"#);
        let good = enc(&format!(r#"{{"textures":{{"SKIN":{{"url":"http://textures.minecraft.net/texture/{H}"}}}}}}"#));
        assert_eq!(skin_hash(profile(&good).as_bytes()).as_deref(), Some(H));
        let foreign = enc(r#"{"textures":{"SKIN":{"url":"https://evil.com/texture/x"}}}"#);
        assert!(skin_hash(profile(&foreign).as_bytes()).is_none());
        assert!(skin_hash(profile(&enc(r#"{"textures":{}}"#)).as_bytes()).is_none());
        assert!(skin_hash(profile("!!!").as_bytes()).is_none());
        assert!(skin_hash(b"not json").is_none());
        assert!(skin_hash(br#"{"properties":[]}"#).is_none());
    }

    #[test]
    fn png_rules() {
        assert!(valid_png(&encode(64, 64)));
        assert!(!valid_png(&encode(64, 32)));
        assert!(!valid_png(&encode(128, 128)));
        assert!(!valid_png(b"not a png"));
        assert!(!valid_png(&[]));
        let full = encode(64, 64);
        assert!(!valid_png(&full[..full.len() - 20]));
        let mut big = full;
        big.resize(MAX_SKIN + 1, 0);
        assert!(!valid_png(&big));
    }

    #[test]
    fn rejects_before_network() {
        for bad in ["", "ab", "http://example.com/a.png", "https://textures.minecraft.net/texture/zz"] {
            assert_eq!(import(bad).unwrap_err(), FAIL);
        }
    }
}
