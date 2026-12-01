//! Export and import for offline use: a `.multisurf` file (a zip) with everything chosen
//! versions and instances need to launch, and optionally Java runtimes. Imported on
//! another Mac, those versions start with no internet, because every file the launcher
//! would download is already there and passes its SHA-1 check.
//!
//! ```text
//! multisurf-bundle.json            what's inside
//! launcher/…                       files under <data>/launcher (versions, libraries, assets, instances)
//! java/<runtime>/…                 runtimes under <data>/java
//! server-kits/<kind>-<version>/…   saved server files under <data>/server-kits, so servers
//!                                  can be created with no internet (the engine writes these)
//! ```

use std::collections::{BTreeMap, HashSet};
use std::io::{Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;

use crate::commands::AppState;
use crate::config::{app_data_dir, Paths};
use crate::downloader::Downloader;
use crate::error::{Error, Result};
use crate::java_detector::Arch;
use crate::launcher::resolve_libraries;
use crate::manifest::{self, AssetIndex, RuleEnv};

pub const EVENT_PROGRESS: &str = "bundle-progress";
const INDEX: &str = "multisurf-bundle.json";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleInfo {
    pub format: u32,
    pub created_at: u64,
    pub versions: Vec<String>,
    pub instances: Vec<String>,
    pub java: Vec<String>,
    /// Server kits, e.g. "paper-1.21.4". Missing in exports from 0.3.1.
    #[serde(default)]
    pub servers: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleProgress {
    pub label: String,
    pub done: u64,
    pub total: u64,
    pub finished: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleOptions {
    /// Plain Minecraft versions that are downloaded here.
    pub versions: Vec<String>,
    /// Java runtimes Multisurf downloaded, e.g. "25" or "8-x64", with their size.
    pub java: Vec<(String, u64)>,
    /// Saved server files, one per server type and version that has run here.
    pub servers: Vec<ServerKitOption>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerKitOption {
    pub id: String,
    pub kind: String,
    pub version: String,
    pub java_major: u32,
    pub bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundlePlan {
    pub files: usize,
    pub bytes: u64,
    /// Files a version lists that aren't here (play it once, then export).
    pub missing: usize,
}

/// A file going into the archive: where it is, and its name inside.
struct Item {
    source: PathBuf,
    name: String,
}

fn java_root() -> PathBuf {
    app_data_dir().join("java")
}

fn kits_root() -> PathBuf {
    app_data_dir().join("server-kits")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct KitFile {
    kind: String,
    version: String,
    java_major: u32,
}

fn dir_size(dir: &Path) -> u64 {
    let mut total = 0;
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            if let Ok(m) = e.path().symlink_metadata() {
                total += if m.is_dir() { dir_size(&e.path()) } else { m.len() };
            }
        }
    }
    total
}

pub fn options(paths: &Paths) -> BundleOptions {
    let mut versions: Vec<String> = std::fs::read_dir(&paths.versions)
        .map(|rd| {
            rd.flatten()
                .filter_map(|e| e.file_name().into_string().ok())
                // Plain versions only; loader profiles travel with their instance.
                .filter(|id| paths.version_jar(id).is_file() && paths.version_json(id).is_file())
                .collect()
        })
        .unwrap_or_default();
    versions.sort_by(|a, b| b.cmp(a));
    let mut java: Vec<(String, u64)> = std::fs::read_dir(java_root())
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.path().join("Contents/Home/bin/java").is_file())
                .filter_map(|e| Some((e.file_name().into_string().ok()?, dir_size(&e.path()))))
                .collect()
        })
        .unwrap_or_default();
    java.sort();
    let mut servers: Vec<ServerKitOption> = std::fs::read_dir(kits_root())
        .map(|rd| {
            rd.flatten()
                .filter_map(|e| {
                    let id = e.file_name().into_string().ok()?;
                    let kit: KitFile = manifest::read_json(&e.path().join("kit.json")).ok()?;
                    Some(ServerKitOption { id, kind: kit.kind, version: kit.version, java_major: kit.java_major, bytes: dir_size(&e.path()) })
                })
                .collect()
        })
        .unwrap_or_default();
    servers.sort_by(|a, b| a.id.cmp(&b.id));
    BundleOptions { versions, java, servers }
}

/// One name, no path tricks: version ids, instance ids and runtime names.
fn check_name(s: &str) -> Result<()> {
    if s.is_empty() || s.len() > 100 || s.contains('/') || s.contains('\0') || s.starts_with('.') {
        return Err(Error::msg(format!("Invalid name: {s}")));
    }
    Ok(())
}

/// Every file under `dir` (symlinks kept as links), named `prefix/<relative path>`.
fn walk(dir: &Path, prefix: &str, skip: &[&str], out: &mut Vec<Item>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name == ".DS_Store" || skip.contains(&name.as_str()) {
            continue;
        }
        let path = e.path();
        let inside = format!("{prefix}/{name}");
        match path.symlink_metadata() {
            Ok(m) if m.is_dir() => walk(&path, &inside, &[], out),
            Ok(_) => out.push(Item { source: path, name: inside }),
            Err(_) => {}
        }
    }
}

/// Every file the chosen versions, instances and runtimes need.
async fn collect(paths: &Paths, versions: &[String], instances: &[String], java: &[String], servers: &[String]) -> Result<(Vec<Item>, usize)> {
    let mut items: Vec<Item> = Vec::new();
    let mut missing = 0;
    let launcher = |p: &Path| -> Option<String> { p.strip_prefix(&paths.root).ok().map(|r| format!("launcher/{}", r.to_string_lossy())) };
    let add = |items: &mut Vec<Item>, p: PathBuf, missing: &mut usize| match (p.is_file(), launcher(&p)) {
        (true, Some(name)) => items.push(Item { source: p, name }),
        (false, _) => *missing += 1,
        _ => {}
    };

    // Versions to make launchable: plain ones, and each instance's (loader profiles included).
    let mut targets: Vec<String> = versions.to_vec();
    for id in instances {
        check_name(id)?;
        let i = crate::instances::get(paths, id)?;
        targets.push(i.version_id.clone());
        walk(&crate::instances::dir(paths, id)?, &format!("launcher/instances/{id}"), &["logs", "crash-reports", ".cache"], &mut items);
    }

    // Local files only: no manifest means nothing is fetched.
    let offline = Downloader::new(reqwest::Client::new(), 1);
    for id in &targets {
        check_name(id)?;
        let v = manifest::load_version(&offline, paths, None, id)
            .await
            .map_err(|_| Error::msg(format!("Minecraft {id} isn’t fully downloaded here. Play it once, then export.")))?;
        // The version files of the whole inheritsFrom chain.
        let mut next = Some(id.clone());
        while let Some(cur) = next.take() {
            add(&mut items, paths.version_json(&cur), &mut missing);
            next = manifest::read_json::<serde_json::Value>(&paths.version_json(&cur))
                .ok()
                .and_then(|j| j["inheritsFrom"].as_str().map(String::from));
        }
        add(&mut items, paths.version_jar(v.jar_id()), &mut missing);
        // Libraries for Apple silicon and Intel Java alike, so it runs on either Mac.
        for arch in [Arch::Arm64, Arch::X86_64] {
            let libs = resolve_libraries(&v, &paths.libraries, &RuleEnv::new(arch), true);
            for p in libs.classpath.into_iter().chain(libs.natives.into_iter().map(|n| n.path)) {
                if arch == Arch::X86_64 && !p.is_file() {
                    continue; // Intel-only files are a bonus, not a requirement.
                }
                add(&mut items, p, &mut missing);
            }
        }
        if let Some(idx) = &v.asset_index {
            let file = paths.assets.join("indexes").join(format!("{}.json", idx.id));
            if let Ok(index) = manifest::read_json::<AssetIndex>(&file) {
                for o in index.objects.values() {
                    add(&mut items, paths.assets.join("objects").join(&o.hash[..2]).join(&o.hash), &mut missing);
                }
            }
            add(&mut items, file, &mut missing);
        }
        if let Some(lc) = v.logging.as_ref().and_then(|l| l.client.as_ref()) {
            add(&mut items, paths.assets.join("log_configs").join(&lc.file.id), &mut missing);
        }
    }
    // The version list, so Versions and Play work offline too.
    add(&mut items, paths.manifest_cache.clone(), &mut 0);

    for name in java {
        check_name(name)?;
        let dir = java_root().join(name);
        if !dir.join("Contents/Home/bin/java").is_file() {
            return Err(Error::msg(format!("Java {name} isn’t downloaded here")));
        }
        walk(&dir, &format!("java/{name}"), &[], &mut items);
    }
    for id in servers {
        check_name(id)?;
        let dir = kits_root().join(id);
        if !dir.join("kit.json").is_file() {
            return Err(Error::msg(format!("There are no saved server files for {id}")));
        }
        walk(&dir, &format!("server-kits/{id}"), &[], &mut items);
    }

    let mut seen = HashSet::new();
    items.retain(|i| seen.insert(i.name.clone()));
    Ok((items, missing))
}

pub async fn plan(paths: &Paths, versions: &[String], instances: &[String], java: &[String], servers: &[String]) -> Result<BundlePlan> {
    let (items, missing) = collect(paths, versions, instances, java, servers).await?;
    let bytes = items.iter().filter_map(|i| i.source.symlink_metadata().ok()).map(|m| m.len()).sum();
    Ok(BundlePlan { files: items.len(), bytes, missing })
}

pub async fn export(paths: &Paths, dest: &Path, versions: &[String], instances: &[String], java: &[String], servers: &[String], report: impl Fn(BundleProgress) + Send + 'static) -> Result<BundlePlan> {
    let (items, missing) = collect(paths, versions, instances, java, servers).await?;
    let info = BundleInfo {
        format: 1,
        created_at: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
        versions: versions.to_vec(),
        instances: instances.to_vec(),
        java: java.to_vec(),
        servers: servers.to_vec(),
    };
    let dest = dest.to_path_buf();
    tokio::task::spawn_blocking(move || write_archive(&dest, &info, &items, missing, report))
        .await
        .map_err(|e| Error::msg(e.to_string()))?
}

fn write_archive(dest: &Path, info: &BundleInfo, items: &[Item], missing: usize, report: impl Fn(BundleProgress)) -> Result<BundlePlan> {
    let total: u64 = items.iter().filter_map(|i| i.source.symlink_metadata().ok()).map(|m| m.len()).sum();
    let part = dest.with_extension("multisurf.part");
    let result: Result<()> = (|| {
        let mut zip = zip::ZipWriter::new(std::io::BufWriter::new(std::fs::File::create(&part)?));
        // Jars, sounds and textures are compressed already; storing keeps it fast.
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored).large_file(true);
        zip.start_file(INDEX, SimpleFileOptions::default())?;
        zip.write_all(&serde_json::to_vec_pretty(info)?)?;
        let mut done = 0u64;
        let mut last = std::time::Instant::now();
        let mut buf = vec![0u8; 1 << 20];
        for item in items {
            let meta = item.source.symlink_metadata()?;
            if meta.file_type().is_symlink() {
                let target = std::fs::read_link(&item.source)?;
                zip.add_symlink(&item.name, target.to_string_lossy(), stored)?;
                continue;
            }
            zip.start_file(&item.name, stored.unix_permissions(meta.permissions().mode() & 0o777))?;
            let mut f = std::fs::File::open(&item.source)?;
            loop {
                let n = f.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                zip.write_all(&buf[..n])?;
                done += n as u64;
            }
            if last.elapsed().as_millis() > 150 {
                last = std::time::Instant::now();
                report(BundleProgress { label: "Packing".into(), done, total, finished: false });
            }
        }
        zip.finish()?.flush()?;
        Ok(())
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    std::fs::rename(&part, dest)?;
    report(BundleProgress { label: "Done".into(), done: total, total, finished: true });
    Ok(BundlePlan { files: items.len(), bytes: total, missing })
}

/// `a/b/../c` inside `base`, never outside it.
fn inside(base: &Path, rel: &str) -> Option<PathBuf> {
    crate::instances::safe_relative(rel).map(|r| base.join(r))
}

/// A link's target, accepted only if it resolves inside `root`.
fn safe_link(root: &Path, link: &Path, target: &str) -> bool {
    let t = Path::new(target);
    if t.is_absolute() {
        return false;
    }
    let mut out = link.parent().unwrap_or(root).to_path_buf();
    for c in t.components() {
        match c {
            Component::Normal(s) => out.push(s),
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            _ => return false,
        }
    }
    out.starts_with(root)
}

pub async fn import(paths: &Paths, file: &Path, report: impl Fn(BundleProgress) + Send + 'static) -> Result<BundleInfo> {
    let (file, launcher_root, java, kits) = (file.to_path_buf(), paths.root.clone(), java_root(), kits_root());
    tokio::task::spawn_blocking(move || read_archive(&file, &launcher_root, &java, &kits, report))
        .await
        .map_err(|e| Error::msg(e.to_string()))?
}

fn read_archive(file: &Path, launcher_root: &Path, java: &Path, kits: &Path, report: impl Fn(BundleProgress)) -> Result<BundleInfo> {
    let mut zip = zip::ZipArchive::new(std::io::BufReader::new(std::fs::File::open(file)?))?;
    let info: BundleInfo = {
        let mut entry = zip.by_name(INDEX).map_err(|_| Error::msg("This isn’t a Multisurf export"))?;
        let mut s = String::new();
        entry.read_to_string(&mut s)?;
        serde_json::from_str(&s)?
    };
    if info.format != 1 {
        return Err(Error::msg("This export is from a newer Multisurf. Update first."));
    }
    let total: u64 = (0..zip.len()).filter_map(|i| zip.by_index_raw(i).ok().map(|e| e.size())).sum();
    let mut done = 0u64;
    let mut last = std::time::Instant::now();
    let mut links: BTreeMap<PathBuf, (PathBuf, String)> = BTreeMap::new();
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i)?;
        let name = entry.name()?.into_owned();
        if name == INDEX || entry.is_dir() {
            continue;
        }
        let (root, rest) = match name.split_once('/') {
            Some(("launcher", rest)) => (launcher_root, rest),
            Some(("java", rest)) => (java, rest),
            Some(("server-kits", rest)) => (kits, rest),
            _ => continue, // Anything else isn't ours to write.
        };
        let Some(dest) = inside(root, rest) else { continue };
        if entry.is_symlink() {
            let mut target = String::new();
            entry.read_to_string(&mut target)?;
            links.insert(dest, (root.to_path_buf(), target));
            continue;
        }
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let tmp = dest.with_file_name(format!(".{}.import", dest.file_name().unwrap().to_string_lossy()));
        {
            let mut out = std::fs::File::create(&tmp)?;
            std::io::copy(&mut entry, &mut out)?;
        }
        let mode = entry.unix_mode().map(|m| m & 0o777).unwrap_or(0o644);
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(mode))?;
        std::fs::rename(&tmp, &dest)?;
        done += entry.size();
        if last.elapsed().as_millis() > 150 {
            last = std::time::Instant::now();
            report(BundleProgress { label: "Unpacking".into(), done, total, finished: false });
        }
    }
    // Links last, once what they point at exists; only ones that stay inside.
    for (link, (root, target)) in links {
        if !safe_link(&root, &link, &target) {
            continue;
        }
        if let Some(parent) = link.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let _ = std::fs::remove_file(&link);
        std::os::unix::fs::symlink(&target, &link)?;
    }
    report(BundleProgress { label: "Done".into(), done: total, total, finished: true });
    Ok(info)
}

// ───────────────────────────── commands ─────────────────────────────

#[tauri::command]
pub fn bundle_options(state: State<'_, AppState>) -> BundleOptions {
    options(&state.paths)
}

#[tauri::command]
pub async fn bundle_plan(state: State<'_, AppState>, versions: Vec<String>, instances: Vec<String>, java: Vec<String>, servers: Option<Vec<String>>) -> Result<BundlePlan> {
    plan(&state.paths, &versions, &instances, &java, &servers.unwrap_or_default()).await
}

#[tauri::command]
pub async fn export_bundle(app: AppHandle, state: State<'_, AppState>, dest: String, versions: Vec<String>, instances: Vec<String>, java: Vec<String>, servers: Option<Vec<String>>) -> Result<BundlePlan> {
    let dest = PathBuf::from(dest);
    if dest.extension().and_then(|e| e.to_str()) != Some("multisurf") {
        return Err(Error::msg("Save it as a .multisurf file"));
    }
    export(&state.paths, &dest, &versions, &instances, &java, &servers.unwrap_or_default(), move |p| {
        let _ = app.emit(EVENT_PROGRESS, p);
    })
    .await
}

#[tauri::command]
pub async fn import_bundle(app: AppHandle, state: State<'_, AppState>, file: String) -> Result<BundleInfo> {
    let emitter = app.clone();
    let info = import(&state.paths, Path::new(&file), move |p| {
        let _ = emitter.emit(EVENT_PROGRESS, p);
    })
    .await?;
    // Imported Java should show up right away.
    state.javas.lock().await.take();
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_stay_inside() {
        let root = Path::new("/data/java");
        assert!(safe_link(root, &root.join("25/Contents/MacOS/libjli.dylib"), "../Home/lib/libjli.dylib"));
        assert!(!safe_link(root, &root.join("25/x"), "../../../etc/passwd"));
        assert!(!safe_link(root, &root.join("25/x"), "/etc/passwd"));
    }

    #[test]
    fn server_kits_round_trip() {
        let tmp = std::env::temp_dir().join(format!("multisurf-kit-{}", std::process::id()));
        let src = tmp.join("src/paper-1.21.4");
        std::fs::create_dir_all(src.join("files/cache")).unwrap();
        std::fs::write(src.join("kit.json"), r#"{"kind":"paper","version":"1.21.4","javaMajor":21}"#).unwrap();
        std::fs::write(src.join("files/cache/mojang_1.21.4.jar"), b"jar").unwrap();
        let mut items = Vec::new();
        walk(&src, "server-kits/paper-1.21.4", &[], &mut items);
        let info = BundleInfo { format: 1, created_at: 0, versions: vec![], instances: vec![], java: vec![], servers: vec!["paper-1.21.4".into()] };
        let file = tmp.join("x.multisurf");
        write_archive(&file, &info, &items, 0, |_| {}).unwrap();

        let (l, j, k) = (tmp.join("out/launcher"), tmp.join("out/java"), tmp.join("out/server-kits"));
        let back = read_archive(&file, &l, &j, &k, |_| {}).unwrap();
        assert_eq!(back.servers, vec!["paper-1.21.4".to_string()]);
        assert_eq!(std::fs::read(k.join("paper-1.21.4/files/cache/mojang_1.21.4.jar")).unwrap(), b"jar");
        assert!(k.join("paper-1.21.4/kit.json").is_file());
        // Exports from 0.3.1 have no "servers" field.
        let old: BundleInfo = serde_json::from_str(r#"{"format":1,"createdAt":0,"versions":[],"instances":[],"java":[]}"#).unwrap();
        assert!(old.servers.is_empty());
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
