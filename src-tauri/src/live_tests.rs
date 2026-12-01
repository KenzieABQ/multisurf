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
