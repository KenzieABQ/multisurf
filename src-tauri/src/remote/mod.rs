//! Remote control: other Macs use this Mac's server pages, with a role each.
//!
//! The host Mac listens on a TCP port, and waits at Multisurf's relay for Macs that
//! can't reach that port (relay.rs). Either way the connection is TLS 1.3. Both ends
//! present self-signed certificates and pin each other's fingerprint: the client learns the host's from an
//! invite code, and the host learns the client's when that invite is redeemed. Inside
//! the TLS stream the messages are the engine protocol (engine/PROTOCOL.md) plus a hello,
//! and every call is checked against the device's role before it reaches the engine
//! (gate.rs). engine/REMOTE.md describes the protocol.

mod client;
mod discovery;
pub mod gate;
mod host;
mod identity;
mod relay;
mod tls;
mod wire;

use serde_json::Value;
use tauri::{AppHandle, Manager};

pub use client::RemoteClient;
pub use host::RemoteHost;

/// Bumped when the remote protocol changes in a way the other side must know about.
pub const PROTOCOL: u64 = 1;
pub const DEFAULT_PORT: u16 = 47615;

/// Tells the interface that the list of devices (host side) changed.
pub const EVENT_HOST: &str = "remote-host";
/// Tells the interface that a connection to another Mac changed.
pub const EVENT_HOSTS: &str = "remote-hosts";
/// Progress of a file moving to or from another Mac.
pub const EVENT_TRANSFER: &str = "remote-transfer";

/// Seconds since 1970.
pub fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Where this Mac's identity, devices and paired Macs are kept.
fn data_dir() -> std::path::PathBuf {
    crate::config::app_data_dir().join("remote")
}

/// Starts hosting if it was on, and reconnects to paired Macs.
pub fn start(app: &AppHandle) {
    app.state::<RemoteHost>().attach(app.clone());
    app.state::<RemoteClient>().attach(app.clone());
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = handle.state::<RemoteHost>().resume().await {
            eprintln!("[remote] couldn’t start hosting: {e}");
        }
    });
    app.state::<RemoteClient>().resume();
}

/// Every engine event passes through here so connected devices get the ones they may see.
pub fn publish(app: &AppHandle, channel: &str, args: &Value) {
    if let Some(host) = app.try_state::<RemoteHost>() {
        host.publish(channel, args);
    }
}

/// Whether closing the window should keep the app running, because other Macs use it.
pub fn hosting(app: &AppHandle) -> bool {
    app.try_state::<RemoteHost>().map(|h| h.enabled()).unwrap_or(false)
}

// ───────────────────────────── commands ─────────────────────────────

pub mod commands {
    use serde_json::Value;
    use tauri::{AppHandle, Manager};

    use super::client::{HostView, RemoteClient};
    use super::gate::{Access, Role};
    use super::host::{HostStatus, InviteOut, RemoteHost};

    fn access(role: Role, servers: Option<Vec<String>>) -> Result<Access, String> {
        let servers = match servers {
            Some(list) => {
                if list.iter().any(|s| !super::gate::is_server_id(s)) {
                    return Err("Invalid server.".into());
                }
                Some(list)
            }
            None => None,
        };
        Ok(Access { role, servers })
    }

    #[tauri::command]
    pub async fn remote_host_status(app: AppHandle) -> HostStatus {
        app.state::<RemoteHost>().status().await
    }

    #[tauri::command]
    pub async fn remote_host_enable(app: AppHandle, on: bool) -> Result<HostStatus, String> {
        let host = app.state::<RemoteHost>();
        host.set_enabled(on).await?;
        Ok(host.status().await)
    }

    #[tauri::command]
    pub async fn remote_host_port(app: AppHandle, port: u16) -> Result<HostStatus, String> {
        let host = app.state::<RemoteHost>();
        host.set_port(port).await?;
        Ok(host.status().await)
    }

    #[tauri::command]
    pub async fn remote_host_relay(app: AppHandle, on: bool) -> Result<HostStatus, String> {
        let host = app.state::<RemoteHost>();
        host.set_relay(on).await?;
        Ok(host.status().await)
    }

    #[tauri::command]
    pub async fn remote_invite(app: AppHandle, role: Role, servers: Option<Vec<String>>) -> Result<InviteOut, String> {
        app.state::<RemoteHost>().invite(access(role, servers)?).await
    }

    #[tauri::command]
    pub fn remote_invite_cancel(app: AppHandle, id: String) {
        app.state::<RemoteHost>().cancel_invite(&id);
    }

    #[tauri::command]
    pub fn remote_device_update(app: AppHandle, id: String, role: Role, servers: Option<Vec<String>>) -> Result<(), String> {
        app.state::<RemoteHost>().update_device(&id, access(role, servers)?)
    }

    #[tauri::command]
    pub fn remote_device_revoke(app: AppHandle, id: String) {
        app.state::<RemoteHost>().revoke_device(&id);
    }

    #[tauri::command]
    pub fn remote_hosts(app: AppHandle) -> Vec<HostView> {
        app.state::<RemoteClient>().views()
    }

    #[tauri::command]
    pub async fn remote_pair(app: AppHandle, code: String) -> Result<HostView, String> {
        RemoteClient::pair(&app, &code).await
    }

    #[tauri::command]
    pub fn remote_forget(app: AppHandle, id: String) {
        app.state::<RemoteClient>().forget(&id);
    }

    #[tauri::command]
    pub fn remote_set_address(app: AppHandle, id: String, address: Option<String>) -> Result<(), String> {
        app.state::<RemoteClient>().set_address(&id, address)
    }

    #[tauri::command]
    pub fn remote_reconnect(app: AppHandle, id: String) {
        app.state::<RemoteClient>().reconnect(&id);
    }

    /// Sends files from this Mac to a server on another Mac. `purpose` says what the
    /// host does with them: `files` (into `dir`), `addons`, `world` or `icon`.
    #[tauri::command]
    pub async fn remote_upload(
        app: AppHandle,
        target: String,
        server: String,
        purpose: String,
        dir: Option<String>,
        paths: Vec<String>,
    ) -> Result<u32, String> {
        super::client::upload(&app, &target, &server, &purpose, dir, paths).await
    }

    /// Saves something from a server on another Mac: `world`, `files` (`options.paths`)
    /// or `backup` (`options.file`). Asks where to save it. Returns false if cancelled.
    #[tauri::command]
    pub async fn remote_download(app: AppHandle, target: String, server: String, purpose: String, options: Value) -> Result<bool, String> {
        super::client::download(&app, &target, &server, &purpose, options).await
    }
}
