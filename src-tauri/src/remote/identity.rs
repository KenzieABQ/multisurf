//! This Mac's identity for remote control: a self-signed certificate made once and
//! kept in the data folder. Other Macs know it by the SHA-256 of that certificate.

use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};

use rustls::pki_types::{CertificateDer, PrivatePkcs8KeyDer};
use sha2::{Digest, Sha256};

pub struct Identity {
    pub cert: CertificateDer<'static>,
    pub key: PrivatePkcs8KeyDer<'static>,
    /// Lowercase hex SHA-256 of the certificate.
    pub fingerprint: String,
}

static SHARED: Mutex<Option<Arc<Identity>>> = Mutex::new(None);

/// This Mac's identity, made the first time it's needed.
pub fn identity() -> Result<Arc<Identity>, String> {
    let mut slot = SHARED.lock().unwrap();
    if let Some(id) = slot.as_ref() {
        return Ok(id.clone());
    }
    let id = Arc::new(load_or_create(&super::data_dir())?);
    *slot = Some(id.clone());
    Ok(id)
}

fn load_or_create(dir: &Path) -> Result<Identity, String> {
    let (cert_path, key_path) = (dir.join("identity.crt"), dir.join("identity.key"));
    if let (Ok(cert), Ok(key)) = (std::fs::read(&cert_path), std::fs::read(&key_path)) {
        if !cert.is_empty() && !key.is_empty() {
            return Ok(from_der(cert, key));
        }
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("Couldn’t make the remote access folder: {e}"))?;
    let made = rcgen::generate_simple_self_signed(vec!["multisurf".to_string()]).map_err(|e| format!("Couldn’t make this Mac’s certificate: {e}"))?;
    let (cert, key) = (made.cert.der().to_vec(), made.signing_key.serialize_der());
    write_private(&key_path, &key)?;
    std::fs::write(&cert_path, &cert).map_err(|e| e.to_string())?;
    Ok(from_der(cert, key))
}

fn from_der(cert: Vec<u8>, key: Vec<u8>) -> Identity {
    let fingerprint = fingerprint(&cert);
    Identity { cert: CertificateDer::from(cert), key: PrivatePkcs8KeyDer::from(key), fingerprint }
}

/// Writes a file only this user can read.
pub fn write_private(path: &Path, data: &[u8]) -> Result<(), String> {
    use std::os::unix::fs::OpenOptionsExt;
    let tmp = path.with_extension("tmp");
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&tmp)
        .map_err(|e| e.to_string())?;
    f.write_all(data).map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

pub fn fingerprint(der: &[u8]) -> String {
    hex(&Sha256::digest(der))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The first 8 hex digits, grouped, for people to compare: "3fa9 c201".
pub fn short(fingerprint: &str) -> String {
    let s: String = fingerprint.chars().take(8).collect();
    if s.len() == 8 {
        format!("{} {}", &s[..4], &s[4..])
    } else {
        s
    }
}

/// Random bytes from the system.
pub fn random(n: usize) -> Vec<u8> {
    let mut buf = vec![0u8; n];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut buf))
        .expect("the system’s random source");
    buf
}

/// The Mac's name as set in System Settings › General › Sharing.
pub fn computer_name() -> String {
    let run = |cmd: &str, args: &[&str]| {
        std::process::Command::new(cmd)
            .args(args)
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .filter(|s| !s.is_empty())
    };
    run("/usr/sbin/scutil", &["--get", "ComputerName"])
        .or_else(|| run("/bin/hostname", &["-s"]))
        .unwrap_or_else(|| "Mac".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn makes_and_reloads_the_same_identity() {
        let dir = std::env::temp_dir().join(format!("multisurf-identity-{}", hex(&random(4))));
        let a = load_or_create(&dir).unwrap();
        let b = load_or_create(&dir).unwrap();
        assert_eq!(a.fingerprint, b.fingerprint);
        assert_eq!(a.fingerprint.len(), 64);
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(dir.join("identity.key")).unwrap().permissions().mode();
        assert_eq!(mode & 0o077, 0, "the private key must be readable only by its owner");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn short_fingerprints() {
        assert_eq!(short("3fa9c201deadbeef"), "3fa9 c201");
    }
}
