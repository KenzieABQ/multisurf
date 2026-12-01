//! Downloads Eclipse Temurin Java for the game, the same way the server engine does
//! (`src/main/java.ts`): from Adoptium, checked against its SHA-256, into
//! `<data>/java/<major>/`. Servers and the game share these runtimes.
//!
//! Very old Minecraft (LWJGL 2, ≤ 1.12.2) needs an Intel Java on Apple silicon, which
//! goes in `<data>/java/<major>-x64/` and runs under Rosetta 2.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

use crate::config::app_data_dir;
use crate::error::{to_hex, Error, Result};
use crate::java_detector::{self, Arch, JavaInstall};

pub const EVENT_JAVA_PROGRESS: &str = "java-progress";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JavaProgress {
    pub major: u32,
    pub x64: bool,
    pub received: u64,
    pub total: u64,
    pub done: bool,
}

#[derive(Deserialize)]
struct Asset {
    binary: Binary,
}
#[derive(Deserialize)]
struct Binary {
    package: Package,
}
#[derive(Deserialize)]
struct Package {
    name: String,
    link: String,
    checksum: String,
    size: u64,
}

fn install_dir(major: u32, x64: bool) -> PathBuf {
    app_data_dir().join("java").join(if x64 { format!("{major}-x64") } else { major.to_string() })
}

pub fn java_binary(major: u32, x64: bool) -> PathBuf {
    install_dir(major, x64).join("Contents/Home/bin/java")
}

/// Download (if needed) and verify a Temurin runtime, reporting progress as events.
pub async fn install(app: &AppHandle, http: &reqwest::Client, major: u32, x64: bool) -> Result<JavaInstall> {
    let app = app.clone();
    install_with(http, major, x64, move |p| {
        let _ = app.emit(EVENT_JAVA_PROGRESS, p);
    })
    .await
}

/// Download (if needed) and verify a Temurin runtime. `x64` picks the Intel build.
pub async fn install_with(http: &reqwest::Client, major: u32, x64: bool, on_progress: impl Fn(JavaProgress)) -> Result<JavaInstall> {
    let bin = java_binary(major, x64);
    if bin.is_file() {
        if let Some(j) = java_detector::probe(bin.clone()).await {
            return Ok(j);
        }
    }
    let arch = if x64 || Arch::host() != Arch::Arm64 { "x64" } else { "aarch64" };
    let url = format!(
        "https://api.adoptium.net/v3/assets/latest/{major}/hotspot?architecture={arch}&image_type=jre&os=mac&vendor=eclipse"
    );
    let assets: Vec<Asset> = http.get(&url).timeout(Duration::from_secs(20)).send().await?.error_for_status()?.json().await?;
    let pkg = assets
        .into_iter()
        .next()
        .map(|a| a.binary.package)
        .ok_or_else(|| Error::msg(format!("Java {major} isn’t available for this Mac.")))?;

    let java_root = app_data_dir().join("java");
    let downloads = app_data_dir().join("downloads");
    tokio::fs::create_dir_all(&downloads).await?;
    let archive = downloads.join(&pkg.name);
    let report = |received: u64, done: bool| on_progress(JavaProgress { major, x64, received, total: pkg.size, done });

    // Stream to disk while hashing.
    let mut resp = http.get(&pkg.link).send().await?.error_for_status()?;
    let mut file = tokio::fs::File::create(&archive).await?;
    let mut hasher = Sha256::new();
    let mut received = 0u64;
    let mut last = std::time::Instant::now();
    while let Some(chunk) = resp.chunk().await? {
        hasher.update(&chunk);
        file.write_all(&chunk).await?;
        received += chunk.len() as u64;
        if last.elapsed() > Duration::from_millis(100) {
            last = std::time::Instant::now();
            report(received, false);
        }
    }
    file.flush().await?;
    drop(file);
    if !to_hex(&hasher.finalize()[..]).eq_ignore_ascii_case(&pkg.checksum) {
        let _ = tokio::fs::remove_file(&archive).await;
        return Err(Error::msg("The Java download was damaged. Try again."));
    }

    let staging = java_root.join(format!(".staging-{major}{}", if x64 { "-x64" } else { "" }));
    let target = install_dir(major, x64);
    let result = unpack(&archive, &staging, &target).await;
    let _ = tokio::fs::remove_dir_all(&staging).await;
    let _ = tokio::fs::remove_file(&archive).await;
    result?;
    report(pkg.size, true);

    java_detector::probe(bin).await.ok_or_else(|| Error::msg("Java was downloaded but doesn’t run on this Mac."))
}

async fn unpack(archive: &Path, staging: &Path, target: &Path) -> Result<()> {
    let _ = tokio::fs::remove_dir_all(staging).await;
    tokio::fs::create_dir_all(staging).await?;
    let status = tokio::process::Command::new("/usr/bin/tar")
        .arg("-xzf")
        .arg(archive)
        .arg("-C")
        .arg(staging)
        .status()
        .await?;
    if !status.success() {
        return Err(Error::msg("The Java download couldn’t be unpacked."));
    }
    let mut entries = tokio::fs::read_dir(staging).await?;
    let mut top = None;
    while let Some(e) = entries.next_entry().await? {
        if !e.file_name().to_string_lossy().starts_with('.') {
            top = Some(e.path());
            break;
        }
    }
    let top = top.ok_or_else(|| Error::msg("The Java download was empty."))?;
    let _ = tokio::fs::remove_dir_all(target).await;
    tokio::fs::rename(top, target).await?;
    Ok(())
}
