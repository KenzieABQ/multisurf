//! Forge and NeoForge for the Play side. Their installers are meant to be run by hand
//! and download everything themselves, from sites a school network often blocks, so
//! Multisurf does the installer's work instead, the way other launchers do:
//!
//! 1. download the installer and read its `install_profile.json` and `version.json`;
//! 2. download every library both list, plus Minecraft's client jar and mappings,
//!    through the usual downloader (mirrors, the relay, hash checks);
//! 3. run the installer's "processors" (small Java tools that patch Minecraft) with
//!    the data the profile describes, skipping any whose output is already there;
//! 4. save the version JSON, which inherits from the Minecraft version, so the
//!    launcher starts it like any other.
//!
//! Only installers with processors are supported: Forge for Minecraft 1.13 and newer,
//! and NeoForge (1.20.2 and newer).

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::Value;

use crate::config::Paths;
use crate::downloader::{DownloadTask, Downloader};
use crate::error::{Error, Result};
use crate::java_detector::{self, Arch};
use crate::manifest::{self, MavenCoord};

const FORGE_MAVEN: &str = "https://maven.minecraftforge.net";
const NEO_MAVEN: &str = "https://maven.neoforged.net/releases";
const FORGE_PROMOS: &str = "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json";

// ───────────────────────────── versions ─────────────────────────────

/// Every Forge build, as "mcversion-forgeversion", newest first.
async fn forge_all(http: &reqwest::Client) -> Result<Vec<String>> {
    let xml = crate::mirrors::send(&format!("{FORGE_MAVEN}/net/minecraftforge/forge/maven-metadata.xml"), |u| http.get(u))
        .await?
        .text()
        .await?;
    let mut list = maven_versions(&xml);
    list.reverse();
    Ok(list)
}

async fn neoforge_all(http: &reqwest::Client) -> Result<Vec<String>> {
    let xml = crate::mirrors::send(&format!("{NEO_MAVEN}/net/neoforged/neoforge/maven-metadata.xml"), |u| http.get(u))
        .await?
        .text()
        .await?;
    let mut list = maven_versions(&xml);
    list.sort_by(|a, b| compare_dotted(b, a));
    Ok(list)
}

fn maven_versions(xml: &str) -> Vec<String> {
    xml.split("<version>").skip(1).filter_map(|s| s.split("</version>").next()).map(|s| s.trim().to_string()).collect()
}

/// NeoForge numbers releases after Minecraft: 21.1.77 is for 1.21.1, 20.4.x for 1.20.4,
/// and from the year-based versions 26.3.0.118 is for 26.3.
pub fn neoforge_minecraft(v: &str) -> String {
    let core = v.split('-').next().unwrap_or(v);
    let parts: Vec<&str> = core.split('.').collect();
    if parts.first().and_then(|p| p.parse::<u32>().ok()).is_some_and(|n| n >= 26) {
        let mut mc: Vec<&str> = parts[..parts.len().saturating_sub(1)].to_vec();
        if mc.last() == Some(&"0") {
            mc.pop();
        }
        return mc.join(".");
    }
    match parts.as_slice() {
        [major, "0", ..] => format!("1.{major}"),
        [major, minor, ..] => format!("1.{major}.{minor}"),
        _ => core.to_string(),
    }
}

pub fn compare_versions(a: &str, b: &str) -> std::cmp::Ordering {
    compare_dotted(a, b)
}

fn compare_dotted(a: &str, b: &str) -> std::cmp::Ordering {
    let num = |s: &str| -> Vec<u64> { s.split(|c: char| c == '.' || c == '-').map(|p| p.parse::<u64>().unwrap_or(0)).collect() };
    num(a).cmp(&num(b))
}

/// Forge supports these Minecraft versions with installers Multisurf can run.
fn forge_supported(mc: &str) -> bool {
    let p: Vec<u32> = mc.split('.').filter_map(|x| x.parse().ok()).collect();
    match p.as_slice() {
        [1, minor, ..] => *minor >= 13,
        [major, ..] => *major >= 26,
        _ => false,
    }
}

/// Minecraft versions a loader has builds for, newest first.
pub async fn minecraft_versions(http: &reqwest::Client, loader: &str) -> Result<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    match loader {
        "forge" => {
            for v in forge_all(http).await? {
                let mc = v.split('-').next().unwrap_or_default().to_string();
                if forge_supported(&mc) && !out.contains(&mc) {
                    out.push(mc);
                }
            }
        }
        "neoforge" => {
            for v in neoforge_all(http).await? {
                let mc = neoforge_minecraft(&v);
                if !out.contains(&mc) {
                    out.push(mc);
                }
            }
        }
        _ => return Err(Error::msg("Unknown loader")),
    }
    out.sort_by(|a, b| compare_dotted(b, a));
    Ok(out)
}

/// A loader build for the wizard: its version and whether it's the recommended one.
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoaderBuild {
    pub version: String,
    pub recommended: bool,
    pub beta: bool,
}

/// Builds for one Minecraft version, newest first.
pub async fn builds(http: &reqwest::Client, loader: &str, minecraft: &str) -> Result<Vec<LoaderBuild>> {
    match loader {
        "forge" => {
            let promos: Value = match crate::mirrors::send(FORGE_PROMOS, |u| http.get(u)).await {
                Ok(r) => r.json().await.unwrap_or(Value::Null),
                Err(_) => Value::Null,
            };
            let recommended = promos["promos"][format!("{minecraft}-recommended")].as_str().map(str::to_string);
            let prefix = format!("{minecraft}-");
            Ok(forge_all(http)
                .await?
                .into_iter()
                .filter_map(|v| v.strip_prefix(&prefix).map(str::to_string))
                // Old builds carry a third part ("1.12.2-14.23.5.2860-1.12.2"); those have no processors.
                .filter(|v| !v.contains('-'))
                .map(|v| LoaderBuild { recommended: recommended.as_deref() == Some(v.as_str()), beta: false, version: v })
                .collect())
        }
        "neoforge" => {
            let list: Vec<LoaderBuild> = neoforge_all(http)
                .await?
                .into_iter()
                .filter(|v| neoforge_minecraft(v) == minecraft)
                .map(|v| LoaderBuild { beta: v.contains("beta") || v.contains("alpha"), recommended: false, version: v })
                .collect();
            Ok(list)
        }
        _ => Err(Error::msg("Unknown loader")),
    }
}

/// The build to use when none is chosen: Forge's recommended one, else the newest.
async fn default_build(http: &reqwest::Client, loader: &str, minecraft: &str) -> Result<String> {
    let list = builds(http, loader, minecraft).await?;
    list.iter()
        .find(|b| b.recommended)
        .or_else(|| list.iter().find(|b| !b.beta))
        .or_else(|| list.first())
        .map(|b| b.version.clone())
        .ok_or_else(|| Error::msg(format!("{} has no build for Minecraft {minecraft}", if loader == "forge" { "Forge" } else { "NeoForge" })))
}

// ───────────────────────────── install ─────────────────────────────

#[derive(Deserialize)]
struct InstallProfile {
    #[serde(default)]
    data: HashMap<String, SidedData>,
    #[serde(default)]
    processors: Vec<Processor>,
    #[serde(default)]
    libraries: Vec<manifest::Library>,
    json: Option<String>,
}

#[derive(Deserialize)]
struct SidedData {
    client: String,
}

#[derive(Deserialize)]
struct Processor {
    jar: String,
    #[serde(default)]
    classpath: Vec<String>,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    outputs: HashMap<String, String>,
    sides: Option<Vec<String>>,
}

/// Installs Forge or NeoForge for `minecraft` and returns the version id to launch and
/// the loader build used. `report` gets a line for each step.
pub async fn install(
    paths: &Paths,
    http: &reqwest::Client,
    loader: &str,
    minecraft: &str,
    build: Option<&str>,
    report: &(dyn Fn(String) + Send + Sync),
) -> Result<(String, String)> {
    let check = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+' | '_'));
    if !check(minecraft) || build.is_some_and(|b| !check(b)) {
        return Err(Error::msg("Unknown version"));
    }
    let product = if loader == "forge" { "Forge" } else { "NeoForge" };
    let build = match build {
        Some(b) => b.to_string(),
        None => default_build(http, loader, minecraft).await?,
    };
    let installer_url = match loader {
        "forge" => {
            if !forge_supported(minecraft) {
                return Err(Error::msg("Multisurf installs Forge for Minecraft 1.13 and newer."));
            }
            format!("{FORGE_MAVEN}/net/minecraftforge/forge/{minecraft}-{build}/forge-{minecraft}-{build}-installer.jar")
        }
        "neoforge" => format!("{NEO_MAVEN}/net/neoforged/neoforge/{build}/neoforge-{build}-installer.jar"),
        _ => return Err(Error::msg("Unknown loader")),
    };

    let downloader = Downloader::new(http.clone(), 16);
    let work = paths.root.join(".forge-install").join(format!("{loader}-{minecraft}-{build}"));
    std::fs::create_dir_all(&work)?;
    let result = run(paths, http, &downloader, product, minecraft, &installer_url, &work, report).await;
    let _ = std::fs::remove_dir_all(&work);
    result.map(|id| (id, build))
}

#[allow(clippy::too_many_arguments)]
async fn run(
    paths: &Paths,
    http: &reqwest::Client,
    downloader: &Downloader,
    product: &str,
    minecraft: &str,
    installer_url: &str,
    work: &Path,
    report: &(dyn Fn(String) + Send + Sync),
) -> Result<String> {
    // 1. The installer, checked against the SHA-1 its Maven publishes next to it.
    report(format!("Downloading {product}’s installer"));
    let sha1 = match crate::mirrors::send(&format!("{installer_url}.sha1"), |u| http.get(u)).await {
        Ok(r) => r.text().await.ok().map(|t| t.split_whitespace().next().unwrap_or_default().to_string()).filter(|s| s.len() == 40),
        Err(_) => None,
    };
    let installer = work.join("installer.jar");
    downloader.fetch_one(&DownloadTask { url: installer_url.to_string(), path: installer.clone(), sha1, size: None }).await?;

    let (profile, version_text) = {
        let installer = installer.clone();
        tokio::task::spawn_blocking(move || -> Result<(String, String)> {
            let mut zip = zip::ZipArchive::new(std::io::BufReader::new(std::fs::File::open(&installer)?))?;
            let profile = read_entry(&mut zip, "install_profile.json")?.ok_or_else(|| Error::msg("This installer has no install profile"))?;
            let version = read_entry(&mut zip, "version.json")?;
            Ok((profile, version.unwrap_or_default()))
        })
        .await
        .map_err(|e| Error::msg(e.to_string()))??
    };
    let raw: Value = serde_json::from_str(&profile)?;
    if raw.get("versionInfo").is_some() || raw.get("processors").is_none() {
        return Err(Error::msg(format!("This {product} build uses an old installer Multisurf can’t run. Choose a newer build or Minecraft version.")));
    }
    let profile: InstallProfile = serde_json::from_value(raw)?;
    let mut version: Value = if version_text.is_empty() {
        let name = profile.json.as_deref().unwrap_or("/version.json").trim_start_matches('/').to_string();
        let installer = installer.clone();
        let text = tokio::task::spawn_blocking(move || -> Result<Option<String>> {
            let mut zip = zip::ZipArchive::new(std::io::BufReader::new(std::fs::File::open(&installer)?))?;
            read_entry(&mut zip, &name)
        })
        .await
        .map_err(|e| Error::msg(e.to_string()))??
        .ok_or_else(|| Error::msg("This installer has no version file"))?;
        serde_json::from_str(&text)?
    } else {
        serde_json::from_str(&version_text)?
    };
    let id = version["id"].as_str().filter(|s| s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+' | '_'))).ok_or_else(|| Error::msg("The loader has an odd version id"))?.to_string();

    // 2. Minecraft itself: its version JSON, client jar and the client mappings.
    report(format!("Downloading Minecraft {minecraft}"));
    let manifest = manifest::load_manifest(http, paths, false).await.ok().map(|(m, _)| m);
    let vanilla = manifest::load_version(downloader, paths, manifest.as_ref(), minecraft).await?;
    let client_jar = paths.version_jar(minecraft);
    if let Some(c) = vanilla.downloads.as_ref().and_then(|d| d.client.as_ref()) {
        downloader.fetch_one(&DownloadTask { url: c.url.clone(), path: client_jar.clone(), sha1: c.sha1.clone(), size: c.size }).await?;
    }
    let vanilla_raw: Value = manifest::read_json(&paths.version_json(minecraft))?;

    // 3. Every library the installer and the loader list. Those without a URL come
    //    from the installer's own maven/ folder, or are made by the processors.
    let version_libs: Vec<manifest::Library> = serde_json::from_value(version["libraries"].clone()).unwrap_or_default();
    let mut tasks = Vec::new();
    let mut bundled = Vec::new();
    for lib in profile.libraries.iter().chain(version_libs.iter()) {
        let Some(coord) = MavenCoord::parse(&lib.name) else { continue };
        let artifact = lib.downloads.as_ref().and_then(|d| d.artifact.as_ref());
        let rel = artifact.and_then(|a| a.path.clone()).unwrap_or_else(|| coord.path());
        let path = paths.libraries.join(&rel);
        let url = artifact.map(|a| a.url.clone()).filter(|u| !u.is_empty()).or_else(|| lib.url.as_ref().map(|base| format!("{}/{}", base.trim_end_matches('/'), rel)));
        match url {
            Some(url) => tasks.push(DownloadTask { url, path, sha1: artifact.and_then(|a| a.sha1.clone()).or_else(|| lib.sha1.clone()), size: artifact.and_then(|a| a.size) }),
            None => bundled.push((format!("maven/{rel}"), path)),
        }
    }
    let count = tasks.len();
    report(format!("Downloading {count} {product} libraries"));
    downloader.run("forge", tasks, |_| {}).await?;
    {
        let installer = installer.clone();
        tokio::task::spawn_blocking(move || -> Result<()> {
            let mut zip = zip::ZipArchive::new(std::io::BufReader::new(std::fs::File::open(&installer)?))?;
            for (entry, path) in bundled {
                if let Ok(mut e) = zip.by_name(&entry) {
                    std::fs::create_dir_all(path.parent().unwrap())?;
                    let mut out = std::fs::File::create(&path)?;
                    std::io::copy(&mut e, &mut out)?;
                }
            }
            Ok(())
        })
        .await
        .map_err(|e| Error::msg(e.to_string()))??;
    }

    // 4. The processors.
    let mut data: HashMap<String, String> = HashMap::new();
    for (key, value) in &profile.data {
        let v = &value.client;
        let resolved = if let Some(coord) = v.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
            lib_path(paths, coord)?.to_string_lossy().into_owned()
        } else if let Some(lit) = v.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
            lit.to_string()
        } else if v.starts_with('/') {
            let out = work.join("data").join(v.trim_start_matches('/'));
            let entry = v.trim_start_matches('/').to_string();
            let installer = installer.clone();
            let target = out.clone();
            tokio::task::spawn_blocking(move || -> Result<()> {
                let mut zip = zip::ZipArchive::new(std::io::BufReader::new(std::fs::File::open(&installer)?))?;
                let mut e = zip.by_name(&entry).map_err(|_| Error::msg(format!("The installer is missing {entry}")))?;
                std::fs::create_dir_all(target.parent().unwrap())?;
                std::io::copy(&mut e, &mut std::fs::File::create(&target)?)?;
                Ok(())
            })
            .await
            .map_err(|e| Error::msg(e.to_string()))??;
            out.to_string_lossy().into_owned()
        } else {
            v.clone()
        };
        data.insert(key.clone(), resolved);
    }
    let s = |p: &Path| p.to_string_lossy().into_owned();
    data.insert("SIDE".into(), "client".into());
    data.insert("MINECRAFT_JAR".into(), s(&client_jar));
    data.insert("MINECRAFT_VERSION".into(), minecraft.to_string());
    data.insert("ROOT".into(), s(&paths.root));
    data.insert("INSTALLER".into(), s(&installer));
    data.insert("LIBRARY_DIR".into(), s(&paths.libraries));

    let processors: Vec<&Processor> = profile.processors.iter().filter(|p| p.sides.as_ref().is_none_or(|s| s.iter().any(|x| x == "client"))).collect();
    if !processors.is_empty() {
        let required = vanilla.required_java().max(17);
        let java = find_java(http, required).await?;
        for (i, p) in processors.iter().enumerate() {
            let args: Vec<String> = p.args.iter().map(|a| resolve_arg(paths, a, &data)).collect::<Result<_>>()?;
            // Mojang's mappings: fetched here, with the fallbacks, rather than by the tool.
            if let Some(pos) = args.iter().position(|a| a == "DOWNLOAD_MOJMAPS") {
                let _ = pos;
                let output = args.windows(2).find(|w| w[0] == "--output").map(|w| PathBuf::from(&w[1])).ok_or_else(|| Error::msg("The mappings step has no output"))?;
                let m = &vanilla_raw["downloads"]["client_mappings"];
                let url = m["url"].as_str().ok_or_else(|| Error::msg(format!("Minecraft {minecraft} has no mappings for {product}")))?;
                downloader
                    .fetch_one(&DownloadTask { url: url.to_string(), path: output, sha1: m["sha1"].as_str().map(str::to_string), size: m["size"].as_u64() })
                    .await?;
                continue;
            }
            if outputs_ready(paths, p, &data)? {
                continue;
            }
            report(format!("Setting up {product} ({}/{})", i + 1, processors.len()));
            let jar = lib_path(paths, &p.jar)?;
            let main = main_class(&jar)?;
            let mut cp = vec![s(&jar)];
            for c in &p.classpath {
                cp.push(s(&lib_path(paths, c)?));
            }
            let out = tokio::process::Command::new(&java).arg("-cp").arg(cp.join(":")).arg(&main).args(&args).current_dir(work).output().await?;
            if !out.status.success() {
                let text = String::from_utf8_lossy(&out.stderr);
                let tail: Vec<&str> = text.lines().rev().take(6).collect::<Vec<_>>().into_iter().rev().collect();
                return Err(Error::msg(format!("{product}’s setup step {} failed: {}", i + 1, tail.join(" ").chars().take(400).collect::<String>())));
            }
            if !outputs_ready(paths, p, &data)? && !p.outputs.is_empty() {
                return Err(Error::msg(format!("{product}’s setup step {} made a file that doesn’t match. Try again.", i + 1)));
            }
        }
    }

    // 5. The version JSON. Its client jar carries the loader's name: Forge's module
    //    setup expects `<version id>.jar`.
    version["jar"] = Value::String(id.clone());
    let file = paths.version_json(&id);
    std::fs::create_dir_all(file.parent().unwrap())?;
    std::fs::write(&file, serde_json::to_vec_pretty(&version)?)?;
    Ok(id)
}

fn read_entry<R: std::io::Read + std::io::Seek>(zip: &mut zip::ZipArchive<R>, name: &str) -> Result<Option<String>> {
    match zip.by_name(name) {
        Ok(mut e) => {
            let mut text = String::new();
            e.read_to_string(&mut text)?;
            Ok(Some(text))
        }
        Err(_) => Ok(None),
    }
}

fn lib_path(paths: &Paths, coord: &str) -> Result<PathBuf> {
    let c = MavenCoord::parse(coord).ok_or_else(|| Error::msg(format!("Odd library name: {coord}")))?;
    let rel = c.path();
    if rel.contains("..") {
        return Err(Error::msg(format!("Odd library name: {coord}")));
    }
    Ok(paths.libraries.join(rel))
}

/// `{KEY}` → the data value, `[coord]` → a library's path, anything else as it is.
fn resolve_arg(paths: &Paths, arg: &str, data: &HashMap<String, String>) -> Result<String> {
    if let Some(key) = arg.strip_prefix('{').and_then(|s| s.strip_suffix('}')) {
        return data.get(key).cloned().ok_or_else(|| Error::msg(format!("The installer needs {key}, which it doesn’t provide")));
    }
    if let Some(coord) = arg.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
        return Ok(lib_path(paths, coord)?.to_string_lossy().into_owned());
    }
    Ok(arg.to_string())
}

/// Whether every file a processor makes is already there with the right SHA-1.
fn outputs_ready(paths: &Paths, p: &Processor, data: &HashMap<String, String>) -> Result<bool> {
    if p.outputs.is_empty() {
        return Ok(false);
    }
    for (file, hash) in &p.outputs {
        let path = PathBuf::from(resolve_arg(paths, file, data)?);
        let expected = resolve_arg(paths, hash, data)?;
        let expected = expected.trim_matches('\'');
        match crate::downloader::sha1_file(&path) {
            Ok(h) if h.eq_ignore_ascii_case(expected) => {}
            _ => return Ok(false),
        }
    }
    Ok(true)
}

fn main_class(jar: &Path) -> Result<String> {
    let mut zip = zip::ZipArchive::new(std::io::BufReader::new(std::fs::File::open(jar)?))?;
    let manifest = read_entry(&mut zip, "META-INF/MANIFEST.MF")?.unwrap_or_default();
    manifest
        .lines()
        .find_map(|l| l.strip_prefix("Main-Class:"))
        .map(|s| s.trim().to_string())
        .ok_or_else(|| Error::msg(format!("{} has no main class", jar.display())))
}

/// A Java to run the processors with: one already here, or Temurin downloaded.
async fn find_java(http: &reqwest::Client, required: u32) -> Result<PathBuf> {
    let installs = java_detector::detect().await;
    if let Some(j) = java_detector::select(&installs, required, false).filter(|j| j.arch == Arch::host() || Arch::host() != Arch::Arm64) {
        return Ok(PathBuf::from(&j.path));
    }
    let j = crate::java_install::install_with(http, required, false, |_| {}).await?;
    Ok(PathBuf::from(j.path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn neoforge_numbers_map_to_minecraft() {
        assert_eq!(neoforge_minecraft("21.1.77"), "1.21.1");
        assert_eq!(neoforge_minecraft("20.4.237"), "1.20.4");
        assert_eq!(neoforge_minecraft("21.0.10-beta"), "1.21");
        assert_eq!(neoforge_minecraft("26.3.0.118"), "26.3");
        assert_eq!(neoforge_minecraft("26.1.2.5"), "26.1.2");
    }

    #[test]
    fn forge_needs_processors() {
        assert!(forge_supported("1.20.1"));
        assert!(forge_supported("1.13.2"));
        assert!(!forge_supported("1.12.2"));
        assert!(forge_supported("26.1"));
    }
}
