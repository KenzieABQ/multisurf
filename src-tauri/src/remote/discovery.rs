//! Finding paired Macs on the same network with Bonjour, so a host whose address
//! changed (a new Wi-Fi, a new lease) is still found. The fingerprint's first 16 hex
//! digits identify a host; the TLS handshake still checks the whole fingerprint.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use mdns_sd::{ServiceDaemon, ServiceEvent, ServiceInfo};

const SERVICE: &str = "_multisurf._tcp.local.";

fn daemon() -> Option<&'static ServiceDaemon> {
    static DAEMON: OnceLock<Option<ServiceDaemon>> = OnceLock::new();
    DAEMON
        .get_or_init(|| match ServiceDaemon::new() {
            Ok(d) => Some(d),
            Err(e) => {
                eprintln!("[remote] Bonjour isn’t available: {e}");
                None
            }
        })
        .as_ref()
}

pub fn short_id(fingerprint: &str) -> &str {
    &fingerprint[..16.min(fingerprint.len())]
}

/// Announces this Mac while it hosts. Dropping it stops the announcement.
pub struct Advert {
    fullname: String,
}

impl Drop for Advert {
    fn drop(&mut self) {
        if let Some(d) = daemon() {
            let _ = d.unregister(&self.fullname);
        }
    }
}

pub fn advertise(name: &str, fingerprint: &str, port: u16) -> Result<Advert, String> {
    let d = daemon().ok_or("Bonjour isn’t available.")?;
    let id = short_id(fingerprint);
    let instance: String = format!("{name} {}", &id[..6]).chars().filter(|c| *c != '.').take(60).collect();
    let info = ServiceInfo::new(SERVICE, &instance, &format!("multisurf-{id}.local."), "", port, &[("id", id), ("v", "1")][..])
        .map_err(|e| e.to_string())?
        .enable_addr_auto();
    let fullname = info.get_fullname().to_string();
    d.register(info).map_err(|e| e.to_string())?;
    Ok(Advert { fullname })
}

/// Addresses seen for each host, by short id, as "ip:port".
pub type Found = Arc<Mutex<HashMap<String, Vec<String>>>>;

/// Watches for hosts until the app quits. `on_found` runs with a host's short id.
pub fn browse(found: Found, on_found: impl Fn(&str) + Send + 'static) {
    let Some(d) = daemon() else { return };
    let rx = match d.browse(SERVICE) {
        Ok(rx) => rx,
        Err(e) => return eprintln!("[remote] couldn’t look for Macs: {e}"),
    };
    std::thread::spawn(move || {
        while let Ok(event) = rx.recv() {
            if let ServiceEvent::ServiceResolved(info) = event {
                let Some(id) = info.get_property_val_str("id").map(str::to_string) else { continue };
                let port = info.get_port();
                let mut addrs: Vec<String> = info.get_addresses_v4().iter().map(|ip| format!("{ip}:{port}")).collect();
                addrs.sort();
                let changed = found.lock().unwrap().insert(id.clone(), addrs.clone()) != Some(addrs);
                if changed {
                    on_found(&id);
                }
            }
        }
    });
}
