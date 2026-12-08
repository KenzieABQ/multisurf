//! Commands for the Play side's Library and Discover pages: instances, Modrinth, and
//! what's inside each game folder.

use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::commands::AppState;
use crate::content::{self, ContentItem, Kind};
use crate::downloader::{Downloader, Progress};
use crate::error::{Error, Result};
use crate::instances::{self, Instance};
use crate::modrinth::{self, SearchResult};

pub const EVENT_LIBRARY_PROGRESS: &str = "library-progress";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryProgress {
    /// What's being worked on, e.g. a Modrinth project id.
    pub key: String,
    pub label: String,
    pub progress: Option<Progress>,
    pub done: bool,
}

/// A game folder the Library can look into: "default" (the plain game folder) or an
/// instance id. Also says which Minecraft and loader it's for.
struct Target {
    game_dir: PathBuf,
    minecraft: Option<String>,
    loader: String,
}

fn target(state: &AppState, id: &str) -> Result<Target> {
    if id == "default" {
        let settings = state.settings.lock().unwrap_or_else(|p| p.into_inner()).clone();
        return Ok(Target { game_dir: settings.game_dir(&state.paths), minecraft: settings.selected_version.clone(), loader: "vanilla".into() });
    }
    let i = instances::get(&state.paths, id)?;
    Ok(Target { game_dir: PathBuf::from(&i.game_dir), minecraft: Some(i.minecraft), loader: i.loader })
}

fn downloader(state: &AppState) -> Downloader {
    let concurrency = state.settings.lock().map(|s| s.concurrency).unwrap_or(32);
    Downloader::new(state.http.clone(), concurrency)
}

// ───────────────────────────── instances ─────────────────────────────

#[tauri::command]
pub fn list_instances(state: State<'_, AppState>) -> Vec<Instance> {
    instances::list(&state.paths)
}

#[tauri::command]
pub async fn create_instance(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    minecraft: String,
    loader: String,
    loader_version: Option<String>,
) -> Result<Instance> {
    // Progress goes out under the key "new-instance", for the wizard.
    let emit_app = app.clone();
    let report = move |label: String| {
        let _ = emit_app.emit(EVENT_LIBRARY_PROGRESS, LibraryProgress { key: "new-instance".into(), label, progress: None, done: false });
    };
    let result = instances::create(&state.paths, &state.http, &name, &minecraft, &loader, loader_version.as_deref(), &report).await;
    let _ = app.emit(EVENT_LIBRARY_PROGRESS, LibraryProgress { key: "new-instance".into(), label: String::new(), progress: None, done: true });
    result
}

/// Minecraft versions a loader supports, newest first, with snapshots marked.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoaderGame {
    pub version: String,
    pub stable: bool,
}

#[tauri::command]
pub async fn loader_games(state: State<'_, AppState>, loader: String) -> Result<Vec<LoaderGame>> {
    match loader.as_str() {
        "fabric" | "quilt" => {
            let base = if loader == "fabric" { "https://meta.fabricmc.net/v2" } else { "https://meta.quiltmc.org/v3" };
            let list: Vec<serde_json::Value> = crate::mirrors::send(&format!("{base}/versions/game"), |u| state.http.get(u)).await?.json().await?;
            Ok(list
                .iter()
                .filter_map(|g| Some(LoaderGame { version: g["version"].as_str()?.to_string(), stable: g["stable"].as_bool().unwrap_or(true) }))
                .collect())
        }
        "forge" | "neoforge" => Ok(crate::forge::minecraft_versions(&state.http, &loader).await?.into_iter().map(|version| LoaderGame { version, stable: true }).collect()),
        _ => Err(Error::msg("Unknown loader")),
    }
}

/// A loader's builds for one Minecraft version, newest first.
#[tauri::command]
pub async fn loader_builds(state: State<'_, AppState>, loader: String, minecraft: String) -> Result<Vec<crate::forge::LoaderBuild>> {
    match loader.as_str() {
        "fabric" | "quilt" => {
            let base = if loader == "fabric" { "https://meta.fabricmc.net/v2/versions/loader" } else { "https://meta.quiltmc.org/v3/versions/loader" };
            if !minecraft.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+' | '_')) {
                return Err(Error::msg("Unknown version"));
            }
            let list: Vec<serde_json::Value> = crate::mirrors::send(&format!("{base}/{minecraft}"), |u| state.http.get(u)).await?.json().await?;
            let mut out: Vec<crate::forge::LoaderBuild> = list
                .iter()
                .filter_map(|e| {
                    let v = e["loader"]["version"].as_str()?.to_string();
                    let beta = e["loader"]["stable"].as_bool() == Some(false) || v.contains("beta") || v.contains("pre") || v.contains("rc");
                    Some(crate::forge::LoaderBuild { version: v, recommended: false, beta })
                })
                .collect();
            // Quilt's list isn't in order.
            out.sort_by(|a, b| crate::forge::compare_versions(&b.version, &a.version));
            if let Some(first) = out.iter_mut().find(|b| !b.beta) {
                first.recommended = true;
            }
            Ok(out)
        }
        "forge" | "neoforge" => crate::forge::builds(&state.http, &loader, &minecraft).await,
        _ => Err(Error::msg("Unknown loader")),
    }
}

#[tauri::command]
pub fn rename_instance(state: State<'_, AppState>, id: String, name: String) -> Result<Instance> {
    instances::rename(&state.paths, &id, &name)
}

#[tauri::command]
pub async fn delete_instance(state: State<'_, AppState>, id: String) -> Result<()> {
    instances::delete(&state.paths, &id).await?;
    let mut s = state.settings.lock().unwrap_or_else(|p| p.into_inner());
    if s.selected_instance.as_deref() == Some(id.as_str()) {
        s.selected_instance = None;
        let _ = crate::config::save_json(&state.paths.settings_file, &*s);
    }
    Ok(())
}

#[tauri::command]
pub async fn install_modpack(app: AppHandle, state: State<'_, AppState>, project_id: String, version_id: Option<String>) -> Result<Instance> {
    let key = project_id.clone();
    let emit_app = app.clone();
    let report = move |label: String, progress: Option<Progress>| {
        let _ = emit_app.emit(EVENT_LIBRARY_PROGRESS, LibraryProgress { key: key.clone(), label, progress, done: false });
    };
    let result = instances::install_modpack(&state.paths, &state.http, &downloader(&state), &project_id, version_id.as_deref(), report).await;
    let _ = app.emit(
        EVENT_LIBRARY_PROGRESS,
        LibraryProgress { key: project_id, label: if result.is_ok() { "Installed".into() } else { "Failed".into() }, progress: None, done: true },
    );
    result
}

// ───────────────────────────── Modrinth ─────────────────────────────

#[tauri::command]
pub async fn modrinth_project(state: State<'_, AppState>, id: String, provider: Option<String>) -> Result<crate::modrinth::ProjectDetails> {
    match provider.as_deref() {
        Some("curseforge") => crate::curseforge::details(&state.http, &id).await,
        _ => crate::modrinth::project_details(&state.http, &id).await,
    }
}

#[tauri::command]
pub async fn modrinth_search(
    state: State<'_, AppState>,
    query: String,
    project_type: String,
    game_version: Option<String>,
    loader: Option<String>,
    offset: u64,
    provider: Option<String>,
) -> Result<SearchResult> {
    if !matches!(project_type.as_str(), "modpack" | "mod" | "resourcepack" | "shader") {
        return Err(Error::msg("Unknown project type"));
    }
    if provider.as_deref() == Some("curseforge") {
        return crate::curseforge::search(&state.http, &query, &project_type, game_version.as_deref(), loader.as_deref(), offset).await;
    }
    let loaders: Vec<&str> = match (project_type.as_str(), loader.as_deref()) {
        // Modpacks Multisurf can install.
        ("modpack", _) => vec!["fabric", "quilt", "forge", "neoforge"],
        ("mod", Some("fabric")) => vec!["fabric"],
        ("mod", Some("quilt")) => vec!["quilt", "fabric"],
        ("mod", Some("forge")) => vec!["forge"],
        ("mod", Some("neoforge")) => vec!["neoforge"],
        _ => vec![],
    };
    modrinth::search(&state.http, &query, &project_type, game_version.as_deref(), &loaders, offset).await
}

// ───────────────────────────── content ─────────────────────────────

#[tauri::command]
pub async fn list_content(state: State<'_, AppState>, target: String, kind: String) -> Result<Vec<ContentItem>> {
    let t = self::target(&state, &target)?;
    let kind = Kind::parse(&kind)?;
    tauri::async_runtime::spawn_blocking(move || content::list(&t.game_dir, kind))
        .await
        .map_err(|e| Error::msg(e.to_string()))
}

#[tauri::command]
pub fn set_content_enabled(state: State<'_, AppState>, target: String, kind: String, file: String, enabled: bool) -> Result<String> {
    content::set_enabled(&self::target(&state, &target)?.game_dir, Kind::parse(&kind)?, &file, enabled)
}

#[tauri::command]
pub async fn remove_content(state: State<'_, AppState>, target: String, kind: String, file: String) -> Result<()> {
    let t = self::target(&state, &target)?;
    content::remove(&t.game_dir, Kind::parse(&kind)?, &file).await
}

#[tauri::command]
pub fn add_content(state: State<'_, AppState>, target: String, kind: String, paths: Vec<String>) -> Result<usize> {
    content::add_files(&self::target(&state, &target)?.game_dir, Kind::parse(&kind)?, &paths)
}

#[tauri::command]
pub fn open_content_folder(state: State<'_, AppState>, target: String, kind: Option<String>) -> Result<()> {
    let t = self::target(&state, &target)?;
    let dir = match kind {
        Some(k) => content::folder(&t.game_dir, Kind::parse(&k)?),
        None => t.game_dir,
    };
    std::fs::create_dir_all(&dir)?;
    std::process::Command::new("/usr/bin/open").arg(&dir).spawn()?;
    Ok(())
}

#[tauri::command]
pub async fn install_content(state: State<'_, AppState>, target: String, kind: String, project_id: String, provider: Option<String>) -> Result<Vec<String>> {
    let t = self::target(&state, &target)?;
    let minecraft = t.minecraft.ok_or_else(|| Error::msg("Choose a Minecraft version first"))?;
    if provider.as_deref() == Some("curseforge") {
        return crate::curseforge::install(&state.http, &downloader(&state), &t.game_dir, Kind::parse(&kind)?, &project_id, &minecraft, &t.loader).await;
    }
    content::install_from_modrinth(&state.http, &downloader(&state), &t.game_dir, Kind::parse(&kind)?, &project_id, &minecraft, &t.loader).await
}

/// For `multisurf://localhost/content/<target>/<kind>/<file>`: screenshots and other images.
pub fn content_image(state: &AppState, rest: &str) -> Result<PathBuf> {
    let mut parts = rest.splitn(3, '/');
    let (Some(t), Some(k), Some(file)) = (parts.next(), parts.next(), parts.next()) else {
        return Err(Error::msg("bad path"));
    };
    content::image_path(&target(state, t)?.game_dir, Kind::parse(k)?, file)
}
