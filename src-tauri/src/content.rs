//! What's inside a game folder: mods, resource packs, shader packs, worlds and
//! screenshots. Lists them with their names and icons read from the files, turns them
//! on and off (`.disabled`, as other launchers do), moves them to the Trash, adds files,
//! and installs new ones from Modrinth.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use base64::Engine as _;
use serde::Serialize;
use serde_json::Value;

use crate::downloader::{DownloadTask, Downloader};
use crate::error::{Error, Result};
use crate::modrinth;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Mods,
    ResourcePacks,
    ShaderPacks,
    Worlds,
    Screenshots,
}

impl Kind {
    pub fn parse(s: &str) -> Result<Kind> {
        Ok(match s {
            "mods" => Kind::Mods,
            "resourcepacks" => Kind::ResourcePacks,
            "shaderpacks" => Kind::ShaderPacks,
            "worlds" => Kind::Worlds,
            "screenshots" => Kind::Screenshots,
            _ => return Err(Error::msg("Unknown kind of content")),
        })
    }

    pub fn folder(self) -> &'static str {
        match self {
            Kind::Mods => "mods",
            Kind::ResourcePacks => "resourcepacks",
            Kind::ShaderPacks => "shaderpacks",
            Kind::Worlds => "saves",
            Kind::Screenshots => "screenshots",
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentItem {
    /// File or folder name inside the kind's folder (with `.disabled` if it's off).
    pub file: String,
    pub name: String,
    pub version: Option<String>,
    pub description: Option<String>,
    /// A data: URL, for icons read out of jars and packs.
    pub icon: Option<String>,
    pub enabled: bool,
    pub size: u64,
    pub modified: u64,
    pub is_dir: bool,
}

/// One file name, nothing that climbs out of the folder.
fn check_file(file: &str) -> Result<()> {
    if file.is_empty() || file.contains('/') || file.contains('\0') || file == "." || file == ".." {
        return Err(Error::msg("Invalid file name"));
    }
    Ok(())
}

pub fn folder(game_dir: &Path, kind: Kind) -> PathBuf {
    game_dir.join(kind.folder())
}

pub fn list(game_dir: &Path, kind: Kind) -> Vec<ContentItem> {
    let dir = folder(game_dir, kind);
    let Ok(rd) = std::fs::read_dir(&dir) else { return Vec::new() };
    let mut items: Vec<ContentItem> = rd
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let file = e.file_name().to_string_lossy().into_owned();
            if file.starts_with('.') {
                return None;
            }
            let meta = e.metadata().ok()?;
            let path = e.path();
            let enabled = !file.ends_with(".disabled");
            let base = file.trim_end_matches(".disabled").to_string();
            let modified = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
            let mut item = ContentItem {
                name: base.clone(),
                file,
                version: None,
                description: None,
                icon: None,
                enabled,
                size: meta.len(),
                modified,
                is_dir: meta.is_dir(),
            };
            match kind {
                Kind::Mods if base.ends_with(".jar") => read_mod(&path, &mut item),
                Kind::Mods => return None,
                Kind::ResourcePacks => read_pack(&path, &mut item),
                Kind::ShaderPacks => item.name = base.trim_end_matches(".zip").to_string(),
                Kind::Worlds => {
                    if !path.join("level.dat").is_file() {
                        return None;
                    }
                    item.icon = image_data_url(&std::fs::read(path.join("icon.png")).unwrap_or_default());
                }
                Kind::Screenshots => {
                    let lower = base.to_lowercase();
                    if !(lower.ends_with(".png") || lower.ends_with(".jpg") || lower.ends_with(".jpeg")) {
                        return None;
                    }
                }
            }
            Some(item)
        })
        .collect();
    match kind {
        Kind::Worlds | Kind::Screenshots => items.sort_by(|a, b| b.modified.cmp(&a.modified)),
        _ => items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase())),
    }
    items
}

fn image_data_url(bytes: &[u8]) -> Option<String> {
    let kind = crate::brand::image_type(bytes)?;
    (bytes.len() <= 256 * 1024).then(|| format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

fn zip_text(zip: &mut zip::ZipArchive<std::io::BufReader<std::fs::File>>, name: &str) -> Option<String> {
    let mut entry = zip.by_name(name).ok()?;
    if entry.size() > 1024 * 1024 {
        return None;
    }
    let mut s = String::new();
    entry.read_to_string(&mut s).ok()?;
    Some(s)
}

fn zip_bytes(zip: &mut zip::ZipArchive<std::io::BufReader<std::fs::File>>, name: &str) -> Option<Vec<u8>> {
    let mut entry = zip.by_name(name.trim_start_matches('/')).ok()?;
    if entry.size() > 256 * 1024 {
        return None;
    }
    let mut v = Vec::new();
    entry.read_to_end(&mut v).ok()?;
    Some(v)
}

/// Name, version, description and icon from fabric.mod.json, quilt.mod.json or mods.toml.
fn read_mod(path: &Path, item: &mut ContentItem) {
    let Ok(file) = std::fs::File::open(path) else { return };
    let Ok(mut zip) = zip::ZipArchive::new(std::io::BufReader::new(file)) else { return };
    let mut icon_path: Option<String> = None;
    if let Some(v) = zip_text(&mut zip, "fabric.mod.json").and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
        item.name = v["name"].as_str().unwrap_or(&item.name).to_string();
        item.version = v["version"].as_str().map(String::from);
        item.description = v["description"].as_str().map(String::from);
        icon_path = match &v["icon"] {
            Value::String(s) => Some(s.clone()),
            Value::Object(m) => m.values().last().and_then(Value::as_str).map(String::from),
            _ => None,
        };
    } else if let Some(v) = zip_text(&mut zip, "quilt.mod.json").and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
        let q = &v["quilt_loader"];
        item.name = q["metadata"]["name"].as_str().unwrap_or(&item.name).to_string();
        item.version = q["version"].as_str().map(String::from);
        item.description = q["metadata"]["description"].as_str().map(String::from);
        icon_path = q["metadata"]["icon"].as_str().map(String::from);
    } else if let Some(t) = zip_text(&mut zip, "META-INF/mods.toml").or_else(|| zip_text(&mut zip, "META-INF/neoforge.mods.toml")) {
        let field = |key: &str| {
            t.lines().find_map(|l| {
                let (k, v) = l.split_once('=')?;
                (k.trim() == key).then(|| v.trim().trim_matches('"').to_string())
            })
        };
        if let Some(n) = field("displayName") {
            item.name = n;
        }
        item.version = field("version").filter(|v| !v.contains("${"));
        icon_path = field("logoFile");
    }
    if let Some(p) = icon_path {
        item.icon = zip_bytes(&mut zip, &p).and_then(|b| image_data_url(&b));
    }
}

/// Description and pack.png from a zipped or folder resource pack.
fn read_pack(path: &Path, item: &mut ContentItem) {
    let (mcmeta, png) = if path.is_dir() {
        (std::fs::read_to_string(path.join("pack.mcmeta")).ok(), std::fs::read(path.join("pack.png")).ok())
    } else {
        item.name = item.name.trim_end_matches(".zip").to_string();
        let Ok(file) = std::fs::File::open(path) else { return };
        let Ok(mut zip) = zip::ZipArchive::new(std::io::BufReader::new(file)) else { return };
        (zip_text(&mut zip, "pack.mcmeta"), zip_bytes(&mut zip, "pack.png"))
    };
    if let Some(v) = mcmeta.and_then(|t| serde_json::from_str::<Value>(t.trim_start_matches('\u{feff}')).ok()) {
        item.description = Some(text_component(&v["pack"]["description"])).filter(|s| !s.is_empty());
    }
    item.icon = png.and_then(|b| image_data_url(&b));
}

/// Minecraft's JSON text (a string, {"text": …, "extra": […]} or a list), as plain text
/// with § formatting codes removed.
fn text_component(v: &Value) -> String {
    let raw = match v {
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(text_component).collect(),
        Value::Object(m) => {
            let mut s = m.get("text").and_then(Value::as_str).unwrap_or_default().to_string();
            if let Some(extra) = m.get("extra") {
                s.push_str(&text_component(extra));
            }
            s
        }
        _ => String::new(),
    };
    let mut out = String::new();
    let mut chars = raw.chars();
    while let Some(c) = chars.next() {
        if c == '§' {
            chars.next();
        } else {
            out.push(c);
        }
    }
    out
}

// ───────────────────────────── changes ─────────────────────────────

pub fn set_enabled(game_dir: &Path, kind: Kind, file: &str, enabled: bool) -> Result<String> {
    check_file(file)?;
    if !matches!(kind, Kind::Mods | Kind::ResourcePacks | Kind::ShaderPacks) {
        return Err(Error::msg("These can’t be turned off"));
    }
    let dir = folder(game_dir, kind);
    let from = dir.join(file);
    let base = file.trim_end_matches(".disabled");
    let to_name = if enabled { base.to_string() } else { format!("{base}.disabled") };
    if to_name != file {
        std::fs::rename(&from, dir.join(&to_name))?;
    }
    Ok(to_name)
}

/// Finder's Trash, so it can be put back.
pub async fn trash(path: &Path) -> Result<()> {
    let script = "on run argv\ntell application \"Finder\" to delete (POSIX file (item 1 of argv) as alias)\nend run";
    let out = tokio::process::Command::new("/usr/bin/osascript").arg("-e").arg(script).arg(path).output().await?;
    if !out.status.success() {
        return Err(Error::msg(format!("Couldn’t move it to the Trash: {}", String::from_utf8_lossy(&out.stderr).trim())));
    }
    Ok(())
}

pub async fn remove(game_dir: &Path, kind: Kind, file: &str) -> Result<()> {
    check_file(file)?;
    let path = folder(game_dir, kind).join(file);
    if !path.exists() {
        return Err(Error::msg("It’s already gone"));
    }
    trash(&path).await
}

/// Copies files chosen in a dialog (or dropped) into the folder.
pub fn add_files(game_dir: &Path, kind: Kind, sources: &[String]) -> Result<usize> {
    let dir = folder(game_dir, kind);
    std::fs::create_dir_all(&dir)?;
    let mut n = 0;
    for src in sources {
        let src = Path::new(src);
        let Some(name) = src.file_name() else { continue };
        let target = dir.join(name);
        if src.is_dir() {
            copy_dir(src, &target)?;
        } else {
            std::fs::copy(src, &target)?;
        }
        n += 1;
    }
    Ok(n)
}

fn copy_dir(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)? {
        let e = e?;
        let target = to.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_dir(&e.path(), &target)?;
        } else {
            std::fs::copy(e.path(), target)?;
        }
    }
    Ok(())
}

/// Path of a screenshot (or other image) to serve to the interface, checked to stay
/// inside the folder.
pub fn image_path(game_dir: &Path, kind: Kind, file: &str) -> Result<PathBuf> {
    check_file(file)?;
    let p = folder(game_dir, kind).join(file);
    let lower = file.to_lowercase();
    if !(lower.ends_with(".png") || lower.ends_with(".jpg") || lower.ends_with(".jpeg")) || !p.is_file() {
        return Err(Error::msg("Not an image"));
    }
    Ok(p)
}

// ───────────────────────────── from Modrinth ─────────────────────────────

/// Loader names Modrinth uses for this kind, given the instance's loader.
fn modrinth_loaders(kind: Kind, loader: &str) -> Vec<&'static str> {
    match kind {
        Kind::Mods => match loader {
            "fabric" => vec!["fabric"],
            // Quilt runs most Fabric mods.
            "quilt" => vec!["quilt", "fabric"],
            "forge" => vec!["forge"],
            "neoforge" => vec!["neoforge"],
            _ => vec![],
        },
        Kind::ShaderPacks => vec!["iris", "optifine"],
        Kind::ResourcePacks => vec!["minecraft"],
        _ => vec![],
    }
}

/// Installs a project's newest version that fits, and for mods its required
/// dependencies. Returns the names of what was installed.
pub async fn install_from_modrinth(
    http: &reqwest::Client,
    downloader: &Downloader,
    game_dir: &Path,
    kind: Kind,
    project_id: &str,
    minecraft: &str,
    loader: &str,
) -> Result<Vec<String>> {
    if kind == Kind::Mods && loader == "vanilla" {
        return Err(Error::msg("Mods need a mod loader. Make an instance with Fabric, Quilt, Forge or NeoForge first."));
    }
    let loaders = modrinth_loaders(kind, loader);
    let mut queue = vec![(project_id.to_string(), 0)];
    let mut seen = std::collections::HashSet::new();
    let mut installed = Vec::new();
    let dir = folder(game_dir, kind);
    std::fs::create_dir_all(&dir)?;

    // What's already here, by Modrinth project, so a dependency the folder already has
    // (say Fabric API inside a modpack, under another file name) isn't added twice.
    let hashes: Vec<String> = {
        let d = dir.clone();
        tokio::task::spawn_blocking(move || {
            std::fs::read_dir(&d)
                .map(|rd| {
                    rd.filter_map(|e| e.ok())
                        .filter(|e| e.path().is_file())
                        .filter_map(|e| crate::downloader::sha1_file(&e.path()).ok())
                        .collect()
                })
                .unwrap_or_default()
        })
        .await
        .unwrap_or_default()
    };
    let present = modrinth::projects_by_sha1(http, &hashes).await.unwrap_or_default();

    while let Some((id, depth)) = queue.pop() {
        if !seen.insert(id.clone()) || depth > 4 {
            continue;
        }
        let project = modrinth::project(http, &id).await?;
        if present.contains(&project.id) {
            if depth == 0 {
                return Err(Error::msg(format!("{} is already here", project.title)));
            }
            continue;
        }
        let versions = modrinth::versions(http, &project.id, &loaders, Some(minecraft)).await?;
        let Some(version) = versions.first() else {
            if depth == 0 {
                return Err(Error::msg(format!("No version of this works with Minecraft {minecraft}{}", if kind == Kind::Mods { format!(" and {loader}") } else { String::new() })));
            }
            continue;
        };
        let file = version.primary_file().ok_or_else(|| Error::msg("That version has no file"))?;
        let name = Path::new(&file.filename).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        check_file(&name)?;
        if !modrinth::allowed_download(&file.url) {
            return Err(Error::msg("That file is hosted somewhere Multisurf doesn’t download from"));
        }
        downloader
            .fetch_one(&DownloadTask {
                url: file.url.clone(),
                path: dir.join(&name),
                sha1: file.hashes.get("sha1").cloned(),
                size: (file.size > 0).then_some(file.size),
            })
            .await?;
        installed.push(name);
        if kind == Kind::Mods {
            for dep in &version.dependencies {
                if dep.dependency_type == "required" {
                    if let Some(p) = &dep.project_id {
                        queue.push((p.clone(), depth + 1));
                    }
                }
            }
        }
    }
    Ok(installed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn text_components_flatten() {
        assert_eq!(text_component(&json!("§aFresh §lPack")), "Fresh Pack");
        assert_eq!(text_component(&json!({"text": "A", "extra": [{"text": "B"}, "C"]})), "ABC");
        assert_eq!(text_component(&json!([{"text": "x"}, "y"])), "xy");
    }

    #[test]
    fn enable_and_disable_rename() {
        let dir = std::env::temp_dir().join(format!("multisurf-content-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("mods")).unwrap();
        std::fs::write(dir.join("mods/sodium.jar"), b"x").unwrap();
        assert_eq!(set_enabled(&dir, Kind::Mods, "sodium.jar", false).unwrap(), "sodium.jar.disabled");
        assert!(dir.join("mods/sodium.jar.disabled").is_file());
        assert_eq!(set_enabled(&dir, Kind::Mods, "sodium.jar.disabled", true).unwrap(), "sodium.jar");
        assert!(set_enabled(&dir, Kind::Mods, "../x", true).is_err());
        let listed = list(&dir, Kind::Mods);
        assert_eq!(listed.len(), 1);
        assert!(listed[0].enabled);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
