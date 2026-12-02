//! Fallbacks for networks that block or break Minecraft's download sites (school and
//! work networks often do). Each request goes to the official site first; only when
//! that fails does it try a public mirror of the same files: BMCLAPI for Mojang,
//! Fabric, Quilt, Forge and NeoForge, MCIM for Modrinth, and Aliyun for Maven Central.
//! Game files are still checked against the SHA-1s in Mojang's and the loaders' own
//! metadata, so a mirror can't swap them.
//! The same table lives in the server engine's `src/main/mirrors.ts`.

use crate::error::{Error, Result};

const BMCLAPI: &str = "https://bmclapi2.bangbang93.com";
const MCIM: &str = "https://mod.mcimirror.top";

/// Mirror URLs for the same file, best first. Empty when there's no mirror.
pub fn alternatives(url: &str) -> Vec<String> {
    let Ok(u) = reqwest::Url::parse(url) else { return Vec::new() };
    if u.scheme() != "https" {
        return Vec::new();
    }
    let path = u.path();
    let query = u.query().map(|q| format!("?{q}")).unwrap_or_default();
    let rest = format!("{path}{query}");
    let mirror = match u.host_str().unwrap_or_default() {
        "piston-meta.mojang.com" | "piston-data.mojang.com" | "launcher.mojang.com" | "launchermeta.mojang.com" => format!("{BMCLAPI}{rest}"),
        "resources.download.minecraft.net" => format!("{BMCLAPI}/assets{rest}"),
        "libraries.minecraft.net" | "maven.fabricmc.net" | "maven.minecraftforge.net" => format!("{BMCLAPI}/maven{rest}"),
        "maven.neoforged.net" => match path.strip_prefix("/releases") {
            Some(p) => format!("{BMCLAPI}/maven{p}{query}"),
            None => return Vec::new(),
        },
        "maven.quiltmc.org" => match path.strip_prefix("/repository/release") {
            Some(p) => format!("{BMCLAPI}/maven{p}{query}"),
            None => return Vec::new(),
        },
        "files.minecraftforge.net" => match path.strip_prefix("/maven/") {
            Some(p) => format!("{BMCLAPI}/maven/{p}{query}"),
            None => format!("{BMCLAPI}/maven{rest}"),
        },
        "meta.fabricmc.net" => format!("{BMCLAPI}/fabric-meta{rest}"),
        "meta.quiltmc.org" => format!("{BMCLAPI}/quilt-meta{rest}"),
        "api.modrinth.com" => format!("{MCIM}/modrinth{rest}"),
        "cdn.modrinth.com" => format!("{MCIM}{rest}"),
        "repo1.maven.org" | "repo.maven.apache.org" => match path.strip_prefix("/maven2") {
            Some(p) => format!("https://maven.aliyun.com/repository/central{p}{query}"),
            None => return Vec::new(),
        },
        _ => return Vec::new(),
    };
    vec![mirror]
}

/// Whether a failed answer is worth retrying elsewhere: a block page, a refusal or a
/// server error. A real "not found" from the official site isn't.
fn worth_retrying(res: &reqwest::Response) -> bool {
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
    let mut first_error: Option<Error> = None;
    for candidate in std::iter::once(url.to_string()).chain(alternatives(url)) {
        match build(&candidate).send().await {
            Ok(res) if res.status().is_success() && !worth_retrying(&res) => return Ok(res),
            Ok(res) if !worth_retrying(&res) => return Ok(res.error_for_status()?),
            Ok(res) => {
                let status = res.status();
                first_error.get_or_insert_with(|| Error::msg(format!("{} answered {status}", host_of(&candidate))));
            }
            Err(e) => {
                first_error.get_or_insert_with(|| e.into());
            }
        }
    }
    Err(first_error.unwrap_or_else(|| Error::msg("download failed")))
}

fn host_of(url: &str) -> String {
    reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::alternatives;

    #[test]
    fn maps_official_hosts_to_mirrors() {
        assert_eq!(
            alternatives("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"),
            ["https://bmclapi2.bangbang93.com/mc/game/version_manifest_v2.json"]
        );
        assert_eq!(alternatives("https://resources.download.minecraft.net/ab/abcd"), ["https://bmclapi2.bangbang93.com/assets/ab/abcd"]);
        assert_eq!(
            alternatives("https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.77/x.jar"),
            ["https://bmclapi2.bangbang93.com/maven/net/neoforged/neoforge/21.1.77/x.jar"]
        );
        assert_eq!(
            alternatives("https://api.modrinth.com/v2/search?query=sodium&limit=1"),
            ["https://mod.mcimirror.top/modrinth/v2/search?query=sodium&limit=1"]
        );
        assert_eq!(alternatives("https://meta.fabricmc.net/v2/versions/loader/1.21.1"), ["https://bmclapi2.bangbang93.com/fabric-meta/v2/versions/loader/1.21.1"]);
        assert!(alternatives("https://example.com/x").is_empty());
        assert!(alternatives("http://piston-meta.mojang.com/x").is_empty());
    }
}
