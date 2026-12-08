//! Turns a version id + offline profile into a running Minecraft process.
//!
//! Pipeline: resolve version JSON → choose a JVM (arm64 first) → evaluate library
//! rules for that JVM's architecture → download/verify everything in one parallel
//! batch → extract legacy natives → build the argument list → spawn Java and stream
//! its stdout/stderr to the UI.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::config::{expand_tilde, Paths, Settings, LAUNCHER_NAME, LAUNCHER_VERSION};
use crate::downloader::{DownloadTask, Downloader, Progress};
use crate::error::{Error, Result};
use crate::java_detector::{self, Arch, JavaInstall};
use crate::manifest::{
    self, read_json, Argument, AssetIndex, Library, MavenCoord, RuleEnv, VersionJson,
    LIBRARIES_URL, RESOURCES_URL,
};
use crate::profiles::Profile;

pub const EVENT_PROGRESS: &str = "download-progress";
pub const EVENT_CONSOLE: &str = "console";
pub const EVENT_STATUS: &str = "launch-status";

#[derive(Clone, Debug, Serialize)]
pub struct ConsoleLine {
    /// "stdout" | "stderr" | "launcher"
    pub stream: &'static str,
    pub text: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct LaunchStatus {
    /// "preparing" | "downloading" | "extracting" | "starting"
    pub phase: &'static str,
    pub message: String,
}

pub fn log(app: &AppHandle, text: impl Into<String>) {
    let _ = app.emit(EVENT_CONSOLE, vec![ConsoleLine { stream: "launcher", text: text.into() }]);
}

fn status(app: &AppHandle, phase: &'static str, message: impl Into<String>) {
    let message = message.into();
    log(app, format!("» {message}"));
    let _ = app.emit(EVENT_STATUS, LaunchStatus { phase, message });
}

pub struct LaunchRequest {
    pub version_id: String,
    pub profile: Profile,
    pub settings: Settings,
    pub paths: Paths,
    pub http: reqwest::Client,
    /// Detected runtimes (only consulted when no explicit Java path is set).
    pub javas: Vec<JavaInstall>,
    /// `host:port` of a server to join as soon as the game opens.
    pub join: Option<String>,
}

/// Prepare everything and start the game. Returns the Java process id once the
/// process is running; `on_exit` fires (on a background thread) when it exits.
pub async fn prepare_and_spawn(
    app: &AppHandle,
    req: LaunchRequest,
    on_exit: impl FnOnce(Option<i32>) + Send + 'static,
) -> Result<u32> {
    let started = Instant::now();
    let LaunchRequest { version_id, profile, settings, paths, http, javas, join } = req;
    let downloader = Downloader::new(http.clone(), settings.concurrency);

    // 1. Version metadata (manifest may be unavailable when fully offline).
    status(app, "preparing", format!("Resolving {version_id}"));
    let manifest = match manifest::load_manifest(&http, &paths, false).await {
        Ok((m, offline)) => {
            if offline {
                log(app, "Mojang is unreachable — using cached version list (offline mode)");
            }
            Some(m)
        }
        Err(e) => {
            log(app, format!("Version list unavailable ({e}); continuing with local files"));
            None
        }
    };
    let version = manifest::load_version(&downloader, &paths, manifest.as_ref(), &version_id).await?;

    // 2. Pick a JVM. LWJGL 2 (≤ 1.12.2) only ships x86_64 macOS natives.
    let required = version.required_java();
    let needs_x86 = Arch::host() == Arch::Arm64 && uses_lwjgl2(&version);
    let java = choose_java(app, &http, &settings, &javas, required, needs_x86).await?;
    log(
        app,
        format!(
            "Java {} ({:?}, {}) → {}",
            java.version, java.arch, java.vendor, java.path
        ),
    );

    // 3. Resolve libraries for *that JVM's* architecture.
    let mut env = RuleEnv::new(java.arch);
    let resolution = settings.window_width.zip(settings.window_height);
    if resolution.is_some() {
        env.features.insert("has_custom_resolution".into(), true);
    }
    // Joining a server: 1.20+ has Quick Play; older versions take --server/--port.
    let quick_play = join.is_some() && supports_quick_play(&version);
    if quick_play {
        env.features.insert("is_quick_play_multiplayer".into(), true);
    }
    if let Some(address) = &join {
        log(app, format!("Joining {address} when the game opens"));
    }
    let libs = resolve_libraries(&version, &paths.libraries, &env, settings.patch_lwjgl_arm64);
    if libs.patched_lwjgl {
        log(app, "Applied arm64 LWJGL 3.3.1 compatibility patch (native Apple Silicon)");
    }

    // 4. Everything that must exist on disk, verified in one parallel batch.
    let mut tasks = libs.tasks.clone();
    let jar_id = version.jar_id().to_string();
    let client_jar = paths.version_jar(&jar_id);
    match version.downloads.as_ref().and_then(|d| d.client.as_ref()) {
        Some(c) => tasks.push(DownloadTask {
            url: c.url.clone(),
            path: client_jar.clone(),
            sha1: c.sha1.clone(),
            size: c.size,
        }),
        None if !client_jar.is_file() => {
            return Err(Error::msg(format!("No client jar for {jar_id}")))
        }
        None => {}
    }

    let assets_id = version.assets_id();
    let asset_index = match &version.asset_index {
        Some(idx) => {
            let index_path = paths.assets.join("indexes").join(format!("{}.json", idx.id));
            downloader
                .fetch_one(&DownloadTask {
                    url: idx.url.clone(),
                    path: index_path.clone(),
                    sha1: Some(idx.sha1.clone()),
                    size: Some(idx.size),
                })
                .await?;
            let index: AssetIndex = read_json(&index_path)?;
            tasks.extend(index.objects.values().map(|o| DownloadTask {
                url: format!("{RESOURCES_URL}{}/{}", &o.hash[..2], o.hash),
                path: asset_object_path(&paths, &o.hash),
                sha1: Some(o.hash.clone()),
                size: Some(o.size),
            }));
            Some(index)
        }
        None => None,
    };

    // The logging config only shapes the game's log output, so a network that blocks it
    // shouldn't stop the game: without it Minecraft logs with its built-in settings.
    let log_config = match version.logging.as_ref().and_then(|l| l.client.as_ref()) {
        Some(lc) => {
            let path = paths.assets.join("log_configs").join(&lc.file.id);
            let task = DownloadTask { url: lc.file.url.clone(), path: path.clone(), sha1: Some(lc.file.sha1.clone()), size: Some(lc.file.size) };
            match downloader.fetch_one(&task).await {
                Ok(_) => Some(lc.argument.replace("${path}", &path.to_string_lossy())),
                Err(e) => {
                    log(app, format!("Couldn't get the logging config, so the game uses its own ({e})"));
                    None
                }
            }
        }
        None => None,
    };

    status(app, "downloading", format!("Verifying {} files", tasks.len()));
    let emitter = app.clone();
    let progress: Progress = downloader
        .run("files", tasks, move |p| {
            let _ = emitter.emit(EVENT_PROGRESS, p);
        })
        .await?;
    log(
        app,
        format!(
            "{} files ready — {} downloaded ({:.1} MB)",
            progress.total,
            progress.downloaded,
            progress.bytes as f64 / 1_048_576.0
        ),
    );

    // 5. Filesystem layout: game dir, legacy assets, natives.
    status(app, "extracting", "Preparing natives and game directory");
    let game_dir = settings.game_dir(&paths);
    std::fs::create_dir_all(&game_dir)?;
    let natives_dir = paths.version_dir(&version.id).join("natives");
    let game_assets = {
        let (natives, dir, paths2, game_dir2, index, aid) = (
            libs.natives.clone(),
            natives_dir.clone(),
            paths.clone(),
            game_dir.clone(),
            asset_index.clone(),
            assets_id.clone(),
        );
        tokio::task::spawn_blocking(move || -> Result<Option<PathBuf>> {
            extract_natives(&natives, &dir)?;
            match &index {
                Some(idx) => layout_legacy_assets(idx, &aid, &paths2, &game_dir2),
                None => Ok(None),
            }
        })
        .await
        .map_err(|e| Error::msg(e.to_string()))??
    };

    // 6. Arguments.
    let mut classpath = libs.classpath.clone();
    classpath.push(client_jar);
    let dock_icon = asset_index
        .as_ref()
        .and_then(|i| i.objects.get("icons/minecraft.icns"))
        .map(|o| asset_object_path(&paths, &o.hash));

    let ctx = ArgContext {
        version: &version,
        profile: &profile,
        settings: &settings,
        paths: &paths,
        env: &env,
        game_dir: &game_dir,
        natives_dir: &natives_dir,
        game_assets: game_assets.as_deref().unwrap_or(&paths.assets),
        assets_id: &assets_id,
        classpath: &classpath,
        log_config: log_config.as_deref(),
        dock_icon: dock_icon.as_deref(),
        resolution,
        join: join.as_deref(),
        quick_play,
    };
    let (jvm_args, main_class, game_args) = build_arguments(&ctx)?;

    log(
        app,
        format!(
            "{} {} {} {}",
            java.path,
            redact_classpath(&jvm_args),
            main_class,
            game_args.join(" ")
        ),
    );

    // 7. Launch.
    status(app, "starting", format!("Starting Minecraft {}", version.id));
    let pid = spawn_game(app.clone(), &java.path, &jvm_args, &main_class, &game_args, &game_dir, on_exit)?;
    log(
        app,
        format!(
            "Minecraft started (pid {pid}) in {:.2}s",
            started.elapsed().as_secs_f32()
        ),
    );
    Ok(pid)
}

async fn choose_java(
    app: &AppHandle,
    http: &reqwest::Client,
    settings: &Settings,
    javas: &[JavaInstall],
    required: u32,
    needs_x86: bool,
) -> Result<JavaInstall> {
    let java = match &settings.java_path {
        Some(p) => java_detector::probe(expand_tilde(p))
            .await
            .ok_or_else(|| Error::msg(format!("The configured Java at {p} could not be run")))?,
        None => {
            let fits = java_detector::select(javas, required, needs_x86)
                .filter(|j| !needs_x86 || j.arch == Arch::X86_64)
                .cloned();
            match fits {
                Some(j) => j,
                // Nothing suitable: fetch Temurin, as the official launcher bundles its own Java.
                None => {
                    let what = if needs_x86 { format!("Java {required} for Intel (runs under Rosetta 2)") } else { format!("Java {required}") };
                    status(app, "preparing", format!("Downloading {what}"));
                    crate::java_install::install(app, http, required, needs_x86)
                        .await
                        .map_err(|e| Error::msg(format!("{} ({e})", missing_java_hint(required, needs_x86))))?
                }
            }
        }
    };

    if java.major < required {
        log(app, format!("⚠ This version needs Java {required}+, but Java {} is selected", java.major));
    }
    if needs_x86 && java.arch == Arch::Arm64 {
        log(
            app,
            "⚠ This version uses LWJGL 2, whose macOS natives are x86_64-only. An arm64 JVM will \
             likely fail to load them. Install an x86_64 (macOS x64) Java 8 to run it under Rosetta 2.",
        );
    } else if needs_x86 {
        log(app, "LWJGL 2 version: running on x86_64 Java under Rosetta 2");
    } else if java.rosetta {
        log(app, format!("No native arm64 Java {required}+ found — falling back to x86_64 under Rosetta 2"));
    }
    Ok(java)
}

fn missing_java_hint(required: u32, needs_x86: bool) -> String {
    if needs_x86 {
        format!(
            "This version needs an x86_64 Java {required}+ (LWJGL 2 has no arm64 natives). \
             Install Temurin {required} for macOS x64 from adoptium.net — it runs under Rosetta 2."
        )
    } else {
        format!(
            "No Java {required}+ installation was found. Install a native arm64 build, e.g. \
             `brew install openjdk@{required}` or Temurin {required} (aarch64) from adoptium.net, \
             then press Rescan in Settings."
        )
    }
}

fn asset_object_path(paths: &Paths, hash: &str) -> PathBuf {
    paths.assets.join("objects").join(&hash[..2]).join(hash)
}

// ───────────────────────────── libraries ─────────────────────────────

#[derive(Clone, Debug)]
pub struct NativeJar {
    pub path: PathBuf,
    pub exclude: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct ResolvedLibraries {
    pub classpath: Vec<PathBuf>,
    /// Legacy (pre-1.19) natives jars to unpack into the natives directory.
    pub natives: Vec<NativeJar>,
    pub tasks: Vec<DownloadTask>,
    pub patched_lwjgl: bool,
}

/// LWJGL 2 (group `org.lwjgl.lwjgl`) is used up to 1.12.2 and has no arm64 natives.
pub fn uses_lwjgl2(v: &VersionJson) -> bool {
    v.libraries.iter().any(|l| l.name.starts_with("org.lwjgl.lwjgl:"))
}

/// LWJGL 3.3.1 artifacts from Mojang's own 1.19 metadata (path, sha1, size).
/// 3.3.1 is the first LWJGL that ships `natives-macos-arm64`; swapping it in lets
/// 1.13–1.18 (LWJGL 3.1/3.2, x86_64-only natives) run natively on Apple Silicon.
struct PatchedLib {
    module: &'static str,
    jar: (&'static str, u64),
    natives: (&'static str, u64),
}

const LWJGL_331_ARM64: &[PatchedLib] = &[
    PatchedLib { module: "lwjgl", jar: ("ae58664f88e18a9bb2c77b063833ca7aaec484cb", 724243), natives: ("71d0d5e469c9c95351eb949064497e3391616ac9", 42693) },
    PatchedLib { module: "lwjgl-jemalloc", jar: ("a817bcf213db49f710603677457567c37d53e103", 36601), natives: ("e577b87d8ad2ade361aaea2fcf226c660b15dee8", 103475) },
    PatchedLib { module: "lwjgl-openal", jar: ("2623a6b8ae1dfcd880738656a9f0243d2e6840bd", 88237), natives: ("23d55e7490b57495320f6c9e1936d78fd72c4ef8", 346125) },
    PatchedLib { module: "lwjgl-opengl", jar: ("831a5533a21a5f4f81bbc51bb13e9899319b5411", 921563), natives: ("eafe34b871d966292e8db0f1f3d6b8b110d4e91d", 41665) },
    PatchedLib { module: "lwjgl-glfw", jar: ("cbac1b8d30cb4795149c1ef540f912671a8616d0", 128801), natives: ("cac0d3f712a3da7641fa174735a5f315de7ffe0a", 129077) },
    PatchedLib { module: "lwjgl-stb", jar: ("b119297cf8ed01f247abe8685857f8e7fcf5980f", 112380), natives: ("fcf073ed911752abdca5f0b00a53cfdf17ff8e8b", 178408) },
    PatchedLib { module: "lwjgl-tinyfd", jar: ("0ff1914111ef2e3e0110ef2dabc8d8cdaad82347", 6767), natives: ("972ecc17bad3571e81162153077b4d47b7b9eaa9", 41380) },
];

/// java-objc-bridge 1.1 is universal (arm64 + x86_64); 1.0.0 is x86_64-only.
const OBJC_BRIDGE_11: (&str, &str, u64) = (
    "ca/weblite/java-objc-bridge/1.1/java-objc-bridge-1.1.jar",
    "1227f9e0666314f9de41477e3ec277e542ed7f7b",
    1330045,
);

fn lwjgl_below_3_3(version: &str) -> bool {
    let mut nums = version
        .split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty())
        .map(|s| s.parse::<u32>().unwrap_or(0));
    let major = nums.next().unwrap_or(0);
    let minor = nums.next().unwrap_or(0);
    major == 3 && minor < 3
}

fn is_arm64_classifier(c: &str) -> bool {
    c.ends_with("arm64") || c.contains("aarch_64") || c.contains("aarch64")
}

fn is_macos_classifier(c: &str) -> bool {
    c.starts_with("natives-macos") || c.starts_with("natives-osx") || c.starts_with("osx")
}

pub fn resolve_libraries(
    v: &VersionJson,
    libs_dir: &Path,
    env: &RuleEnv,
    patch_arm64: bool,
) -> ResolvedLibraries {
    let mut out = ResolvedLibraries::default();
    // The arm64 LWJGL swap only makes sense for an arm64 JVM; x86_64 (Rosetta) JVMs
    // load the original x86_64 natives fine.
    let patch_arm64 = patch_arm64 && env.arch == Arch::Arm64;

    let allowed: Vec<(&Library, MavenCoord)> = v
        .libraries
        .iter()
        .filter(|l| l.rules.as_deref().map_or(true, |r| env.allows(r)))
        .filter_map(|l| MavenCoord::parse(&l.name).map(|c| (l, c)))
        .collect();

    // group:artifact:version tuples that ship a dedicated arm64 macOS classifier.
    // For those we only take the slice matching the JVM, instead of both.
    let gav = |c: &MavenCoord| format!("{}:{}:{}", c.group, c.artifact, c.version);
    let has_arm_variant: HashSet<String> = allowed
        .iter()
        .filter(|(_, c)| c.classifier.as_deref().is_some_and(is_arm64_classifier))
        .map(|(_, c)| gav(c))
        .collect();

    let mut patched_modules = HashSet::new();
    let mut objc_patched = false;
    let push = |out: &mut ResolvedLibraries, rel: &str, url: String, sha1: Option<String>, size: Option<u64>| {
        let path = libs_dir.join(rel);
        // No URL: a file the loader's installer made here (Forge, NeoForge). It only has to exist.
        let (sha1, size) = if url.is_empty() { (None, None) } else { (sha1, size) };
        out.tasks.push(DownloadTask { url, path: path.clone(), sha1, size });
        path
    };

    for (lib, coord) in allowed {
        if let Some(cls) = coord.classifier.as_deref() {
            if has_arm_variant.contains(&gav(&coord)) {
                let arm = is_arm64_classifier(cls);
                if env.arch == Arch::Arm64 && !arm && is_macos_classifier(cls) {
                    continue;
                }
                if env.arch == Arch::X86_64 && arm {
                    continue;
                }
            }
        }

        if patch_arm64 && coord.group == "org.lwjgl" && lwjgl_below_3_3(&coord.version) {
            if patched_modules.insert(coord.artifact.clone()) {
                let m = &coord.artifact;
                let jar_rel = format!("org/lwjgl/{m}/3.3.1/{m}-3.3.1.jar");
                let nat_rel = format!("org/lwjgl/{m}/3.3.1/{m}-3.3.1-natives-macos-arm64.jar");
                let (jar_url, nat_url, jar_meta, nat_meta) =
                    match LWJGL_331_ARM64.iter().find(|p| p.module == m) {
                        Some(p) => (
                            format!("{LIBRARIES_URL}{jar_rel}"),
                            format!("{LIBRARIES_URL}{nat_rel}"),
                            (Some(p.jar.0.to_string()), Some(p.jar.1)),
                            (Some(p.natives.0.to_string()), Some(p.natives.1)),
                        ),
                        // Unknown module: fall back to Maven Central (existence check only).
                        None => (
                            format!("https://repo1.maven.org/maven2/{jar_rel}"),
                            format!("https://repo1.maven.org/maven2/{nat_rel}"),
                            (None, None),
                            (None, None),
                        ),
                    };
                let p = push(&mut out, &jar_rel, jar_url, jar_meta.0, jar_meta.1);
                out.classpath.push(p);
                let p = push(&mut out, &nat_rel, nat_url, nat_meta.0, nat_meta.1);
                out.classpath.push(p);
                out.patched_lwjgl = true;
            }
            continue;
        }

        if patch_arm64
            && coord.group == "ca.weblite"
            && coord.artifact == "java-objc-bridge"
            && coord.version.starts_with("1.0")
        {
            if !objc_patched {
                objc_patched = true;
                let (rel, sha1, size) = OBJC_BRIDGE_11;
                let p = push(&mut out, rel, format!("{LIBRARIES_URL}{rel}"), Some(sha1.into()), Some(size));
                out.classpath.push(p);
            }
            continue;
        }

        // Main artifact.
        let artifact = match &lib.downloads {
            Some(d) => d.artifact.as_ref().map(|a| {
                (
                    a.path.clone().unwrap_or_else(|| coord.path()),
                    a.url.clone(),
                    a.sha1.clone(),
                    a.size,
                )
            }),
            // Loader-style library: `name` + optional Maven `url`.
            None if lib.natives.is_none() => {
                let base = lib.url.as_deref().unwrap_or(LIBRARIES_URL);
                let rel = coord.path();
                let url = format!("{}/{}", base.trim_end_matches('/'), rel);
                Some((rel, url, lib.sha1.clone(), lib.size))
            }
            None => None,
        };
        if let Some((rel, url, sha1, size)) = artifact {
            let p = push(&mut out, &rel, url, sha1, size);
            out.classpath.push(p);
        }

        // Legacy natives (`natives: {"osx": "natives-osx"}`), extracted before launch.
        if let Some(classifier) = lib.natives.as_ref().and_then(|n| n.get("osx")) {
            let classifier = classifier.replace("${arch}", "64");
            let native = lib
                .downloads
                .as_ref()
                .and_then(|d| d.classifiers.as_ref())
                .and_then(|c| c.get(&classifier));
            if let Some(a) = native {
                let rel = a.path.clone().unwrap_or_else(|| {
                    MavenCoord { classifier: Some(classifier.clone()), ..coord.clone() }.path()
                });
                let p = push(&mut out, &rel, a.url.clone(), a.sha1.clone(), a.size);
                out.natives.push(NativeJar {
                    path: p,
                    exclude: lib.extract.as_ref().map(|e| e.exclude.clone()).unwrap_or_default(),
                });
            }
        }
    }

    let mut seen = HashSet::new();
    out.classpath.retain(|p| seen.insert(p.clone()));
    out
}

// ───────────────────────────── filesystem prep ─────────────────────────────

/// Unpack legacy natives jars (fresh each launch; a few MB, takes milliseconds).
fn extract_natives(jars: &[NativeJar], dir: &Path) -> Result<()> {
    if dir.exists() {
        std::fs::remove_dir_all(dir)?;
    }
    std::fs::create_dir_all(dir)?;
    for jar in jars {
        let file = std::fs::File::open(&jar.path)?;
        let mut zip = zip::ZipArchive::new(std::io::BufReader::new(file))?;
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i)?;
            let name = entry.name()?.into_owned();
            if entry.is_dir()
                || name.starts_with("META-INF")
                || jar.exclude.iter().any(|e| name.starts_with(e.as_str()))
            {
                continue;
            }
            let Some(rel) = entry.enclosed_name() else { continue };
            let out_path = dir.join(rel);
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut out = std::fs::File::create(&out_path)?;
            std::io::copy(&mut entry, &mut out)?;
        }
    }
    Ok(())
}

/// Old asset formats need files laid out by name. Hard links make this instant and
/// free of extra disk usage; falls back to copying across volumes.
fn layout_legacy_assets(index: &AssetIndex, assets_id: &str, paths: &Paths, game_dir: &Path) -> Result<Option<PathBuf>> {
    if !index.is_virtual && !index.map_to_resources {
        return Ok(None);
    }
    let target = if index.map_to_resources {
        game_dir.join("resources")
    } else {
        paths.assets.join("virtual").join(assets_id)
    };
    for (name, obj) in &index.objects {
        if name.split('/').any(|seg| seg == ".." || seg.is_empty()) {
            continue;
        }
        let src = asset_object_path(paths, &obj.hash);
        let dst = target.join(name);
        if std::fs::metadata(&dst).is_ok_and(|m| m.len() == obj.size) {
            continue;
        }
        if let Some(parent) = dst.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let _ = std::fs::remove_file(&dst);
        if std::fs::hard_link(&src, &dst).is_err() {
            std::fs::copy(&src, &dst)?;
        }
    }
    Ok(Some(target))
}

// ───────────────────────────── arguments ─────────────────────────────

struct ArgContext<'a> {
    version: &'a VersionJson,
    profile: &'a Profile,
    settings: &'a Settings,
    paths: &'a Paths,
    env: &'a RuleEnv,
    game_dir: &'a Path,
    natives_dir: &'a Path,
    game_assets: &'a Path,
    assets_id: &'a str,
    classpath: &'a [PathBuf],
    log_config: Option<&'a str>,
    dock_icon: Option<&'a Path>,
    resolution: Option<(u32, u32)>,
    join: Option<&'a str>,
    quick_play: bool,
}

fn build_arguments(ctx: &ArgContext) -> Result<(Vec<String>, String, Vec<String>)> {
    let v = ctx.version;
    let s = |p: &Path| p.to_string_lossy().into_owned();
    let classpath = ctx.classpath.iter().map(|p| s(p)).collect::<Vec<_>>().join(":");
    let (width, height) = ctx.resolution.unwrap_or((854, 480));

    let vars: HashMap<&str, String> = HashMap::from([
        ("auth_player_name", ctx.profile.username.clone()),
        ("auth_uuid", ctx.profile.uuid_simple()),
        ("auth_access_token", "0".into()),
        ("auth_session", "0".into()),
        ("auth_xuid", "0".into()),
        ("clientid", "0".into()),
        ("user_type", "legacy".into()),
        ("user_properties", "{}".into()),
        ("version_name", v.id.clone()),
        ("version_type", v.kind.clone().unwrap_or_else(|| "release".into())),
        ("game_directory", s(ctx.game_dir)),
        ("assets_root", s(&ctx.paths.assets)),
        ("game_assets", s(ctx.game_assets)),
        ("assets_index_name", ctx.assets_id.to_string()),
        ("natives_directory", s(ctx.natives_dir)),
        ("library_directory", s(&ctx.paths.libraries)),
        ("launcher_name", LAUNCHER_NAME.into()),
        ("launcher_version", LAUNCHER_VERSION.into()),
        ("classpath", classpath),
        ("classpath_separator", ":".into()),
        ("resolution_width", width.to_string()),
        ("resolution_height", height.to_string()),
        ("quickPlayMultiplayer", ctx.join.unwrap_or_default().to_string()),
    ]);

    let eval = |args: &[Argument], out: &mut Vec<String>| {
        for a in args {
            match a {
                Argument::Plain(x) => out.push(substitute(x, &vars)),
                Argument::Conditional { rules, value } => {
                    if ctx.env.allows(rules) {
                        out.extend(value.values().into_iter().map(|x| substitute(x, &vars)));
                    }
                }
            }
        }
    };

    // JVM
    let mut jvm = vec![
        format!("-Xms{}M", ctx.settings.min_memory_mb),
        format!("-Xmx{}M", ctx.settings.max_memory_mb),
        format!("-Xdock:name=Minecraft {}", v.id),
    ];
    if let Some(icon) = ctx.dock_icon {
        jvm.push(format!("-Xdock:icon={}", s(icon)));
    }
    let custom = ctx.settings.jvm_args.trim();
    if !custom.is_empty() {
        jvm.extend(shlex::split(custom).ok_or_else(|| Error::msg("Custom JVM flags have unbalanced quotes"))?);
    }
    match v.arguments.as_ref().filter(|a| !a.jvm.is_empty()) {
        Some(a) => eval(&a.jvm, &mut jvm),
        None => {
            for x in [
                "-Djava.library.path=${natives_directory}",
                "-Dminecraft.launcher.brand=${launcher_name}",
                "-Dminecraft.launcher.version=${launcher_version}",
                "-cp",
                "${classpath}",
            ] {
                jvm.push(substitute(x, &vars));
            }
        }
    }
    if let Some(arg) = ctx.log_config {
        jvm.push(arg.to_string());
    }

    // Game
    let mut game = Vec::new();
    if let Some(legacy) = &v.minecraft_arguments {
        game.extend(legacy.split_whitespace().map(|x| substitute(x, &vars)));
    }
    if let Some(a) = &v.arguments {
        eval(&a.game, &mut game);
        // Modern templates dropped `--userType`; Minecraft ignores unknown options, so
        // always declare the offline account type explicitly.
        if !game.iter().any(|g| g == "--userType") {
            game.extend(["--userType".into(), "legacy".into()]);
        }
    }
    if let (Some(address), false) = (ctx.join, ctx.quick_play) {
        let (host, port) = split_address(address);
        game.extend(["--server".into(), host, "--port".into(), port]);
    }
    if ctx.resolution.is_some() && v.arguments.is_none() {
        game.extend(["--width".into(), width.to_string(), "--height".into(), height.to_string()]);
    }
    if ctx.settings.fullscreen && !game.iter().any(|g| g == "--fullscreen") {
        game.push("--fullscreen".into());
    }

    let main = v
        .main_class
        .clone()
        .ok_or_else(|| Error::msg(format!("{} has no mainClass", v.id)))?;
    Ok((jvm, main, game))
}

/// Whether the version's arguments include Quick Play multiplayer (1.20 and newer).
fn supports_quick_play(v: &VersionJson) -> bool {
    v.arguments.as_ref().is_some_and(|a| {
        a.game.iter().any(|arg| match arg {
            Argument::Conditional { rules, .. } => rules
                .iter()
                .any(|r| r.features.as_ref().is_some_and(|f| f.contains_key("is_quick_play_multiplayer"))),
            Argument::Plain(_) => false,
        })
    })
}

/// `"localhost:25570"` → ("localhost", "25570"); no port means Minecraft's default.
pub fn split_address(address: &str) -> (String, String) {
    match address.rsplit_once(':') {
        Some((host, port)) if !host.is_empty() && port.chars().all(|c| c.is_ascii_digit()) && !port.is_empty() => {
            (host.to_string(), port.to_string())
        }
        _ => (address.to_string(), "25565".to_string()),
    }
}

/// Replace every `${key}` that is known; leave unknown placeholders intact.
fn substitute(input: &str, vars: &HashMap<&str, String>) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find("${") {
        out.push_str(&rest[..start]);
        match rest[start + 2..].find('}') {
            Some(end) => {
                let key = &rest[start + 2..start + 2 + end];
                match vars.get(key) {
                    Some(val) => out.push_str(val),
                    None => out.push_str(&rest[start..start + 3 + end]),
                }
                rest = &rest[start + 3 + end..];
            }
            None => {
                out.push_str(&rest[start..]);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    out
}

fn redact_classpath(jvm: &[String]) -> String {
    let mut out = Vec::with_capacity(jvm.len());
    let mut it = jvm.iter().peekable();
    while let Some(a) = it.next() {
        out.push(a.clone());
        if (a == "-cp" || a == "-classpath") && it.peek().is_some() {
            let cp = it.next().unwrap();
            out.push(format!("<{} entries>", cp.split(':').count()));
        }
    }
    out.join(" ")
}

// ───────────────────────────── process ─────────────────────────────

fn spawn_game(
    app: AppHandle,
    java: &str,
    jvm: &[String],
    main_class: &str,
    game: &[String],
    game_dir: &Path,
    on_exit: impl FnOnce(Option<i32>) + Send + 'static,
) -> Result<u32> {
    let mut child = Command::new(java)
        .args(jvm)
        .arg(main_class)
        .args(game)
        .current_dir(game_dir)
        .env_remove("JAVA_TOOL_OPTIONS")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| Error::msg(format!("Failed to start Java ({java}): {e}")))?;
    let pid = child.id();

    let (tx, rx) = mpsc::channel::<ConsoleLine>();
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");
    let out_reader = spawn_reader(stdout, "stdout", tx.clone());
    let err_reader = spawn_reader(stderr, "stderr", tx);

    let flush_app = app.clone();
    let flusher = std::thread::Builder::new()
        .name("mc-console".into())
        .spawn(move || flush_console(flush_app, rx))?;

    std::thread::Builder::new()
        .name("mc-wait".into())
        .spawn(move || {
            let status = child.wait();
            let _ = out_reader.join();
            let _ = err_reader.join();
            let _ = flusher.join();
            let code = status.ok().and_then(|s| s.code());
            log(&app, format!("Minecraft exited with code {}", code.map_or("?".into(), |c| c.to_string())));
            on_exit(code);
        })?;

    Ok(pid)
}

fn spawn_reader<R: std::io::Read + Send + 'static>(
    stream: R,
    name: &'static str,
    tx: mpsc::Sender<ConsoleLine>,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut reader = BufReader::with_capacity(64 * 1024, stream);
        let mut buf = Vec::with_capacity(512);
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    while matches!(buf.last(), Some(b'\n' | b'\r')) {
                        buf.pop();
                    }
                    buf.truncate(16 * 1024);
                    let text = String::from_utf8_lossy(&buf).into_owned();
                    if tx.send(ConsoleLine { stream: name, text }).is_err() {
                        break;
                    }
                }
            }
        }
    })
}

/// Batch console lines into ~30 fps chunks so chatty mods can't stall the UI.
fn flush_console(app: AppHandle, rx: mpsc::Receiver<ConsoleLine>) {
    const WINDOW: Duration = Duration::from_millis(33);
    while let Ok(first) = rx.recv() {
        let mut batch = vec![first];
        let deadline = Instant::now() + WINDOW;
        while batch.len() < 2000 {
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            match rx.recv_timeout(deadline - now) {
                Ok(line) => batch.push(line),
                Err(_) => break,
            }
        }
        let _ = app.emit(EVENT_CONSOLE, &batch);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn substitutes_known_and_keeps_unknown() {
        let vars = HashMap::from([("a", "1".to_string()), ("natives_directory", "/n".to_string())]);
        assert_eq!(substitute("x${a}y", &vars), "x1y");
        assert_eq!(substitute("${natives_directory}/java", &vars), "/n/java");
        assert_eq!(substitute("${nope}", &vars), "${nope}");
        assert_eq!(substitute("broken ${a", &vars), "broken ${a");
    }

    #[test]
    fn splits_server_addresses() {
        assert_eq!(split_address("localhost:25570"), ("localhost".into(), "25570".into()));
        assert_eq!(split_address("play.example.net"), ("play.example.net".into(), "25565".into()));
    }

    #[test]
    fn lwjgl_version_check() {
        assert!(lwjgl_below_3_3("3.2.2"));
        assert!(lwjgl_below_3_3("3.1.6"));
        assert!(!lwjgl_below_3_3("3.3.1"));
        assert!(!lwjgl_below_3_3("3.4.3-mojang-2.15.0"));
        assert!(!lwjgl_below_3_3("2.9.4-nightly-20150209"));
    }

    fn lib(json: &str) -> Library {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn modern_natives_pick_jvm_arch_only() {
        let art = |c: &str| format!(r#"{{"name":"org.lwjgl:lwjgl:3.3.3:{c}","downloads":{{"artifact":{{"path":"org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-{c}.jar","sha1":"x","size":1,"url":"u"}}}},"rules":[{{"action":"allow","os":{{"name":"osx"}}}}]}}"#);
        let v = VersionJson {
            libraries: vec![lib(&art("natives-macos")), lib(&art("natives-macos-arm64")), lib(&art("natives-linux").replace("osx", "linux"))],
            ..Default::default()
        };
        let arm = resolve_libraries(&v, Path::new("/l"), &RuleEnv::new(Arch::Arm64), true);
        assert_eq!(arm.classpath, vec![PathBuf::from("/l/org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-macos-arm64.jar")]);
        let x64 = resolve_libraries(&v, Path::new("/l"), &RuleEnv::new(Arch::X86_64), true);
        assert_eq!(x64.classpath, vec![PathBuf::from("/l/org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-macos.jar")]);
    }

    #[test]
    fn old_lwjgl3_is_patched_on_arm64() {
        let v = VersionJson {
            libraries: vec![
                lib(r#"{"name":"org.lwjgl:lwjgl:3.2.1","downloads":{"artifact":{"path":"org/lwjgl/lwjgl/3.2.1/lwjgl-3.2.1.jar","sha1":"a","size":1,"url":"u"}},"rules":[{"action":"allow","os":{"name":"osx"}}]}"#),
                lib(r#"{"name":"org.lwjgl:lwjgl:3.2.1","downloads":{"classifiers":{"natives-macos":{"path":"org/lwjgl/lwjgl/3.2.1/lwjgl-3.2.1-natives-macos.jar","sha1":"b","size":1,"url":"u"}}},"natives":{"osx":"natives-macos"},"rules":[{"action":"allow","os":{"name":"osx"}}]}"#),
                lib(r#"{"name":"org.lwjgl:lwjgl:3.2.2","downloads":{"artifact":{"path":"x.jar","sha1":"a","size":1,"url":"u"}},"rules":[{"action":"allow"},{"action":"disallow","os":{"name":"osx"}}]}"#),
            ],
            ..Default::default()
        };
        let r = resolve_libraries(&v, Path::new("/l"), &RuleEnv::new(Arch::Arm64), true);
        assert!(r.patched_lwjgl);
        assert!(r.natives.is_empty());
        assert_eq!(r.classpath.len(), 2);
        assert!(r.classpath[1].ends_with("lwjgl-3.3.1-natives-macos-arm64.jar"));

        // Same JSON on an x86_64 JVM: unpatched, natives extracted the classic way.
        let r = resolve_libraries(&v, Path::new("/l"), &RuleEnv::new(Arch::X86_64), true);
        assert!(!r.patched_lwjgl);
        assert_eq!(r.natives.len(), 1);
        assert_eq!(r.classpath.len(), 1);
    }

    #[test]
    fn legacy_natives_arch_placeholder() {
        let v = VersionJson {
            libraries: vec![lib(
                r#"{"name":"org.lwjgl.lwjgl:lwjgl-platform:2.9.4","natives":{"osx":"natives-osx-${arch}"},"extract":{"exclude":["META-INF/"]},
                   "downloads":{"classifiers":{"natives-osx-64":{"path":"p/n.jar","sha1":"s","size":1,"url":"u"}}}}"#,
            )],
            ..Default::default()
        };
        assert!(uses_lwjgl2(&v));
        let r = resolve_libraries(&v, Path::new("/l"), &RuleEnv::new(Arch::X86_64), true);
        assert_eq!(r.natives.len(), 1);
        assert_eq!(r.natives[0].path, PathBuf::from("/l/p/n.jar"));
        assert!(r.classpath.is_empty());
    }
}
