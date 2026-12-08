//! Fallbacks for networks that block or break Minecraft's download sites (school and
//! work networks often do). Each request goes to the official site first; only when
//! that fails does it try a public mirror of the same files: BMCLAPI for Mojang,
//! Fabric, Quilt, Forge and NeoForge, MCIM for Modrinth, and Aliyun for Maven Central.
//! Game files are still checked against the SHA-1s in Mojang's and the loaders' own
//! metadata, so a mirror can't swap them. A host that fails is tried last for the next
//! few minutes, so a blocked network doesn't wait out the same block for every file.
//! The same table lives in the server engine's `src/main/mirrors.ts`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::error::{Error, Result};

const BMCLAPI: &str = "https://bmclapi2.bangbang93.com";
const MCIM: &str = "https://mod.mcimirror.top";
/// Multisurf's own relay (relay/worker.js) for Modrinth, Mojang and the mod loaders.
/// MCIM's file mirror only redirects back to cdn.modrinth.com and BMCLAPI sometimes
/// sends requests back to Mojang, so on a network that blocks games this relay is
/// what gets files through. Same value in src/main/mirrors.ts.
pub const RELAY: &str = "https://multisurf-relay.multisurf.workers.dev";

/// Mirror URLs for the same file, best first. Empty when there's no mirror.
pub fn alternatives(url: &str) -> Vec<String> {
    let Ok(u) = reqwest::Url::parse(url) else { return Vec::new() };
    if u.scheme() != "https" {
        return Vec::new();
    }
    let path = u.path();
    let query = u.query().map(|q| format!("?{q}")).unwrap_or_default();
    let rest = format!("{path}{query}");
    let host = u.host_str().unwrap_or_default();
    let mirror = match host {
        "piston-meta.mojang.com" | "piston-data.mojang.com" | "launcher.mojang.com" | "launchermeta.mojang.com" => Some(format!("{BMCLAPI}{rest}")),
        "resources.download.minecraft.net" => Some(format!("{BMCLAPI}/assets{rest}")),
        "libraries.minecraft.net" | "maven.fabricmc.net" | "maven.minecraftforge.net" => Some(format!("{BMCLAPI}/maven{rest}")),
        "maven.neoforged.net" => path.strip_prefix("/releases").map(|p| format!("{BMCLAPI}/maven{p}{query}")),
        "maven.quiltmc.org" => path.strip_prefix("/repository/release").map(|p| format!("{BMCLAPI}/maven{p}{query}")),
        "files.minecraftforge.net" => Some(match path.strip_prefix("/maven/") {
            Some(p) => format!("{BMCLAPI}/maven/{p}{query}"),
            None => format!("{BMCLAPI}/maven{rest}"),
        }),
        "meta.fabricmc.net" => Some(format!("{BMCLAPI}/fabric-meta{rest}")),
        "meta.quiltmc.org" => Some(format!("{BMCLAPI}/quilt-meta{rest}")),
        "edge.forgecdn.net" => Some(format!("https://mediafilez.forgecdn.net{rest}")),
        h if RELAYED_GAME_HOSTS.contains(&h) => None,
        "api.modrinth.com" => return modrinth(format!("{MCIM}/modrinth{rest}"), &rest),
        "cdn.modrinth.com" => return modrinth(format!("{MCIM}{rest}"), &rest),
        "repo1.maven.org" | "repo.maven.apache.org" => {
            return path.strip_prefix("/maven2").map(|p| format!("https://maven.aliyun.com/repository/central{p}{query}")).into_iter().collect()
        }
        _ => return Vec::new(),
    };
    // The relay last: BMCLAPI is free to use, the relay has a daily request allowance.
    // Filters that block "games" usually block BMCLAPI too, and a host that fails moves
    // to the back for a while (candidates), so on such a network the relay soon goes first.
    let mut list: Vec<String> = mirror.into_iter().collect();
    if !RELAY.is_empty() && RELAYED_GAME_HOSTS.contains(&host) {
        list.push(format!("{}/h/{host}{rest}", RELAY.trim_end_matches('/')));
    }
    list
}

/// The game hosts the relay serves under /h/<host>/ (relay/worker.js GAME_HOSTS).
const RELAYED_GAME_HOSTS: &[&str] = &[
    "piston-meta.mojang.com",
    "piston-data.mojang.com",
    "launcher.mojang.com",
    "launchermeta.mojang.com",
    "resources.download.minecraft.net",
    "libraries.minecraft.net",
    "meta.fabricmc.net",
    "maven.fabricmc.net",
    "meta.quiltmc.org",
    "maven.quiltmc.org",
    "maven.minecraftforge.net",
    "files.minecraftforge.net",
    "maven.neoforged.net",
    "fill.papermc.io",
    "fill-data.papermc.io",
    // Add-on catalogs and the other server types.
    "mod.mcimirror.top",
    "edge.forgecdn.net",
    "media.forgecdn.net",
    "mediafilez.forgecdn.net",
    "hangar.papermc.io",
    "hangarcdn.papermc.io",
    "api.spiget.org",
    "cdn.spiget.org",
    "api.purpurmc.org",
    "hub.spigotmc.org",
    // Player heads: name lookups, skin profiles and the skin pictures.
    "api.mojang.com",
    "sessionserver.mojang.com",
    "textures.minecraft.net",
    "api.minecraftservices.com",
    "mc-heads.net",
];

/// Modrinth's mirrors: the relay first (it serves the files itself), then MCIM.
fn modrinth(mcim: String, rest: &str) -> Vec<String> {
    let mut list = Vec::with_capacity(2);
    if !RELAY.is_empty() {
        list.push(format!("{}{rest}", RELAY.trim_end_matches('/')));
    }
    list.push(mcim);
    list
}

/// Hosts that failed recently, so the next file goes to a mirror first instead of
/// waiting out the same block again. Forgotten after `FORGET_AFTER`, or as soon as
/// the host answers properly.
static FAILED: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);
const FORGET_AFTER: Duration = Duration::from_secs(10 * 60);

pub fn recently_failed(host: &str) -> bool {
    let guard = FAILED.lock().unwrap_or_else(|e| e.into_inner());
    guard.as_ref().and_then(|m| m.get(host)).is_some_and(|at| at.elapsed() < FORGET_AFTER)
}

/// Remember that `url`'s host failed (blocked, timed out or sent the wrong file).
pub fn note_failure(url: &str) {
    let host = host_of(url);
    if host.is_empty() {
        return;
    }
    let mut guard = FAILED.lock().unwrap_or_else(|e| e.into_inner());
    guard.get_or_insert_with(HashMap::new).insert(host, Instant::now());
}

/// Forget an earlier failure once the host works again.
pub fn note_success(url: &str) {
    let host = host_of(url);
    let mut guard = FAILED.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(m) = guard.as_mut() {
        m.remove(&host);
    }
}

/// Where downloads come from, chosen in Settings › Launcher › Downloads.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    /// The official sites, and a mirror only when they fail.
    Auto,
    /// Only Mojang's and the other projects' own sites, never a mirror.
    Official,
    /// Mirrors first, the official sites when a mirror fails.
    Mirror,
}

impl Source {
    pub fn parse(s: &str) -> Self {
        match s {
            "official" => Self::Official,
            "mirror" => Self::Mirror,
            _ => Self::Auto,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Official => "official",
            Self::Mirror => "mirror",
        }
    }
}

static SOURCE: AtomicU8 = AtomicU8::new(0);

pub fn set_source(source: Source) {
    SOURCE.store(source as u8, Ordering::Relaxed);
}

pub fn source() -> Source {
    match SOURCE.load(Ordering::Relaxed) {
        1 => Source::Official,
        2 => Source::Mirror,
        _ => Source::Auto,
    }
}

/// Every place to get `url` from, in the order to try them. Automatic: the official
/// site first, unless it failed in the last few minutes, then the mirrors.
pub fn candidates(url: &str) -> Vec<String> {
    let mirrors = alternatives(url);
    match source() {
        Source::Official => return vec![url.to_string()],
        Source::Mirror => return mirrors.into_iter().chain(std::iter::once(url.to_string())).collect(),
        Source::Auto => {}
    }
    let mut list: Vec<String> = Vec::with_capacity(mirrors.len() + 1);
    if recently_failed(&host_of(url)) {
        list.extend(mirrors.iter().filter(|m| !recently_failed(&host_of(m))).cloned());
        list.push(url.to_string());
        list.extend(mirrors.iter().filter(|m| recently_failed(&host_of(m))).cloned());
    } else {
        list.push(url.to_string());
        list.extend(mirrors);
    }
    list
}

/// Whether a failed answer is worth retrying elsewhere: a block page, a refusal or a
/// server error. A real "not found" from the official site isn't.
pub fn worth_retrying(res: &reqwest::Response) -> bool {
    let status = res.status().as_u16();
    if matches!(status, 403 | 407 | 429 | 451) || status >= 500 {
        return true;
    }
    // Filters often answer with their own web page instead of the file.
    res.status().is_success()
        && res
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|t| t.starts_with("text/html"))
}

/// Sends `build(url)`, then the same request to each mirror while the answer is a
/// failure worth retrying. Returns the first successful response.
pub async fn send<F>(url: &str, build: F) -> Result<reqwest::Response>
where
    F: Fn(&str) -> reqwest::RequestBuilder,
{
    let mut errors: Vec<String> = Vec::new();
    // A second round when nothing got through: the hosts that failed are now looked up
    // past the network's DNS (doh.rs), which is what a name-blocking filter needs.
    let first = candidates(url);
    let again: Vec<String> = first.iter().filter(|c| crate::doh::would_bypass(&host_of(c))).cloned().collect();
    for (round, candidate) in first.into_iter().map(|c| (0, c)).chain(again.into_iter().map(|c| (1, c))) {
        if round == 1 && errors.iter().all(|e| !e.contains("couldn't connect") && !e.contains("timed out")) {
            break;
        }
        match build(&candidate).send().await {
            Ok(res) if res.status().is_success() && !worth_retrying(&res) => {
                note_success(&candidate);
                return Ok(res);
            }
            Ok(res) if !worth_retrying(&res) => return Ok(res.error_for_status()?),
            Ok(res) => {
                note_failure(&candidate);
                errors.push(format!("{} answered {}", host_of(&candidate), res.status()));
            }
            Err(e) => {
                note_failure(&candidate);
                errors.push(format!("{}: {}", host_of(&candidate), describe(&e)));
            }
        }
    }
    Err(Error::msg(if errors.is_empty() { "download failed".to_string() } else { errors.join("; ") }))
}

/// A short reason for a network error, without reqwest's long chain of causes.
pub fn describe(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "timed out".into()
    } else if e.is_connect() {
        "couldn't connect (blocked or offline)".into()
    } else if e.is_body() || e.is_decode() {
        "the download was cut off".into()
    } else {
        e.to_string()
    }
}

pub fn host_of(url: &str) -> String {
    reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::alternatives;

    #[test]
    fn maps_official_hosts_to_mirrors() {
        assert_eq!(
            alternatives("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"),
            ["https://bmclapi2.bangbang93.com/mc/game/version_manifest_v2.json", "https://multisurf-relay.multisurf.workers.dev/h/piston-meta.mojang.com/mc/game/version_manifest_v2.json"]
        );
        assert_eq!(alternatives("https://resources.download.minecraft.net/ab/abcd"), ["https://bmclapi2.bangbang93.com/assets/ab/abcd", "https://multisurf-relay.multisurf.workers.dev/h/resources.download.minecraft.net/ab/abcd"]);
        assert_eq!(
            alternatives("https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.77/x.jar"),
            ["https://bmclapi2.bangbang93.com/maven/net/neoforged/neoforge/21.1.77/x.jar", "https://multisurf-relay.multisurf.workers.dev/h/maven.neoforged.net/releases/net/neoforged/neoforge/21.1.77/x.jar"]
        );
        assert_eq!(
            alternatives("https://api.modrinth.com/v2/search?query=sodium&limit=1"),
            ["https://multisurf-relay.multisurf.workers.dev/v2/search?query=sodium&limit=1", "https://mod.mcimirror.top/modrinth/v2/search?query=sodium&limit=1"]
        );
        assert_eq!(alternatives("https://meta.fabricmc.net/v2/versions/loader/1.21.1"), ["https://bmclapi2.bangbang93.com/fabric-meta/v2/versions/loader/1.21.1", "https://multisurf-relay.multisurf.workers.dev/h/meta.fabricmc.net/v2/versions/loader/1.21.1"]);
        assert!(alternatives("https://example.com/x").is_empty());
        assert!(alternatives("http://piston-meta.mojang.com/x").is_empty());
    }

    #[test]
    fn a_failed_host_goes_last() {
        let url = "https://piston-data.mojang.com/v1/objects/abc/client.jar";
        assert_eq!(super::candidates(url)[0], url);
        super::note_failure(url);
        let relay = "https://multisurf-relay.multisurf.workers.dev/h/piston-data.mojang.com/v1/objects/abc/client.jar";
        assert_eq!(super::candidates(url), ["https://bmclapi2.bangbang93.com/v1/objects/abc/client.jar", relay, url]);
        // On a network that blocks games, BMCLAPI fails too and the relay goes first.
        super::note_failure("https://bmclapi2.bangbang93.com/");
        assert_eq!(super::candidates(url)[0], relay);
        super::note_success("https://bmclapi2.bangbang93.com/");
        super::note_success(url);
        assert_eq!(super::candidates(url)[0], url);
    }
}
