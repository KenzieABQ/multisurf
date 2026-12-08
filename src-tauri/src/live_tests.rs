//! Tests against Mojang's live metadata. They need network access, so they are
//! ignored by default. Run them with:
//!
//! ```sh
//! cargo test -- --ignored --nocapture
//! ```

use std::path::PathBuf;

use crate::config::Paths;
use crate::downloader::Downloader;
use crate::java_detector::Arch;
use crate::launcher::{resolve_libraries, uses_lwjgl2};
use crate::manifest::{self, RuleEnv};

fn temp_paths(name: &str) -> Paths {
    let root = std::env::temp_dir().join(format!("multisurf-live-{name}-{}", std::process::id()));
    Paths::at(root).unwrap()
}

fn file_names(paths: &[PathBuf]) -> Vec<String> {
    paths
        .iter()
        .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
        .collect()
}

#[tokio::test]
#[ignore = "needs network"]
async fn resolves_real_versions_for_apple_silicon() {
    let paths = temp_paths("resolve");
    let http = Downloader::http_client();
    let dl = Downloader::new(http.clone(), 32);
    let (m, _) = manifest::load_manifest(&http, &paths, true).await.unwrap();
    let arm = RuleEnv::new(Arch::Arm64);

    // Newest release: natives ship on the classpath; only the arm64 slices are taken.
    let latest = manifest::load_version(&dl, &paths, Some(&m), &m.latest.release).await.unwrap();
    let libs = resolve_libraries(&latest, &paths.libraries, &arm, true);
    let names = file_names(&libs.classpath);
    println!("{} → Java {}, {} classpath entries", latest.id, latest.required_java(), names.len());
    assert!(!uses_lwjgl2(&latest));
    assert!(libs.natives.is_empty());
    assert!(names.iter().any(|n| n.contains("lwjgl") && n.ends_with("natives-macos-arm64.jar")));
    assert!(!names.iter().any(|n| n.ends_with("natives-macos.jar")), "x86_64 macOS natives should be skipped on arm64");
    assert!(!names.iter().any(|n| n.contains("natives-linux") || n.contains("natives-windows")));

    // 1.16.5: LWJGL 3.2.1 gets swapped for 3.3.1 + arm64 natives.
    let v1165 = manifest::load_version(&dl, &paths, Some(&m), "1.16.5").await.unwrap();
    let libs = resolve_libraries(&v1165, &paths.libraries, &arm, true);
    let names = file_names(&libs.classpath);
    assert!(libs.patched_lwjgl);
    assert!(libs.natives.is_empty());
    assert!(names.contains(&"lwjgl-glfw-3.3.1-natives-macos-arm64.jar".to_string()));
    assert!(names.contains(&"java-objc-bridge-1.1.jar".to_string()));
    assert!(!names.iter().any(|n| n.contains("3.2.1")));

    // Actually download those libraries: proves every hard-coded SHA-1/size in the
    // arm64 patch table matches what libraries.minecraft.net serves.
    let lwjgl_tasks: Vec<_> = libs
        .tasks
        .iter()
        .filter(|t| t.url.contains("/3.3.1/") || t.url.contains("java-objc-bridge"))
        .cloned()
        .collect();
    assert_eq!(lwjgl_tasks.len(), 15);
    let p = dl.run("libraries", lwjgl_tasks.clone(), |_| {}).await.unwrap();
    assert_eq!(p.done, 15);
    // Second run hits the SHA-1 fast path: nothing re-downloaded.
    let p = dl.run("libraries", lwjgl_tasks, |_| {}).await.unwrap();
    assert_eq!(p.downloaded, 0);

    // 1.12.2: LWJGL 2 → needs an x86_64 JVM; on that JVM, legacy natives are extracted.
    let v1122 = manifest::load_version(&dl, &paths, Some(&m), "1.12.2").await.unwrap();
    assert!(uses_lwjgl2(&v1122));
    let libs = resolve_libraries(&v1122, &paths.libraries, &RuleEnv::new(Arch::X86_64), true);
    let natives = file_names(&libs.natives.iter().map(|n| n.path.clone()).collect::<Vec<_>>());
    println!("1.12.2 natives: {natives:?}");
    assert!(natives.iter().any(|n| n.starts_with("lwjgl-platform") && n.contains("natives-osx")));

    let _ = std::fs::remove_dir_all(&paths.root);
}

#[tokio::test]
#[ignore = "needs network"]
async fn downloads_temurin_for_the_game() {
    let root = std::env::temp_dir().join(format!("multisurf-java-{}", std::process::id()));
    std::env::set_var("MULTISURF_DATA", &root);
    let http = Downloader::http_client();
    let seen = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let s = seen.clone();
    let java = crate::java_install::install_with(&http, 25, false, move |p| {
        if p.done {
            s.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    })
    .await
    .unwrap();
    println!("installed {} {:?} at {}", java.version, java.arch, java.path);
    assert_eq!(java.major, 25);
    assert_eq!(java.arch, Arch::host());
    assert!(seen.load(std::sync::atomic::Ordering::SeqCst));
    assert!(root.join("java/25/Contents/Home/bin/java").is_file());
    // A second call finds it instead of downloading again.
    let again = crate::java_install::install_with(&http, 25, false, |_| panic!("downloaded twice")).await.unwrap();
    assert_eq!(again.path, java.path);
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
#[ignore = "needs network"]
async fn installs_a_fabric_modpack_and_content() {
    use crate::content::{self, Kind};
    use crate::launcher::resolve_libraries;
    let paths = temp_paths("modpack");
    let http = Downloader::http_client();
    let dl = Downloader::new(http.clone(), 32);

    // The most downloaded modpack Multisurf can install (Fabric or Quilt).
    let found = crate::modrinth::search(&http, "", "modpack", None, &["fabric", "quilt"], 0).await.unwrap();
    let pack = &found.hits[0];
    println!("modpack: {} ({}), {} results", pack.title, pack.project_id, found.total_hits);
    let steps = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let s = steps.clone();
    let instance = crate::instances::install_modpack(&paths, &http, &dl, &pack.project_id, None, move |label, _| {
        let mut v = s.lock().unwrap();
        if v.last() != Some(&label) {
            v.push(label);
        }
    })
    .await
    .unwrap();
    println!("steps: {:?}", steps.lock().unwrap());
    println!("instance: {} · {} {} → {}", instance.name, instance.loader, instance.minecraft, instance.version_id);
    assert!(matches!(instance.loader.as_str(), "fabric" | "quilt"));
    let game = std::path::PathBuf::from(&instance.game_dir);
    let mods = content::list(&game, Kind::Mods);
    println!("{} mods, e.g. {:?}", mods.len(), mods.iter().take(4).map(|m| (&m.name, &m.version)).collect::<Vec<_>>());
    assert!(!mods.is_empty());
    assert!(mods.iter().any(|m| m.version.is_some()), "mod metadata was read");

    // The launcher resolves the loader profile on top of vanilla, as Play would.
    let (m, _) = manifest::load_manifest(&http, &paths, true).await.unwrap();
    let v = manifest::load_version(&dl, &paths, Some(&m), &instance.version_id).await.unwrap();
    let libs = resolve_libraries(&v, &paths.libraries, &RuleEnv::new(Arch::host()), true);
    let names = file_names(&libs.classpath);
    println!("main class {:?}, {} classpath entries", v.main_class, names.len());
    assert!(v.main_class.as_deref().unwrap_or_default().contains("knot"), "loader main class");
    assert!(names.iter().any(|n| n.contains("fabric-loader") || n.contains("quilt-loader")));
    assert!(v.asset_index.is_some(), "inherited from vanilla");

    // Adding a resource pack and a mod from Modrinth.
    let packs = content::install_from_modrinth(&http, &dl, &game, Kind::ResourcePacks, "fresh-animations", &instance.minecraft, &instance.loader).await;
    println!("resource pack: {packs:?}");
    let more = content::install_from_modrinth(&http, &dl, &game, Kind::Mods, "appleskin", &instance.minecraft, &instance.loader).await;
    println!("mod: {more:?}");
    let more = more.unwrap();
    assert!(!more.iter().any(|f| f.starts_with("fabric-api")), "Fabric API is in the pack already");
    let again = content::install_from_modrinth(&http, &dl, &game, Kind::Mods, "appleskin", &instance.minecraft, &instance.loader).await;
    println!("again: {again:?}");
    assert!(again.is_err());
    let packs_listed = content::list(&game, Kind::ResourcePacks);
    println!("resource packs listed: {:?}", packs_listed.iter().map(|p| (&p.name, p.icon.is_some())).collect::<Vec<_>>());
    let _ = std::fs::remove_dir_all(&paths.root);
}

/// Everything prepare_and_spawn would make sure is on disk for `v` (Apple silicon).
async fn launch_tasks(dl: &Downloader, paths: &crate::config::Paths, v: &manifest::VersionJson) -> Vec<crate::downloader::DownloadTask> {
    use crate::downloader::DownloadTask;
    let libs = crate::launcher::resolve_libraries(v, &paths.libraries, &RuleEnv::new(Arch::Arm64), true);
    let mut tasks = libs.tasks;
    if let Some(c) = v.downloads.as_ref().and_then(|d| d.client.as_ref()) {
        tasks.push(DownloadTask { url: c.url.clone(), path: paths.version_jar(v.jar_id()), sha1: c.sha1.clone(), size: c.size });
    }
    if let Some(idx) = &v.asset_index {
        let index_path = paths.assets.join("indexes").join(format!("{}.json", idx.id));
        let t = DownloadTask { url: idx.url.clone(), path: index_path.clone(), sha1: Some(idx.sha1.clone()), size: Some(idx.size) };
        dl.fetch_one(&t).await.unwrap();
        tasks.push(t);
        let index: manifest::AssetIndex = manifest::read_json(&index_path).unwrap();
        for o in index.objects.values() {
            tasks.push(DownloadTask {
                url: format!("https://resources.download.minecraft.net/{}/{}", &o.hash[..2], o.hash),
                path: paths.assets.join("objects").join(&o.hash[..2]).join(&o.hash),
                sha1: Some(o.hash.clone()),
                size: Some(o.size),
            });
        }
    }
    tasks
}

#[tokio::test]
#[ignore = "needs network"]
async fn export_then_import_launches_offline() {
    use std::os::unix::fs::PermissionsExt;
    let base = std::env::temp_dir().join(format!("multisurf-bundle-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let (a, b) = (base.join("mac-a"), base.join("mac-b"));

    // ── Mac A: a real downloaded version, an instance and a Java runtime ──
    std::env::set_var("MULTISURF_DATA", &a);
    let pa = crate::config::Paths::at(a.join("launcher")).unwrap();
    let http = Downloader::http_client();
    let dl = Downloader::new(http.clone(), 32);
    let (m, _) = manifest::load_manifest(&http, &pa, true).await.unwrap();
    let id = "b1.7.3";
    let v = manifest::load_version(&dl, &pa, Some(&m), id).await.unwrap();
    let tasks = launch_tasks(&dl, &pa, &v).await;
    let got = dl.run("files", tasks, |_| {}).await.unwrap();
    println!("Mac A downloaded {} files ({} MB)", got.downloaded, got.bytes / 1_048_576);

    let inst = a.join("launcher/instances/beta-fun-0001");
    std::fs::create_dir_all(inst.join("minecraft/saves/World1")).unwrap();
    std::fs::write(inst.join("minecraft/saves/World1/level.dat"), b"world").unwrap();
    std::fs::write(inst.join("minecraft/options.txt"), b"fov:0.5").unwrap();
    std::fs::write(
        inst.join("instance.json"),
        serde_json::to_vec(&serde_json::json!({"id":"beta-fun-0001","name":"Beta fun","minecraft":id,"loader":"vanilla","loaderVersion":null,"versionId":id,"iconUrl":null,"modpack":null,"createdAt":0,"lastPlayed":null})).unwrap(),
    )
    .unwrap();
    let jhome = a.join("java/25/Contents/Home");
    std::fs::create_dir_all(jhome.join("bin")).unwrap();
    std::fs::create_dir_all(jhome.join("lib")).unwrap();
    std::fs::create_dir_all(a.join("java/25/Contents/MacOS")).unwrap();
    std::fs::write(jhome.join("bin/java"), b"#!/bin/sh\necho java\n").unwrap();
    std::fs::set_permissions(jhome.join("bin/java"), std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::write(jhome.join("lib/libjli.dylib"), b"lib").unwrap();
    std::os::unix::fs::symlink("../Home/lib/libjli.dylib", a.join("java/25/Contents/MacOS/libjli.dylib")).unwrap();

    let plan = crate::bundle::plan(&pa, &[id.to_string()], &["beta-fun-0001".into()], &["25".into()], &[]).await.unwrap();
    println!("plan: {} files, {} MB, {} missing", plan.files, plan.bytes / 1_048_576, plan.missing);
    assert_eq!(plan.missing, 0);
    let file = base.join("beta.multisurf");
    crate::bundle::export(&pa, &file, &[id.to_string()], &["beta-fun-0001".into()], &["25".into()], &[], |_| {}).await.unwrap();
    println!("export: {} MB", std::fs::metadata(&file).unwrap().len() / 1_048_576);

    // ── Mac B: empty, then import ──
    std::env::set_var("MULTISURF_DATA", &b);
    let pb = crate::config::Paths::at(b.join("launcher")).unwrap();
    let info = crate::bundle::import(&pb, &file, |_| {}).await.unwrap();
    assert_eq!(info.versions, vec![id.to_string()]);

    // With no network at all, every file is already there and passes its SHA-1.
    let offline = reqwest::Client::builder().proxy(reqwest::Proxy::all("http://127.0.0.1:9").unwrap()).build().unwrap();
    let (mb, from_cache) = manifest::load_manifest(&offline, &pb, true).await.unwrap();
    assert!(from_cache, "the version list came from the imported cache");
    let dlb = Downloader::new(offline, 32);
    let vb = manifest::load_version(&dlb, &pb, Some(&mb), id).await.unwrap();
    let tb = launch_tasks(&dlb, &pb, &vb).await;
    let n = tb.len();
    let res = dlb.run("files", tb, |_| {}).await.unwrap();
    println!("Mac B offline: {n} files checked, {} downloaded", res.downloaded);
    assert_eq!(res.downloaded, 0);

    assert_eq!(std::fs::read(b.join("launcher/instances/beta-fun-0001/minecraft/options.txt")).unwrap(), b"fov:0.5");
    assert_eq!(crate::instances::list(&pb).len(), 1);
    let java = b.join("java/25/Contents/Home/bin/java");
    assert_eq!(std::fs::metadata(&java).unwrap().permissions().mode() & 0o777, 0o755);
    let link = b.join("java/25/Contents/MacOS/libjli.dylib");
    assert!(link.symlink_metadata().unwrap().file_type().is_symlink());
    assert_eq!(std::fs::read(&link).unwrap(), b"lib");
    let _ = std::fs::remove_dir_all(&base);
}

/// A blocked official site: the logging config still arrives, from the mirror, with its
/// SHA-1 checked. `cargo test -- --ignored falls_back_to_the_mirror`
#[tokio::test]
#[ignore = "needs network"]
async fn falls_back_to_the_mirror() {
    let http = Downloader::http_client();
    let paths = temp_paths("mirror");
    let (m, _) = manifest::load_manifest(&http, &paths, true).await.unwrap();
    let dl = Downloader::new(http.clone(), 8);
    let v = manifest::load_version(&dl, &paths, Some(&m), &m.latest.release).await.unwrap();
    let lc = v.logging.as_ref().and_then(|l| l.client.as_ref()).expect("a logging config");
    // Pretend the school network blocks Mojang: the mirror goes first.
    crate::mirrors::note_failure(&lc.file.url);
    let task = crate::downloader::DownloadTask {
        url: lc.file.url.clone(),
        path: paths.assets.join("log_configs").join(&lc.file.id),
        sha1: Some(lc.file.sha1.clone()),
        size: Some(lc.file.size),
    };
    assert!(dl.fetch_one(&task).await.unwrap().is_some());
    assert_eq!(crate::downloader::sha1_file(&task.path).unwrap(), lc.file.sha1);
}

#[tokio::test]
#[ignore = "needs network"]
async fn installs_forge_and_neoforge_clients() {
    let paths = temp_paths("forge");
    let http = Downloader::http_client();
    let dl = Downloader::new(http.clone(), 32);
    let (m, _) = manifest::load_manifest(&http, &paths, true).await.unwrap();
    for (loader, minecraft) in [("forge", "1.20.1"), ("neoforge", "1.21.1")] {
        let builds = crate::forge::builds(&http, loader, minecraft).await.unwrap();
        println!("{loader} {minecraft}: {} builds, first {:?}", builds.len(), builds.first().map(|b| (&b.version, b.recommended)));
        assert!(!builds.is_empty());
        let last = std::sync::Mutex::new(String::new());
        let (id, version) = crate::forge::install(&paths, &http, loader, minecraft, None, &|line| {
            let mut l = last.lock().unwrap();
            if *l != line {
                println!("  {line}");
                *l = line;
            }
        })
        .await
        .unwrap();
        println!("{loader}: {id} ({version})");
        let v = manifest::load_version(&dl, &paths, Some(&m), &id).await.unwrap();
        println!("main class {:?}, jar {}", v.main_class, v.jar_id());
        let libs = resolve_libraries(&v, &paths.libraries, &RuleEnv::new(Arch::host()), true);
        for t in &libs.tasks {
            if t.url.is_empty() {
                assert!(t.path.is_file(), "installer should have made {}", t.path.display());
            }
        }
        dl.run("libraries", libs.tasks, |_| {}).await.unwrap();
        assert!(paths.version_jar(v.jar_id()).is_file() || v.downloads.is_some());
    }
    let _ = std::fs::remove_dir_all(&paths.root);
}

#[tokio::test]
#[ignore = "needs network"]
async fn curseforge_search_details_install() {
    use crate::content::Kind;
    let http = Downloader::http_client();
    let dl = Downloader::new(http.clone(), 16);
    let found = crate::curseforge::search(&http, "jei", "mod", Some("1.20.1"), Some("forge"), 0).await.unwrap();
    println!("{} hits: {:?}", found.total_hits, found.hits.iter().take(3).map(|h| (&h.title, &h.project_id)).collect::<Vec<_>>());
    let jei = found.hits.iter().find(|h| h.slug == "jei").expect("JEI");
    let d = crate::curseforge::details(&http, &jei.project_id).await.unwrap();
    println!("{}: {} versions, loaders {:?}, recent {:?}", d.title, d.game_versions.len(), d.loaders, d.recent_versions.first().map(|v| &v.name));
    let shaders = crate::curseforge::search(&http, "", "shader", None, None, 0).await.unwrap();
    println!("shaders: {:?}", shaders.hits.iter().take(3).map(|h| &h.title).collect::<Vec<_>>());
    let game = std::env::temp_dir().join(format!("multisurf-cf-{}", std::process::id()));
    let got = crate::curseforge::install(&http, &dl, &game, Kind::Mods, &jei.project_id, "1.20.1", "forge").await.unwrap();
    println!("installed {got:?}");
    assert!(got.iter().any(|f| f.ends_with(".jar")));
    let pack = crate::curseforge::search(&http, "faithful", "resourcepack", Some("1.20.1"), None, 0).await.unwrap();
    let got = crate::curseforge::install(&http, &dl, &game, Kind::ResourcePacks, &pack.hits[0].project_id, "1.20.1", "vanilla").await;
    println!("pack {}: {got:?}", pack.hits[0].title);
    let _ = std::fs::remove_dir_all(&game);
}
