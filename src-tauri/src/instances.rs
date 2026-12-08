//! Instances: a Minecraft version, optionally with a mod loader (Fabric, Quilt, Forge
//! or NeoForge), and its
//! own game folder (mods, resource packs, worlds, settings). They're made by hand or
//! from a Modrinth modpack (.mrpack).
//!
//! ```text
//! launcher/instances/<id>/instance.json
//! launcher/instances/<id>/minecraft/      the game folder
//! ```

use std::collections::HashMap;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config::{save_json, Paths};
use crate::downloader::{DownloadTask, Downloader, Progress};
use crate::error::{Error, Result};
use crate::modrinth;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackRef {
    pub project_id: String,
    pub version_id: String,
    pub version_number: String,
    pub title: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Instance {
    pub id: String,
    pub name: String,
    /// Minecraft version, e.g. "1.21.4".
    pub minecraft: String,
    /// "vanilla", "fabric", "quilt", "forge" or "neoforge".
    pub loader: String,
    pub loader_version: Option<String>,
    /// The version id the launcher starts: the Minecraft version, or the loader's profile.
    pub version_id: String,
    pub icon_url: Option<String>,
    pub modpack: Option<ModpackRef>,
    pub created_at: u64,
    pub last_played: Option<u64>,
    /// Filled in when listed.
    #[serde(default)]
    pub game_dir: String,
}

pub const LOADERS: &[&str] = &["vanilla", "fabric", "quilt", "forge", "neoforge"];

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

pub fn root(paths: &Paths) -> PathBuf {
    paths.root.join("instances")
}

fn check_id(id: &str) -> Result<()> {
    if id.is_empty() || id.len() > 80 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(Error::msg("Unknown instance"));
    }
    Ok(())
}

pub fn dir(paths: &Paths, id: &str) -> Result<PathBuf> {
    check_id(id)?;
    Ok(root(paths).join(id))
}

pub fn game_dir(paths: &Paths, id: &str) -> Result<PathBuf> {
    Ok(dir(paths, id)?.join("minecraft"))
}

pub fn list(paths: &Paths) -> Vec<Instance> {
    let mut out: Vec<Instance> = std::fs::read_dir(root(paths))
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter_map(|e| {
                    let file = e.path().join("instance.json");
                    let mut i: Instance = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
                    i.game_dir = e.path().join("minecraft").to_string_lossy().into_owned();
                    Some(i)
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| b.last_played.unwrap_or(b.created_at).cmp(&a.last_played.unwrap_or(a.created_at)));
    out
}

pub fn get(paths: &Paths, id: &str) -> Result<Instance> {
    let d = dir(paths, id)?;
    let mut i: Instance = serde_json::from_slice(&std::fs::read(d.join("instance.json")).map_err(|_| Error::msg("Unknown instance"))?)?;
    i.game_dir = d.join("minecraft").to_string_lossy().into_owned();
    Ok(i)
}

fn save(paths: &Paths, i: &Instance) -> Result<()> {
    let d = dir(paths, &i.id)?;
    std::fs::create_dir_all(d.join("minecraft"))?;
    save_json(&d.join("instance.json"), i)
}

pub fn touch_played(paths: &Paths, id: &str) {
    if let Ok(mut i) = get(paths, id) {
        i.last_played = Some(now());
        let _ = save(paths, &i);
    }
}

pub fn rename(paths: &Paths, id: &str, name: &str) -> Result<Instance> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(Error::msg("Give it a name of up to 60 characters"));
    }
    let mut i = get(paths, id)?;
    i.name = name.to_string();
    save(paths, &i)?;
    Ok(i)
}

/// Moves the instance to the Trash, so it can be put back from Finder.
pub async fn delete(paths: &Paths, id: &str) -> Result<()> {
    let d = dir(paths, id)?;
    if !d.is_dir() {
        return Err(Error::msg("Unknown instance"));
    }
    crate::content::trash(&d).await
}

/// "Fabulously Optimized" → "fabulously-optimized-3f9a"
fn new_id(name: &str) -> String {
    let slug: String = name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let slug: String = slug.chars().take(40).collect();
    let n = now() ^ (std::process::id() as u64);
    format!("{}-{:04x}", if slug.is_empty() { "instance".into() } else { slug }, n & 0xffff)
}

// ───────────────────────────── loaders ─────────────────────────────

/// Installs a loader's launcher profile (a version JSON that inherits from the
/// Minecraft version) and returns its version id and the loader version used. Fabric
/// and Quilt publish the profile; Forge and NeoForge are installed by forge.rs.
pub async fn install_loader_with(
    paths: &Paths,
    http: &reqwest::Client,
    minecraft: &str,
    loader: &str,
    version: Option<&str>,
    report: &(dyn Fn(String) + Send + Sync),
) -> Result<(String, Option<String>)> {
    let base = match loader {
        "vanilla" => return Ok((minecraft.to_string(), None)),
        "fabric" => "https://meta.fabricmc.net/v2/versions/loader",
        "quilt" => "https://meta.quiltmc.org/v3/versions/loader",
        "forge" | "neoforge" => {
            let (id, build) = crate::forge::install(paths, http, loader, minecraft, version, report).await?;
            return Ok((id, Some(build)));
        }
        other => return Err(Error::msg(format!("{other} isn’t supported."))),
    };
    let check = |s: &str| s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+' | '_'));
    if !check(minecraft) || version.is_some_and(|v| !check(v)) {
        return Err(Error::msg("Unknown version"));
    }
    let loader_version = match version {
        Some(v) => v.to_string(),
        None => {
            let list: Vec<Value> = crate::mirrors::send(&format!("{base}/{minecraft}"), |u| http.get(u)).await?.json().await?;
            // Stable first when the meta says so (Fabric does); otherwise the newest.
            let pick = list
                .iter()
                .find(|e| e["loader"]["stable"].as_bool() == Some(true))
                .or_else(|| list.first())
                .ok_or_else(|| Error::msg(format!("{loader} doesn’t support Minecraft {minecraft} yet")))?;
            pick["loader"]["version"].as_str().unwrap_or_default().to_string()
        }
    };
    let profile: Value = crate::mirrors::send(&format!("{base}/{minecraft}/{loader_version}/profile/json"), |u| http.get(u))
        .await?
        .json()
        .await?;
    let id = profile["id"].as_str().ok_or_else(|| Error::msg("The loader profile has no id"))?.to_string();
    if !check(&id) {
        return Err(Error::msg("The loader profile has an odd id"));
    }
    let file = paths.version_json(&id);
    std::fs::create_dir_all(file.parent().unwrap())?;
    std::fs::write(&file, serde_json::to_vec_pretty(&profile)?)?;
    Ok((id, Some(loader_version)))
}

/// A new, empty instance. `loader_version` picks a loader build; otherwise the
/// recommended or newest stable one.
pub async fn create(
    paths: &Paths,
    http: &reqwest::Client,
    name: &str,
    minecraft: &str,
    loader: &str,
    loader_version: Option<&str>,
    report: &(dyn Fn(String) + Send + Sync),
) -> Result<Instance> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(Error::msg("Give it a name of up to 60 characters"));
    }
    if !LOADERS.contains(&loader) {
        return Err(Error::msg("Choose Vanilla, Fabric, Quilt, Forge or NeoForge"));
    }
    let (version_id, loader_version) = install_loader_with(paths, http, minecraft, loader, loader_version, report).await?;
    let i = Instance {
        id: new_id(name),
        name: name.to_string(),
        minecraft: minecraft.to_string(),
        loader: loader.to_string(),
        loader_version,
        version_id,
        icon_url: None,
        modpack: None,
        created_at: now(),
        last_played: None,
        game_dir: String::new(),
    };
    save(paths, &i)?;
    get(paths, &i.id)
}

// ───────────────────────────── modpacks ─────────────────────────────

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PackIndex {
    format_version: u32,
    game: String,
    name: String,
    files: Vec<PackFile>,
    dependencies: HashMap<String, String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PackFile {
    path: String,
    hashes: HashMap<String, String>,
    env: Option<PackEnv>,
    downloads: Vec<String>,
    file_size: u64,
}

#[derive(Deserialize)]
struct PackEnv {
    client: Option<String>,
}

/// `mods/sodium.jar` stays inside the game folder; `../x`, `/x` and `C:x` don't.
pub fn safe_relative(path: &str) -> Option<PathBuf> {
    let p = Path::new(path);
    if path.is_empty() || p.is_absolute() {
        return None;
    }
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            _ => return None,
        }
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

/// Install a Modrinth modpack as a new instance. `version_id` picks a specific version;
/// otherwise the newest one that uses Fabric or Quilt.
pub async fn install_modpack<F: Fn(String, Option<Progress>) + Send + Sync + Clone + 'static>(
    paths: &Paths,
    http: &reqwest::Client,
    downloader: &Downloader,
    project_id: &str,
    version_id: Option<&str>,
    report: F,
) -> Result<Instance> {
    report("Finding the modpack".into(), None);
    let project = modrinth::project(http, project_id).await?;
    if project.project_type != "modpack" {
        return Err(Error::msg("That project isn’t a modpack"));
    }
    let version = match version_id {
        Some(v) => modrinth::version(http, v).await?,
        None => {
            let all = modrinth::versions(http, &project.id, &[], None).await?;
            let usable = all.iter().find(|v| v.loaders.iter().any(|l| LOADERS.contains(&l.as_str())));
            match usable {
                Some(v) => v.clone(),
                None => return Err(Error::msg("This modpack has no versions Multisurf can install")),
            }
        }
    };
    let file = version.primary_file().ok_or_else(|| Error::msg("This modpack version has no file"))?;
    if !modrinth::allowed_download(&file.url) {
        return Err(Error::msg("This modpack is hosted somewhere Multisurf doesn’t download from"));
    }

    // 1. The .mrpack itself.
    report(format!("Downloading {}", project.title), None);
    let staging = root(paths).join(".downloads");
    std::fs::create_dir_all(&staging)?;
    let pack_path = staging.join(format!("{}.mrpack", version.id));
    downloader
        .fetch_one(&DownloadTask {
            url: file.url.clone(),
            path: pack_path.clone(),
            sha1: file.hashes.get("sha1").cloned(),
            size: (file.size > 0).then_some(file.size),
        })
        .await?;

    let result = install_from_pack(paths, http, downloader, &pack_path, &project, &version, report).await;
    let _ = std::fs::remove_file(&pack_path);
    result
}

async fn install_from_pack<F: Fn(String, Option<Progress>) + Send + Sync + Clone + 'static>(
    paths: &Paths,
    http: &reqwest::Client,
    downloader: &Downloader,
    pack_path: &Path,
    project: &modrinth::Project,
    version: &modrinth::Version,
    report: F,
) -> Result<Instance> {
    let index: PackIndex = {
        let file = std::fs::File::open(pack_path)?;
        let mut zip = zip::ZipArchive::new(std::io::BufReader::new(file))?;
        let mut entry = zip.by_name("modrinth.index.json").map_err(|_| Error::msg("This isn’t a Modrinth modpack"))?;
        let mut text = String::new();
        entry.read_to_string(&mut text)?;
        serde_json::from_str(&text)?
    };
    if index.game != "minecraft" || index.format_version != 1 {
        return Err(Error::msg("This modpack uses a format Multisurf doesn’t know"));
    }
    let minecraft = index.dependencies.get("minecraft").ok_or_else(|| Error::msg("The modpack doesn’t say which Minecraft it needs"))?.clone();
    let (loader, loader_version) = if let Some(v) = index.dependencies.get("fabric-loader") {
        ("fabric", Some(v.as_str()))
    } else if let Some(v) = index.dependencies.get("quilt-loader") {
        ("quilt", Some(v.as_str()))
    } else if let Some(v) = index.dependencies.get("neoforge") {
        ("neoforge", Some(v.as_str()))
    } else if let Some(v) = index.dependencies.get("forge") {
        ("forge", Some(v.as_str()))
    } else {
        ("vanilla", None)
    };

    // 2. The instance and its loader.
    report(format!("Installing {loader} for Minecraft {minecraft}"), None);
    let step = report.clone();
    let (version_id, loader_version) = install_loader_with(paths, http, &minecraft, loader, loader_version, &move |line| step(line, None)).await?;
    let instance = Instance {
        id: new_id(&index.name),
        name: index.name.clone(),
        minecraft: minecraft.clone(),
        loader: loader.to_string(),
        loader_version,
        version_id,
        icon_url: project.icon_url.clone(),
        modpack: Some(ModpackRef {
            project_id: project.id.clone(),
            version_id: version.id.clone(),
            version_number: version.version_number.clone(),
            title: project.title.clone(),
        }),
        created_at: now(),
        last_played: None,
        game_dir: String::new(),
    };
    save(paths, &instance)?;
    let game = game_dir(paths, &instance.id)?;

    let outcome: Result<()> = async {
        // 3. Every file the pack lists for the client, checked by SHA-1.
        let mut tasks = Vec::new();
        for f in &index.files {
            if f.env.as_ref().and_then(|e| e.client.as_deref()) == Some("unsupported") {
                continue;
            }
            let rel = safe_relative(&f.path).ok_or_else(|| Error::msg(format!("The modpack lists an unsafe path: {}", f.path)))?;
            let url = f
                .downloads
                .iter()
                .find(|u| modrinth::allowed_download(u))
                .ok_or_else(|| Error::msg(format!("{} is hosted somewhere Multisurf doesn’t download from", f.path)))?;
            tasks.push(DownloadTask {
                url: url.clone(),
                path: game.join(rel),
                sha1: f.hashes.get("sha1").cloned(),
                size: Some(f.file_size),
            });
        }
        let r = report.clone();
        let count = tasks.len();
        report(format!("Downloading {count} mods and files"), None);
        downloader
            .run("modpack", tasks, move |p| r(format!("Downloading {count} mods and files"), Some(p)))
            .await?;

        // 4. overrides/ then client-overrides/, copied over the game folder.
        report("Copying the modpack’s settings".into(), None);
        let pack = pack_path.to_path_buf();
        let target = game.clone();
        tokio::task::spawn_blocking(move || extract_overrides(&pack, &target))
            .await
            .map_err(|e| Error::msg(e.to_string()))??;
        Ok(())
    }
    .await;

    if let Err(e) = outcome {
        // Don't leave half an instance behind.
        let _ = std::fs::remove_dir_all(dir(paths, &instance.id)?);
        return Err(e);
    }
    get(paths, &instance.id)
}

fn extract_overrides(pack: &Path, game: &Path) -> Result<()> {
    let file = std::fs::File::open(pack)?;
    let mut zip = zip::ZipArchive::new(std::io::BufReader::new(file))?;
    for prefix in ["overrides/", "client-overrides/"] {
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i)?;
            let name = entry.name()?.into_owned();
            let Some(rest) = name.strip_prefix(prefix) else { continue };
            if entry.is_dir() || rest.is_empty() {
                continue;
            }
            let Some(rel) = safe_relative(rest) else { continue };
            let out = game.join(rel);
            if let Some(parent) = out.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut f = std::fs::File::create(&out)?;
            std::io::copy(&mut entry, &mut f)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modpack_paths_stay_inside() {
        assert_eq!(safe_relative("mods/sodium.jar"), Some(PathBuf::from("mods/sodium.jar")));
        assert_eq!(safe_relative("./config/a.toml"), Some(PathBuf::from("config/a.toml")));
        assert_eq!(safe_relative("../evil"), None);
        assert_eq!(safe_relative("mods/../../evil"), None);
        assert_eq!(safe_relative("/etc/passwd"), None);
        assert_eq!(safe_relative(""), None);
    }

    #[test]
    fn ids_are_slugs() {
        let id = new_id("Fabulously Optimized!");
        assert!(id.starts_with("fabulously-optimized-"), "{id}");
        assert!(check_id(&id).is_ok());
        assert!(check_id("../x").is_err());
    }
}
