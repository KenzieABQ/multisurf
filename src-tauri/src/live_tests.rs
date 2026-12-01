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
