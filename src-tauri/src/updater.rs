//! Updates from GitHub Releases, through Tauri's updater: it reads
//! `releases/latest/download/latest.json`, downloads the new app for this Mac and checks
//! its signature against the public key built into the app (tauri.conf.json), so only
//! updates signed with Multisurf's key are installed.

use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

use crate::engine::EngineHost;

pub const EVENT_AVAILABLE: &str = "update-available";
pub const EVENT_PROGRESS: &str = "update-progress";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub current: String,
    pub notes: Option<String>,
    pub date: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub received: u64,
    pub total: Option<u64>,
}

async fn find(app: &AppHandle) -> Result<Option<tauri_plugin_updater::Update>, String> {
    app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| format!("Couldn’t check for updates: {e}"))
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    Ok(find(&app).await?.map(|u| UpdateInfo {
        version: u.version.clone(),
        current: u.current_version.clone(),
        notes: u.body.clone(),
        date: u.date.map(|d| d.to_string()),
    }))
}

/// Download and install the update, stop servers cleanly, then restart into it.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let update = find(&app).await?.ok_or("Multisurf is up to date")?;
    let mut received = 0u64;
    let progress = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                received += chunk as u64;
                let _ = progress.emit(EVENT_PROGRESS, UpdateProgress { received, total });
            },
            || {},
        )
        .await
        .map_err(|e| format!("The update didn’t install: {e}"))?;
    // Worlds only save on a proper stop.
    app.state::<EngineHost>().shutdown(&app, Duration::from_secs(90)).await;
    crate::QUITTING.store(true, std::sync::atomic::Ordering::SeqCst);
    app.restart();
}

/// Checks shortly after launch and then every six hours, and tells the interface.
/// Development builds don't check.
pub fn watch(app: AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(8)).await;
        loop {
            match check_update(app.clone()).await {
                Ok(Some(info)) => {
                    let _ = app.emit(EVENT_AVAILABLE, info);
                }
                Ok(None) => {}
                Err(e) => eprintln!("[updater] {e}"),
            }
            tokio::time::sleep(Duration::from_secs(6 * 60 * 60)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use base64::Engine as _;
    use serde_json::Value;

    fn text(b64: &str) -> String {
        String::from_utf8(base64::engine::general_purpose::STANDARD.decode(b64.trim()).unwrap()).unwrap()
    }

    /// Checks dist/latest.json and the update files it points to exactly as the updater
    /// will: each signature against the public key built into the app.
    #[test]
    #[ignore = "needs `npm run dist` output in dist/"]
    fn release_signatures_verify() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let conf: Value = serde_json::from_str(&std::fs::read_to_string(root.join("src-tauri/tauri.conf.json")).unwrap()).unwrap();
        let key = minisign_verify::PublicKey::decode(&text(conf["plugins"]["updater"]["pubkey"].as_str().unwrap())).unwrap();
        let latest: Value = serde_json::from_str(&std::fs::read_to_string(root.join("dist/latest.json")).unwrap()).unwrap();
        let version = latest["version"].as_str().unwrap();
        assert_eq!(version, env!("CARGO_PKG_VERSION"));
        let platforms = latest["platforms"].as_object().unwrap();
        assert!(platforms.contains_key("darwin-aarch64") && platforms.contains_key("darwin-x86_64"));
        for (platform, entry) in platforms {
            let url = entry["url"].as_str().unwrap();
            assert!(url.starts_with(&format!("https://github.com/KenzieABQ/multisurf/releases/download/v{version}/")), "{url}");
            let file = root.join("dist").join(url.rsplit('/').next().unwrap());
            let bytes = std::fs::read(&file).unwrap();
            let sig = minisign_verify::Signature::decode(&text(entry["signature"].as_str().unwrap())).unwrap();
            key.verify(&bytes, &sig, true).unwrap_or_else(|e| panic!("{platform}: {e}"));
            // A tampered file must fail.
            let mut bad = bytes.clone();
            let mid = bad.len() / 2;
            bad[mid] ^= 1;
            assert!(key.verify(&bad, &sig, true).is_err(), "{platform}: tampering wasn't caught");
            println!("{platform}: {} ({} MB) signature OK", file.display(), bytes.len() / 1_048_576);
        }
    }
}
