//! Java Edition Server List Ping (status + ping) for one address the user chose.
//! Only runs from an explicit command; nothing here is reachable from other modules.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use serde_json::Value;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

const FAIL: &str = "Could not reach the server";
const TIMEOUT: Duration = Duration::from_secs(4);
const MAX_STATUS: usize = 128 * 1024;
const MAX_ICON: usize = 32 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct McPing {
    pub online: i64,
    pub max: i64,
    pub version: String,
    pub motd: String,
    pub latency_ms: u64,
    /// `data:image/png;base64,…` of a verified 64×64 PNG
    pub icon: Option<String>,
}

/// host (DNS, IPv4 or `[ipv6]`) and port, default 25565.
fn target(addr: &str) -> Result<(String, u16), String> {
    let addr = addr.trim();
    let (host, port) = if let Some(rest) = addr.strip_prefix('[') {
        let (h, tail) = rest.split_once(']').ok_or(FAIL)?;
        let port = match tail { "" => "25565", t => t.strip_prefix(':').ok_or(FAIL)? };
        (h, port)
    } else {
        match addr.rsplit_once(':') { Some((h, p)) => (h, p), None => (addr, "25565") }
    };
    let ok = if addr.starts_with('[') {
        host.parse::<std::net::Ipv6Addr>().is_ok()
    } else {
        !host.is_empty() && host.len() <= 253 && host.split('.').all(|s| {
            !s.is_empty() && s.len() <= 63 && !s.starts_with('-') && !s.ends_with('-')
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
    };
    let port: u16 = port.parse().map_err(|_| FAIL)?;
    if !ok || port == 0 { return Err(FAIL.into()); }
    Ok((host.to_string(), port))
}

fn put_varint(out: &mut Vec<u8>, v: i32) {
    let mut v = v as u32;
    loop {
        if v & !0x7f == 0 { out.push(v as u8); return; }
        out.push((v & 0x7f) as u8 | 0x80);
        v >>= 7;
    }
}

fn read_varint(r: &mut impl Read) -> Result<i32, String> {
    let (mut v, mut b) = (0u32, [0u8; 1]);
    for i in 0..5 {
        r.read_exact(&mut b).map_err(|_| FAIL)?;
        v |= u32::from(b[0] & 0x7f) << (7 * i);
        if b[0] & 0x80 == 0 { return Ok(v as i32); }
    }
    Err(FAIL.into())
}

fn packet(id: i32, body: &[u8]) -> Vec<u8> {
    let mut inner = Vec::new();
    put_varint(&mut inner, id);
    inner.extend_from_slice(body);
    let mut out = Vec::new();
    put_varint(&mut out, inner.len() as i32);
    out.extend(inner);
    out
}

/// A frame's (id, body); `max` bounds the allocation before anything is read.
fn frame(r: &mut impl Read, max: usize) -> Result<(i32, Vec<u8>), String> {
    let len = usize::try_from(read_varint(r)?).map_err(|_| FAIL)?;
    if len == 0 || len > max { return Err(FAIL.into()); }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf).map_err(|_| FAIL)?;
    let mut cur = &buf[..];
    let id = read_varint(&mut cur)?;
    Ok((id, cur.to_vec()))
}

fn motd(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Object(o) => {
            let mut s = o.get("text").and_then(Value::as_str).unwrap_or("").to_string();
            if let Some(Value::Array(extra)) = o.get("extra") { for e in extra { s += &motd(e); } }
            s
        }
        _ => String::new(),
    }
}

/// Strips `§x` formatting codes, control characters and caps the length.
fn clean(s: &str) -> String {
    let mut out = String::new();
    let mut it = s.chars();
    while let Some(c) = it.next() {
        if c == '§' { it.next(); } else if c == '\n' { out.push(' '); } else if !c.is_control() { out.push(c); }
    }
    out.trim().chars().take(160).collect()
}

fn icon(favicon: &str) -> Option<String> {
    let b64 = favicon.strip_prefix("data:image/png;base64,")?;
    if b64.len() > MAX_ICON * 2 { return None; }
    let png = STANDARD.decode(b64.trim()).ok()?;
    let sig = aurum_minecraft::offline::skin::valid_png(&png);
    (sig && png.len() <= MAX_ICON).then(|| format!("data:image/png;base64,{}", STANDARD.encode(&png)))
}

fn status(json: &str) -> Result<McPing, String> {
    let v: Value = serde_json::from_str(json).map_err(|_| FAIL)?;
    let p = v.get("players").ok_or(FAIL)?;
    let (online, max) = (p.get("online").and_then(Value::as_i64).ok_or(FAIL)?, p.get("max").and_then(Value::as_i64).ok_or(FAIL)?);
    if !(0..=10_000_000).contains(&online) || !(0..=10_000_000).contains(&max) { return Err(FAIL.into()); }
    Ok(McPing {
        online, max,
        version: clean(v.pointer("/version/name").and_then(Value::as_str).unwrap_or("")),
        motd: clean(&motd(v.get("description").unwrap_or(&Value::Null))),
        latency_ms: 0,
        icon: v.get("favicon").and_then(Value::as_str).and_then(icon),
    })
}

fn ping_stream(s: &mut TcpStream, host: &str, port: u16) -> Result<McPing, String> {
    let mut hs = Vec::new();
    put_varint(&mut hs, -1);
    put_varint(&mut hs, host.len() as i32);
    hs.extend_from_slice(host.as_bytes());
    hs.extend_from_slice(&port.to_be_bytes());
    put_varint(&mut hs, 1);
    s.write_all(&[packet(0, &hs), packet(0, &[])].concat()).map_err(|_| FAIL)?;

    let (id, body) = frame(s, MAX_STATUS)?;
    if id != 0 { return Err(FAIL.into()); }
    let mut cur = &body[..];
    let n = usize::try_from(read_varint(&mut cur)?).map_err(|_| FAIL)?;
    let json = std::str::from_utf8(cur.get(..n).ok_or(FAIL)?).map_err(|_| FAIL)?;
    let mut out = status(json)?;

    let token = 0x534f_5600_i64;
    let start = Instant::now();
    s.write_all(&packet(1, &token.to_be_bytes())).map_err(|_| FAIL)?;
    let (id, body) = frame(s, 16)?;
    if id != 1 || body != token.to_be_bytes() { return Err(FAIL.into()); }
    out.latency_ms = start.elapsed().as_millis() as u64;
    Ok(out)
}

pub fn ping(addr: &str) -> Result<McPing, String> {
    let (host, port) = target(addr)?;
    let deadline = Instant::now() + TIMEOUT * 2;
    let mut last = FAIL.to_string();
    for sock in (host.as_str(), port).to_socket_addrs().map_err(|_| FAIL)?.take(4) {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() { break; }
        match TcpStream::connect_timeout(&sock, TIMEOUT.min(left)) {
            Ok(mut s) => {
                let _ = s.set_read_timeout(Some(TIMEOUT));
                let _ = s.set_write_timeout(Some(TIMEOUT));
                match ping_stream(&mut s, &host, port) { Ok(p) => return Ok(p), Err(e) => last = e }
            }
            Err(_) => {}
        }
    }
    Err(last)
}

#[tauri::command]
pub async fn mc_ping(address: String) -> Result<McPing, String> {
    if address.len() > 260 { return Err(FAIL.into()); }
    tauri::async_runtime::spawn_blocking(move || ping(&address)).await.map_err(|_| FAIL)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn png(w: u32, h: u32) -> String {
        let mut b = Vec::new();
        png::Encoder::new(&mut b, w, h).write_header().unwrap().write_image_data(&vec![0; (w*h) as usize]).unwrap();
        format!("data:image/png;base64,{}", STANDARD.encode(b))
    }

    #[test]
    fn addresses() {
        assert_eq!(target("play.example.net").unwrap(), ("play.example.net".into(), 25565));
        assert_eq!(target("[::1]:25570").unwrap(), ("::1".into(), 25570));
        assert_eq!(target("[::1]").unwrap().1, 25565);
        for bad in ["", "-a", "a..b", "host:0", "host:65536", "[::1", "[nope]:1", "a b", "https://x", "[::1]x"] {
            assert!(target(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn varint_roundtrip_and_overlong() {
        for v in [0, 1, 127, 128, 25565, i32::MAX, -1] {
            let mut b = Vec::new();
            put_varint(&mut b, v);
            assert_eq!(read_varint(&mut &b[..]).unwrap(), v);
        }
        assert!(read_varint(&mut &[0x80u8; 6][..]).is_err());
    }

    #[test]
    fn frame_rejects_oversize() {
        let mut b = Vec::new();
        put_varint(&mut b, 1000);
        assert!(frame(&mut &b[..], 16).is_err());
    }

    #[test]
    fn status_parses_and_validates_icon() {
        let j = format!(r#"{{"version":{{"name":"Paper 1.21"}},"players":{{"online":3,"max":20}},"description":{{"text":"§aHi","extra":[{{"text":" there"}}]}},"favicon":"{}"}}"#, png(64, 64));
        let p = status(&j).unwrap();
        assert_eq!((p.online, p.max, p.version.as_str(), p.motd.as_str()), (3, 20, "Paper 1.21", "Hi there"));
        assert!(p.icon.is_some());
        assert!(icon(&png(32, 32)).is_none());
        assert!(icon("data:image/png;base64,AAAA").is_none());
        assert!(icon("data:image/svg+xml;base64,AAAA").is_none());
        assert!(status(r#"{"players":{"online":-1,"max":1}}"#).is_err());
        assert!(status("{}").is_err());
    }

    /// Local fake server on loopback; no real servers are contacted.
    fn serve(pong_token: Option<[u8; 8]>) -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let (id, _) = frame(&mut s, 1024).unwrap();
            assert_eq!(id, 0);
            frame(&mut s, 16).unwrap();
            let json = r#"{"version":{"name":"1.21"},"players":{"online":1,"max":2},"description":"x"}"#;
            let mut body = Vec::new();
            put_varint(&mut body, json.len() as i32);
            body.extend_from_slice(json.as_bytes());
            s.write_all(&packet(0, &body)).unwrap();
            if let Ok((_, tok)) = frame(&mut s, 16) {
                let _ = s.write_all(&packet(1, &pong_token.map_or(tok, |t| t.to_vec())));
            }
        });
        port
    }

    #[test]
    fn pings_a_local_server() {
        let p = ping(&format!("127.0.0.1:{}", serve(None))).unwrap();
        assert_eq!((p.online, p.max, p.version.as_str()), (1, 2, "1.21"));
    }

    #[test]
    fn rejects_wrong_pong() {
        assert!(ping(&format!("127.0.0.1:{}", serve(Some([0; 8])))).is_err());
    }
}
