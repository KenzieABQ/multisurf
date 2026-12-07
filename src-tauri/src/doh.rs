//! Name lookups that get past DNS filters. Many school and work networks block sites by
//! answering their names with nothing, or with an address that goes nowhere. The app's
//! HTTP client asks the Mac first, as usual; when that fails, gives a dead-end address,
//! or the host failed recently (mirrors.rs), it asks public DNS-over-HTTPS resolvers
//! instead, reached by their IP addresses so no lookup is needed to find them.
//! Downloads are still checked against their published hashes, so a wrong address
//! can't swap a file.

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use serde::Deserialize;

/// Resolvers whose certificates cover their IP addresses.
const RESOLVERS: &[&str] = &["https://1.1.1.1/dns-query", "https://8.8.8.8/resolve", "https://1.0.0.1/dns-query", "https://8.8.4.4/resolve"];
const MIN_TTL: u64 = 60;
const MAX_TTL: u64 = 3600;

pub struct Resolver;

impl Resolve for Resolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().trim_end_matches('.').to_ascii_lowercase();
        Box::pin(async move {
            let system = || async { tokio::net::lookup_host((host.as_str(), 0)).await.map(|a| a.collect::<Vec<_>>()) };
            if !worth_doh(&host) {
                return Ok(boxed(system().await?));
            }
            // Blocked recently: skip what the network says.
            if crate::mirrors::recently_failed(&host) {
                if let Some(addrs) = lookup(&host).await {
                    return Ok(boxed(addrs));
                }
                return Ok(boxed(system().await?));
            }
            match system().await {
                Ok(addrs) if addrs.iter().any(|a| usable(a.ip())) => Ok(boxed(addrs)),
                other => match lookup(&host).await {
                    Some(addrs) => Ok(boxed(addrs)),
                    None => Ok(boxed(other?)),
                },
            }
        })
    }
}

fn boxed(addrs: Vec<SocketAddr>) -> Addrs {
    Box::new(addrs.into_iter())
}

/// Whether a lookup of `host` can go past the network's DNS.
pub fn would_bypass(host: &str) -> bool {
    worth_doh(host)
}

/// Public names only: not this Mac, the local network, or a bare address.
fn worth_doh(host: &str) -> bool {
    host.contains('.') && host.parse::<IpAddr>().is_err() && !host.ends_with(".local") && !host.ends_with(".lan") && !host.ends_with(".internal") && !host.ends_with(".home.arpa")
}

/// An address a public download site could really have. Filters answer blocked names
/// with 0.0.0.0, 127.0.0.1 or a private address.
fn usable(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => !(v.is_unspecified() || v.is_loopback() || v.is_private() || v.is_link_local() || v.is_broadcast()),
        IpAddr::V6(v) => !(v.is_unspecified() || v.is_loopback() || (v.segments()[0] & 0xfe00) == 0xfc00 || (v.segments()[0] & 0xffc0) == 0xfe80),
    }
}

static CACHE: Mutex<Option<HashMap<String, (Vec<SocketAddr>, Instant)>>> = Mutex::new(None);

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(concat!("Multisurf/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(4))
            .build()
            .expect("failed to build DNS client")
    })
}

#[derive(Deserialize)]
struct Answer {
    #[serde(rename = "Answer", default)]
    answer: Vec<Record>,
}

#[derive(Deserialize)]
struct Record {
    #[serde(rename = "type")]
    kind: u16,
    #[serde(rename = "TTL", default)]
    ttl: u64,
    data: String,
}

/// `host`'s IPv4 addresses from the first resolver that answers, or None.
pub async fn lookup(host: &str) -> Option<Vec<SocketAddr>> {
    {
        let guard = CACHE.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((addrs, until)) = guard.as_ref().and_then(|m| m.get(host)) {
            if Instant::now() < *until {
                return Some(addrs.clone());
            }
        }
    }
    for resolver in RESOLVERS {
        let Ok(res) = client().get(*resolver).query(&[("name", host), ("type", "A")]).header("Accept", "application/dns-json").send().await else {
            continue;
        };
        let Ok(answer) = res.json::<Answer>().await else { continue };
        let records: Vec<&Record> = answer.answer.iter().filter(|r| r.kind == 1).collect();
        let addrs: Vec<SocketAddr> = records.iter().filter_map(|r| r.data.parse::<IpAddr>().ok()).filter(|ip| usable(*ip)).map(|ip| SocketAddr::new(ip, 0)).collect();
        if addrs.is_empty() {
            continue;
        }
        let ttl = records.iter().map(|r| r.ttl).min().unwrap_or(MIN_TTL).clamp(MIN_TTL, MAX_TTL);
        let mut guard = CACHE.lock().unwrap_or_else(|e| e.into_inner());
        guard.get_or_insert_with(HashMap::new).insert(host.to_string(), (addrs.clone(), Instant::now() + Duration::from_secs(ttl)));
        return Some(addrs);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dead_end_addresses_are_not_usable() {
        for ip in ["0.0.0.0", "127.0.0.1", "10.1.2.3", "192.168.1.1", "172.16.0.1", "169.254.1.1", "::1", "fd00::1"] {
            assert!(!usable(ip.parse().unwrap()), "{ip}");
        }
        assert!(usable("151.101.65.242".parse().unwrap()));
    }

    #[test]
    fn local_names_stay_local() {
        assert!(worth_doh("cdn.modrinth.com"));
        assert!(!worth_doh("localhost"));
        assert!(!worth_doh("my-mac.local"));
        assert!(!worth_doh("192.168.1.5"));
    }

    #[tokio::test]
    #[ignore = "reaches the network"]
    async fn looks_up_through_https() {
        let addrs = lookup("cdn.modrinth.com").await.expect("no DoH answer");
        assert!(!addrs.is_empty());
        // And the app's client connects with it.
        let http = crate::downloader::Downloader::http_client();
        crate::mirrors::note_failure("https://api.modrinth.com/");
        let res = http.get("https://api.modrinth.com/v2/project/AANobbMI").send().await.unwrap();
        assert!(res.status().is_success());
        crate::mirrors::note_success("https://api.modrinth.com/");
    }
}
