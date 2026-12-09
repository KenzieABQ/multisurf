//! What travels between Macs: JSON lines (bounded, so a peer can't exhaust memory) and
//! the invite code a host gives out.

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufRead, AsyncBufReadExt};

/// Largest line after pairing. File chunks are 1 MiB before base64; logs can be long.
pub const MAX_LINE: usize = 32 * 1024 * 1024;
/// Largest line before the other side is known.
pub const MAX_HELLO: usize = 64 * 1024;

/// Reads one line without its newline. `None` when the stream ends cleanly.
pub async fn read_line<R: AsyncBufRead + Unpin>(r: &mut R, max: usize) -> std::io::Result<Option<String>> {
    let mut buf = Vec::new();
    loop {
        let available = r.fill_buf().await?;
        if available.is_empty() {
            return if buf.is_empty() { Ok(None) } else { Err(std::io::ErrorKind::UnexpectedEof.into()) };
        }
        if let Some(i) = available.iter().position(|&b| b == b'\n') {
            buf.extend_from_slice(&available[..i]);
            r.consume(i + 1);
            break;
        }
        let n = available.len();
        buf.extend_from_slice(available);
        r.consume(n);
        if buf.len() > max {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "message too long"));
        }
    }
    if buf.len() > max {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "message too long"));
    }
    String::from_utf8(buf).map(Some).map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "not UTF-8"))
}

const PREFIX: &str = "MS1-";

/// Everything a Mac needs to pair with a host, as one string to paste.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Invite {
    /// The host's name, shown before connecting.
    #[serde(rename = "n")]
    pub name: String,
    /// The host certificate's SHA-256, pinned from then on.
    #[serde(rename = "f")]
    pub fingerprint: String,
    /// Where the host could be reached when the invite was made, as host:port.
    #[serde(rename = "a")]
    pub addresses: Vec<String>,
    /// One-time secret that lets this device in.
    #[serde(rename = "s")]
    pub secret: String,
    /// The host's room at Multisurf's relay (relay.rs), for when it can't be reached
    /// directly. Missing from invites made before the relay, or with it switched off.
    #[serde(rename = "r", default, skip_serializing_if = "Option::is_none")]
    pub relay: Option<String>,
}

pub fn encode_invite(invite: &Invite) -> String {
    let json = serde_json::to_vec(invite).expect("an invite serializes");
    format!("{PREFIX}{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json))
}

pub fn decode_invite(code: &str) -> Result<Invite, String> {
    let bad = || "That isn’t a Multisurf invite code. Copy the whole code from the host Mac and try again.".to_string();
    // Codes pasted from chat apps can pick up spaces, line breaks or quotes.
    let cleaned: String = code.chars().filter(|c| !c.is_whitespace() && !matches!(c, '"' | '\'' | '`' | '“' | '”')).collect();
    let body = cleaned.strip_prefix(PREFIX).ok_or_else(bad)?;
    let json = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(body).map_err(|_| bad())?;
    let invite: Invite = serde_json::from_slice(&json).map_err(|_| bad())?;
    let hex64 = invite.fingerprint.len() == 64 && invite.fingerprint.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase());
    let room = invite.relay.as_deref().is_none_or(super::relay::is_room);
    if !hex64 || !room || invite.secret.is_empty() || invite.secret.len() > 128 || invite.addresses.len() > 16 || invite.name.len() > 200 {
        return Err(bad());
    }
    Ok(invite)
}

/// Device names come from the other Mac: keep them short and printable.
pub fn clean_name(name: Option<&str>) -> String {
    let s: String = name.unwrap_or_default().chars().filter(|c| !c.is_control()).take(64).collect();
    let s = s.trim();
    if s.is_empty() { "A Mac".to_string() } else { s.to_string() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Invite {
        Invite {
            name: "Kenzie’s MacBook Pro".into(),
            fingerprint: "ab".repeat(32),
            addresses: vec!["192.168.1.20:47615".into()],
            secret: "c2VjcmV0".into(),
            relay: Some("cd".repeat(32)),
        }
    }

    #[test]
    fn invites_round_trip_even_when_mangled_by_chat_apps() {
        let code = encode_invite(&sample());
        assert!(code.starts_with("MS1-"));
        assert_eq!(decode_invite(&code).unwrap(), sample());
        let pasted = format!("“{}\n {} ”", &code[..20], &code[20..]);
        assert_eq!(decode_invite(&pasted).unwrap(), sample());
    }

    #[test]
    fn rejects_other_text() {
        assert!(decode_invite("hello").is_err());
        assert!(decode_invite("MS1-!!!").is_err());
        let mut bad = sample();
        bad.fingerprint = "zz".repeat(32);
        assert!(decode_invite(&encode_invite(&bad)).is_err());
        let mut bad = sample();
        bad.relay = Some("../../elsewhere".into());
        assert!(decode_invite(&encode_invite(&bad)).is_err());
    }

    #[test]
    fn reads_invites_from_before_the_relay() {
        let mut old = sample();
        old.relay = None;
        let code = encode_invite(&old);
        assert_eq!(decode_invite(&code).unwrap().relay, None);
    }

    #[tokio::test]
    async fn reads_bounded_lines() {
        let data = b"one\ntwo\n".to_vec();
        let mut r = tokio::io::BufReader::new(&data[..]);
        assert_eq!(read_line(&mut r, 100).await.unwrap().as_deref(), Some("one"));
        assert_eq!(read_line(&mut r, 100).await.unwrap().as_deref(), Some("two"));
        assert_eq!(read_line(&mut r, 100).await.unwrap(), None);

        let long = vec![b'x'; 200];
        let mut r = tokio::io::BufReader::with_capacity(16, &long[..]);
        assert!(read_line(&mut r, 100).await.is_err());
    }

    #[test]
    fn cleans_names() {
        assert_eq!(clean_name(Some("  Sam\u{0}’s Mac ")), "Sam’s Mac");
        assert_eq!(clean_name(None), "A Mac");
    }
}
