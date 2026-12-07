//! Tauri command surface (everything the React UI can `invoke`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::config::{self, Paths, Settings};
use crate::downloader::Downloader;
use crate::error::{Error, Result};
use crate::java_detector::{self, Arch, JavaInstall};
use crate::launcher::{self, LaunchRequest};
use crate::manifest::{self, VersionList};
use crate::profiles::{self, ProfileStore};

pub const EVENT_GAME_STATE: &str = "game-state";

pub struct AppState {
    pub paths: Paths,
    pub http: reqwest::Client,
    pub settings: Mutex<Settings>,
    pub profiles: Mutex<ProfileStore>,
    pub javas: tokio::sync::Mutex<Option<Vec<JavaInstall>>>,
    pub game: Mutex<Option<RunningGame>>,
    pub launching: AtomicBool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningGame {
    pub pid: u32,
    pub version: String,
    pub username: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameState {
    pub running: bool,
    pub launching: bool,
    pub game: Option<RunningGame>,
    pub exit_code: Option<i32>,
}

impl AppState {
    pub fn new(paths: Paths) -> Self {
        let settings: Settings = config::load_json::<Settings>(&paths.settings_file).sanitized();
        crate::mirrors::set_source(crate::mirrors::Source::parse(&settings.download_source));
        let profiles: ProfileStore = config::load_json(&paths.profiles_file);
        Self {
            http: Downloader::http_client(),
            settings: Mutex::new(settings),
            profiles: Mutex::new(profiles),
            javas: tokio::sync::Mutex::new(None),
            game: Mutex::new(None),
            launching: AtomicBool::new(false),
            paths,
        }
    }

    fn save_profiles(&self, store: &ProfileStore) -> Result<()> {
        config::save_json(&self.paths.profiles_file, store)
    }

    /// Cached Java scan (the first call probes; later calls are instant).
    async fn javas(&self, refresh: bool) -> Vec<JavaInstall> {
        let mut cache = self.javas.lock().await;
        if refresh || cache.is_none() {
            *cache = Some(java_detector::detect().await);
        }
        cache.clone().unwrap_or_default()
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

// ───────────────────────────── settings ─────────────────────────────

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    lock(&state.settings).clone()
}

#[tauri::command]
pub fn save_settings(app: tauri::AppHandle, state: State<'_, AppState>, settings: Settings) -> Result<Settings> {
    let settings = settings.sanitized();
    config::save_json(&state.paths.settings_file, &settings)?;
    let source = crate::mirrors::Source::parse(&settings.download_source);
    if source != crate::mirrors::source() {
        crate::mirrors::set_source(source);
        // The servers' downloads follow it too; a stopped engine reads it when it starts.
        tauri::async_runtime::spawn(async move {
            use tauri::Manager;
            let host = app.state::<crate::engine::EngineHost>();
            let _ = host.call_if_running(&app, "downloads:source", vec![serde_json::json!(source.name())]).await;
        });
    }
    *lock(&state.settings) = settings.clone();
    Ok(settings)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub arch: Arch,
    pub total_memory_mb: u64,
    pub data_dir: String,
    pub default_game_dir: String,
    pub launcher_version: &'static str,
}

#[tauri::command]
pub fn system_info(state: State<'_, AppState>) -> SystemInfo {
    let total_memory_mb = std::process::Command::new("/usr/sbin/sysctl")
        .args(["-n", "hw.memsize"])
        .output()
        .ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u64>().ok())
        .map(|b| b / 1_048_576)
        .unwrap_or(8192);
    SystemInfo {
        arch: Arch::host(),
        total_memory_mb,
        data_dir: state.paths.root.to_string_lossy().into_owned(),
        default_game_dir: state.paths.default_game_dir.to_string_lossy().into_owned(),
        launcher_version: config::LAUNCHER_VERSION,
    }
}

/// Reveal one of the launcher's folders in Finder. Only known folders are allowed.
#[tauri::command]
pub fn open_folder(state: State<'_, AppState>, which: String) -> Result<()> {
    let path = match which.as_str() {
        "data" => state.paths.root.clone(),
        "game" => lock(&state.settings).game_dir(&state.paths),
        _ => return Err(Error::msg("unknown folder")),
    };
    std::fs::create_dir_all(&path)?;
    std::process::Command::new("/usr/bin/open").arg(&path).spawn()?;
    Ok(())
}

// ───────────────────────────── profiles ─────────────────────────────

#[tauri::command]
pub fn list_profiles(state: State<'_, AppState>) -> ProfileStore {
    lock(&state.profiles).clone()
}

#[tauri::command]
pub fn create_profile(state: State<'_, AppState>, username: String) -> Result<ProfileStore> {
    let mut store = lock(&state.profiles);
    store.create(&username)?;
    state.save_profiles(&store)?;
    Ok(store.clone())
}

#[tauri::command]
pub fn delete_profile(state: State<'_, AppState>, id: String) -> Result<ProfileStore> {
    let mut store = lock(&state.profiles);
    store.delete(&id)?;
    state.save_profiles(&store)?;
    Ok(store.clone())
}

#[tauri::command]
pub fn set_active_profile(state: State<'_, AppState>, id: String) -> Result<ProfileStore> {
    let mut store = lock(&state.profiles);
    store.set_active(&id)?;
    state.save_profiles(&store)?;
    Ok(store.clone())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UuidPreview {
    pub uuid: String,
    pub error: Option<String>,
}

#[tauri::command]
pub fn preview_offline_uuid(username: String) -> UuidPreview {
    let name = username.trim();
    UuidPreview {
        uuid: profiles::offline_uuid(name),
        error: profiles::validate_username(name).err().map(|e| e.to_string()),
    }
}

// ───────────────────────────── versions & java ─────────────────────────────

#[tauri::command]
pub async fn list_versions(state: State<'_, AppState>, refresh: bool) -> Result<VersionList> {
    match manifest::load_manifest(&state.http, &state.paths, refresh).await {
        Ok((m, offline)) => Ok(manifest::build_version_list(Some(&m), &state.paths, offline)),
        // No network and no cache: still show locally installed versions.
        Err(_) => Ok(manifest::build_version_list(None, &state.paths, true)),
    }
}

#[tauri::command]
pub async fn detect_java(state: State<'_, AppState>, refresh: bool) -> Result<Vec<JavaInstall>> {
    Ok(state.javas(refresh).await)
}

/// Probe a user-chosen `java` binary (from the Browse… button).
#[tauri::command]
pub async fn probe_java(path: String) -> Result<JavaInstall> {
    java_detector::probe(config::expand_tilde(&path))
        .await
        .ok_or_else(|| Error::msg("That file is not a working Java runtime"))
}

/// Download Temurin Java `major` (Intel build if `x64`), for the Java settings.
#[tauri::command]
pub async fn install_java(app: AppHandle, state: State<'_, AppState>, major: u32, x64: bool) -> Result<JavaInstall> {
    if !(8..=99).contains(&major) {
        return Err(Error::msg("Unknown Java version"));
    }
    let java = crate::java_install::install(&app, &state.http, major, x64).await?;
    // The next scan sees it.
    state.javas.lock().await.take();
    Ok(java)
}

// ───────────────────────────── launching ─────────────────────────────

#[tauri::command]
pub fn game_state(state: State<'_, AppState>) -> GameState {
    let game = lock(&state.game).clone();
    GameState {
        running: game.is_some(),
        launching: state.launching.load(Ordering::SeqCst),
        game,
        exit_code: None,
    }
}

#[tauri::command]
pub async fn launch_game(
    app: AppHandle,
    state: State<'_, AppState>,
    version_id: String,
    join: Option<String>,
    instance: Option<String>,
) -> Result<()> {
    if let Some(address) = &join {
        let ok = !address.is_empty()
            && address.len() <= 255
            && address.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '_'));
        if !ok {
            return Err(Error::msg("That server address isn’t valid"));
        }
    }
    if lock(&state.game).is_some() {
        return Err(Error::msg("Minecraft is already running"));
    }
    if state.launching.swap(true, Ordering::SeqCst) {
        return Err(Error::msg("A launch is already in progress"));
    }
    let emit_state = |app: &AppHandle, launching: bool, game: Option<RunningGame>, exit_code: Option<i32>| {
        let _ = app.emit(
            EVENT_GAME_STATE,
            GameState { running: game.is_some(), launching, game, exit_code },
        );
    };
    emit_state(&app, true, None, None);

    let result = async {
        let profile = lock(&state.profiles)
            .active()
            .cloned()
            .ok_or_else(|| Error::msg("Create an offline profile first (Accounts tab)"))?;
        let mut settings = {
            let mut s = lock(&state.settings);
            // Joining a server from the Servers side doesn't change what Play has selected.
            let changed = join.is_none() && (s.selected_version.as_deref() != Some(version_id.as_str()) || s.selected_instance != instance);
            if instance.is_none() && changed {
                s.selected_version = Some(version_id.clone());
            }
            if changed {
                s.selected_instance = instance.clone();
                let _ = config::save_json(&state.paths.settings_file, &*s);
            }
            s.clone()
        };
        // An instance runs its own version in its own game folder.
        let version_id = match &instance {
            Some(id) => {
                let i = crate::instances::get(&state.paths, id)?;
                settings.game_dir = Some(i.game_dir.clone());
                crate::instances::touch_played(&state.paths, id);
                i.version_id
            }
            None => version_id.clone(),
        };
        let javas = if settings.java_path.is_some() { Vec::new() } else { state.javas(false).await };

        let running = RunningGame {
            pid: 0,
            version: version_id.clone(),
            username: profile.username.clone(),
        };
        let exit_app = app.clone();
        let req = LaunchRequest {
            version_id: version_id.clone(),
            profile,
            settings,
            paths: state.paths.clone(),
            http: state.http.clone(),
            javas,
            join,
        };
        let pid = launcher::prepare_and_spawn(&app, req, move |code| {
            let st = exit_app.state::<AppState>();
            *lock(&st.game) = None;
            let _ = exit_app.emit(
                EVENT_GAME_STATE,
                GameState { running: false, launching: false, game: None, exit_code: code },
            );
        })
        .await?;

        let game = RunningGame { pid, ..running };
        *lock(&state.game) = Some(game.clone());
        Ok::<_, Error>(game)
    }
    .await;

    state.launching.store(false, Ordering::SeqCst);
    match result {
        Ok(game) => {
            // The process may already have exited (e.g. instant crash) before we stored it.
            let still_running = std::process::Command::new("/bin/kill")
                .args(["-0", &game.pid.to_string()])
                .status()
                .is_ok_and(|s| s.success());
            if still_running {
                emit_state(&app, false, Some(game), None);
            } else {
                *lock(&state.game) = None;
            }
            Ok(())
        }
        Err(e) => {
            launcher::log(&app, format!("✖ Launch failed: {e}"));
            emit_state(&app, false, None, None);
            Err(e)
        }
    }
}

#[tauri::command]
pub fn stop_game(state: State<'_, AppState>) -> Result<()> {
    let pid = lock(&state.game)
        .as_ref()
        .map(|g| g.pid)
        .ok_or_else(|| Error::msg("Minecraft is not running"))?;
    std::process::Command::new("/bin/kill")
        .args(["-TERM", &pid.to_string()])
        .status()?;
    Ok(())
}
