//! On-disk layout and persisted settings.
//!
//! Everything lives in Multisurf's data folder, `~/Library/Application Support/Multisurf/`.
//! The server engine owns the folder itself (servers/, backups/, java/, …), exactly as
//! Multisurf 0.1 left it; the launcher keeps to its own `launcher/` subfolder:
//!
//! ```text
//! Multisurf/launcher/
//! ├── settings.json            launcher settings
//! ├── profiles.json            offline accounts
//! ├── version_manifest_v2.json cached Mojang manifest (used when offline)
//! ├── versions/<id>/           <id>.json, <id>.jar, natives/
//! ├── libraries/               Maven-layout library jars
//! ├── assets/                  indexes/, objects/, log_configs/, virtual/
//! └── minecraft/               default game directory (saves, options, mods…)
//! ```

use std::path::{Path, PathBuf};

use serde::{de::DeserializeOwned, Deserialize, Serialize};

use crate::error::Result;

/// Also the brand the game reports (`-Dminecraft.launcher.brand`).
pub const LAUNCHER_NAME: &str = "Multisurf";
pub const LAUNCHER_VERSION: &str = env!("CARGO_PKG_VERSION");

/// The app's data folder: `~/Library/Application Support/Multisurf`, or `$MULTISURF_DATA`
/// during development, so a test copy can run beside the real one (as in Multisurf 0.1).
pub fn app_data_dir() -> PathBuf {
    if test_data() {
        if let Some(dir) = std::env::var_os("MULTISURF_DATA") {
            return PathBuf::from(dir);
        }
    }
    dirs::data_dir().unwrap_or_else(std::env::temp_dir).join(LAUNCHER_NAME)
}

/// Whether this is a development copy using its own data folder (`$MULTISURF_DATA`).
pub fn test_data() -> bool {
    cfg!(debug_assertions) && std::env::var_os("MULTISURF_DATA").is_some_and(|v| !v.is_empty())
}

/// Mojang launcher's default G1 tuning; a sensible starting point users can edit.
pub const DEFAULT_JVM_ARGS: &str = "-XX:+UnlockExperimentalVMOptions -XX:+UseG1GC \
-XX:G1NewSizePercent=20 -XX:G1ReservePercent=20 -XX:MaxGCPauseMillis=50 -XX:G1HeapRegionSize=32M";

#[derive(Clone, Debug)]
pub struct Paths {
    pub root: PathBuf,
    pub versions: PathBuf,
    pub libraries: PathBuf,
    pub assets: PathBuf,
    pub default_game_dir: PathBuf,
    pub settings_file: PathBuf,
    pub profiles_file: PathBuf,
    pub manifest_cache: PathBuf,
}

impl Paths {
    /// `<app data>/launcher`
    pub fn init() -> Result<Self> {
        Self::at(app_data_dir().join("launcher"))
    }

    /// Lay out (and create) the launcher directory tree under `root`.
    pub fn at(root: PathBuf) -> Result<Self> {
        let paths = Self {
            versions: root.join("versions"),
            libraries: root.join("libraries"),
            assets: root.join("assets"),
            default_game_dir: root.join("minecraft"),
            settings_file: root.join("settings.json"),
            profiles_file: root.join("profiles.json"),
            manifest_cache: root.join("version_manifest_v2.json"),
            root,
        };
        for dir in [
            &paths.root,
            &paths.versions,
            &paths.libraries,
            &paths.assets,
            &paths.default_game_dir,
        ] {
            std::fs::create_dir_all(dir)?;
        }
        Ok(paths)
    }

    pub fn version_dir(&self, id: &str) -> PathBuf {
        self.versions.join(id)
    }

    pub fn version_json(&self, id: &str) -> PathBuf {
        self.version_dir(id).join(format!("{id}.json"))
    }

    pub fn version_jar(&self, id: &str) -> PathBuf {
        self.version_dir(id).join(format!("{id}.jar"))
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// `-Xms` in MiB.
    pub min_memory_mb: u32,
    /// `-Xmx` in MiB.
    pub max_memory_mb: u32,
    /// Extra JVM flags, split shell-style.
    pub jvm_args: String,
    /// Explicit `java` binary. `None` = pick the best detected runtime per version.
    pub java_path: Option<String>,
    /// Custom game directory. `None` = `<data>/minecraft`.
    pub game_dir: Option<String>,
    pub selected_version: Option<String>,
    /// When set, Play starts this instance instead of plain `selected_version`.
    pub selected_instance: Option<String>,
    pub show_snapshots: bool,
    /// Parallel download streams.
    pub concurrency: usize,
    /// Swap LWJGL 3.0–3.2 for 3.3.1 (which ships arm64 natives) so 1.13–1.18 run natively.
    pub patch_lwjgl_arm64: bool,
    pub window_width: Option<u32>,
    pub window_height: Option<u32>,
    /// Start the game in fullscreen.
    pub fullscreen: bool,
    /// Where downloads come from: "auto", "official" or "mirror" (see mirrors.rs).
    /// Applies to the game, Java, Modrinth and the servers.
    pub download_source: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            min_memory_mb: 1024,
            max_memory_mb: 4096,
            jvm_args: DEFAULT_JVM_ARGS.to_string(),
            java_path: None,
            game_dir: None,
            selected_version: None,
            selected_instance: None,
            show_snapshots: false,
            concurrency: 48,
            patch_lwjgl_arm64: true,
            window_width: None,
            window_height: None,
            fullscreen: false,
            download_source: "auto".to_string(),
        }
    }
}

impl Settings {
    /// Clamp values coming from the UI into a safe range.
    pub fn sanitized(mut self) -> Self {
        self.max_memory_mb = self.max_memory_mb.clamp(512, 1024 * 1024);
        self.min_memory_mb = self.min_memory_mb.clamp(256, self.max_memory_mb);
        self.concurrency = self.concurrency.clamp(1, 128);
        self.java_path = self.java_path.filter(|p| !p.trim().is_empty());
        self.game_dir = self.game_dir.filter(|p| !p.trim().is_empty());
        self.window_width = self.window_width.filter(|w| *w >= 320);
        self.window_height = self.window_height.filter(|h| *h >= 240);
        self.download_source = crate::mirrors::Source::parse(&self.download_source).name().to_string();
        self
    }

    pub fn game_dir(&self, paths: &Paths) -> PathBuf {
        match &self.game_dir {
            Some(p) => expand_tilde(p),
            None => paths.default_game_dir.clone(),
        }
    }
}

pub fn expand_tilde(p: &str) -> PathBuf {
    if let Some(rest) = p.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(p)
}

/// Read a JSON file, falling back to `T::default()` if it is missing or corrupt.
/// A corrupt file is kept as `<name>.bak` so nothing is silently lost.
pub fn load_json<T: DeserializeOwned + Default>(path: &Path) -> T {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|err| {
            eprintln!("[config] {} is corrupt ({err}); using defaults", path.display());
            let _ = std::fs::rename(path, path.with_extension("json.bak"));
            T::default()
        }),
        Err(_) => T::default(),
    }
}

/// Write JSON atomically (temp file + rename) so a crash never leaves a half-written file.
pub fn save_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(value)?)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}
