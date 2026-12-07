//! Host side of the server engine (see engine/PROTOCOL.md).
//!
//! The engine is Multisurf's server code running as a separate process. The app
//! starts it on first use, forwards `engine_call`s to it as JSON lines on stdin,
//! relays its events to the webview, and answers the few requests only the app can
//! (native file dialogs). The protocol is deliberately process-agnostic so the Node
//! engine can later be replaced by a Rust one without touching the UI.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};
use tokio::sync::oneshot;

use crate::config::LAUNCHER_VERSION;

pub const EVENT: &str = "engine-event";
pub const EVENT_EXIT: &str = "engine-exit";

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

pub struct EngineHost {
    data_dir: PathBuf,
    stdin: tokio::sync::Mutex<Option<Arc<tokio::sync::Mutex<ChildStdin>>>>,
    pending: Pending,
    next_id: Arc<AtomicU64>,
    /// Last known summary of every server (from `servers:list` and `servers:update`), so
    /// the quit guard and the menu bar icon can answer without asking the engine.
    summaries: Arc<Mutex<BTreeMap<String, Value>>>,
}

#[derive(Clone, Serialize)]
pub struct EngineEvent {
    pub channel: String,
    pub args: Value,
    /// The paired Mac it came from (remote/), or null for this Mac's engine.
    pub target: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub running: bool,
    pub has_servers: bool,
    pub data_dir: String,
}

impl EngineHost {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            stdin: tokio::sync::Mutex::new(None),
            pending: Arc::new(Mutex::new(HashMap::new())),
            next_id: Arc::new(AtomicU64::new(1)),
            summaries: Arc::new(Mutex::new(BTreeMap::new())),
        }
    }


    /// True if any server has been created, without starting the engine.
    pub fn has_servers(&self) -> bool {
        std::fs::read_dir(self.data_dir.join("servers"))
            .map(|rd| rd.filter_map(|e| e.ok()).any(|e| e.path().is_dir()))
            .unwrap_or(false)
    }

    pub async fn status(&self) -> EngineStatus {
        EngineStatus {
            running: self.stdin.lock().await.is_some(),
            has_servers: self.has_servers(),
            data_dir: self.data_dir.to_string_lossy().into_owned(),
        }
    }

    /// Whether a server is running or on its way up or down, so quitting needs care.
    pub fn servers_busy(&self) -> bool {
        self.summaries
            .lock()
            .map(|s| {
                s.values()
                    .any(|v| matches!(v["state"]["status"].as_str(), Some("running" | "starting" | "stopping" | "installing")))
            })
            .unwrap_or(false)
    }

    /// Every server's last known summary, by id.
    pub fn summaries(&self) -> BTreeMap<String, Value> {
        self.summaries.lock().map(|s| s.clone()).unwrap_or_default()
    }

    /// Call an engine method, starting the engine first if needed.
    pub async fn call(&self, app: &AppHandle, method: &str, args: Vec<Value>) -> Result<Value, String> {
        let stdin = self.ensure(app).await?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        let line = format!("{}\n", json!({ "id": id, "method": method, "args": args }));
        if let Err(e) = stdin.lock().await.write_all(line.as_bytes()).await {
            self.pending.lock().unwrap().remove(&id);
            return Err(format!("The server engine isn’t responding: {e}"));
        }
        rx.await.unwrap_or_else(|_| Err("The server engine stopped.".into()))
    }

    /// Ask the engine to save and stop everything, then close it. Waits up to `limit`.
    /// Like `call`, but never starts the engine just for this.
    pub async fn call_if_running(&self, app: &AppHandle, method: &str, args: Vec<Value>) -> Result<Option<Value>, String> {
        if self.stdin.lock().await.is_none() {
            return Ok(None);
        }
        self.call(app, method, args).await.map(Some)
    }

    pub async fn shutdown(&self, app: &AppHandle, limit: Duration) {
        if self.stdin.lock().await.is_none() {
            return;
        }
        let _ = tokio::time::timeout(limit, self.call(app, "engine:shutdown", vec![])).await;
        // Closing stdin makes the engine exit.
        self.stdin.lock().await.take();
    }

    async fn ensure(&self, app: &AppHandle) -> Result<Arc<tokio::sync::Mutex<ChildStdin>>, String> {
        let mut slot = self.stdin.lock().await;
        if let Some(s) = slot.as_ref() {
            return Ok(s.clone());
        }
        std::fs::create_dir_all(&self.data_dir).map_err(|e| e.to_string())?;
        let (mut cmd, packaged) = engine_command()?;
        cmd.env("MULTISURF_ENGINE_DATA", &self.data_dir)
            .env("MULTISURF_VERSION", LAUNCHER_VERSION)
            .env("MULTISURF_ENGINE_PACKAGED", if packaged { "1" } else { "0" })
            .env("MULTISURF_LOGIN_ITEM", if crate::shell::login_item_enabled(app) { "1" } else { "0" })
            .env("MULTISURF_DOWNLOAD_SOURCE", crate::mirrors::source().name())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(false);
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Couldn’t start the server engine: {e}"))?;
        let stdin = Arc::new(tokio::sync::Mutex::new(child.stdin.take().expect("piped stdin")));
        let stdout = child.stdout.take().expect("piped stdout");
        let stderr = child.stderr.take().expect("piped stderr");

        // stderr: diagnostics only.
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                eprintln!("[engine] {line}");
            }
        });

        // stdout: replies, events and requests.
        let pending = self.pending.clone();
        let summaries = self.summaries.clone();
        let next_id = self.next_id.clone();
        let reply_to = stdin.clone();
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                if let Some(channel) = msg.get("event").and_then(Value::as_str) {
                    let args = &msg["args"];
                    let mut before = None;
                    if channel == "servers:update" {
                        before = track(&summaries, &args[0]);
                    } else if channel == "servers:removed" {
                        if let Some(id) = args[0].as_str() {
                            summaries.lock().unwrap().remove(id);
                        }
                    } else if channel == "engine:ready" {
                        // Learn every server up front, for the quit guard and the menu bar.
                        // Written straight to stdin: this task is the engine's reader.
                        let (app, summaries, pending, out) = (handle.clone(), summaries.clone(), pending.clone(), reply_to.clone());
                        let id = next_id.fetch_add(1, Ordering::Relaxed);
                        tauri::async_runtime::spawn(async move {
                            let (tx, rx) = oneshot::channel();
                            pending.lock().unwrap().insert(id, tx);
                            let line = format!("{}\n", json!({ "id": id, "method": "servers:list", "args": [] }));
                            if out.lock().await.write_all(line.as_bytes()).await.is_err() {
                                return;
                            }
                            if let Ok(Ok(Value::Array(list))) = rx.await {
                                for s in &list {
                                    track(&summaries, s);
                                }
                                crate::shell::on_engine_event(&app, "servers:removed", &Value::Null, None);
                            }
                        });
                    }
                    crate::shell::on_engine_event(&handle, channel, args, before.as_deref());
                    crate::remote::publish(&handle, channel, args);
                    let _ = handle.emit(EVENT, EngineEvent { channel: channel.to_string(), args: args.clone(), target: None });
                } else if let Some(req) = msg.get("req").and_then(Value::as_u64) {
                    let (app, out) = (handle.clone(), reply_to.clone());
                    let method = msg["method"].as_str().unwrap_or_default().to_string();
                    let options = msg["args"][0].clone();
                    tauri::async_runtime::spawn(async move {
                        let result = tauri::async_runtime::spawn_blocking(move || host_request(&app, &method, &options))
                            .await
                            .unwrap_or_else(|e| Err(e.to_string()));
                        let reply = match result {
                            Ok(v) => json!({ "req": req, "result": v }),
                            Err(e) => json!({ "req": req, "error": e }),
                        };
                        let _ = out.lock().await.write_all(format!("{reply}\n").as_bytes()).await;
                    });
                } else if let Some(id) = msg.get("id").and_then(Value::as_u64) {
                    if let Some(tx) = pending.lock().unwrap().remove(&id) {
                        let _ = tx.send(match msg.get("error").and_then(Value::as_str) {
                            Some(e) => Err(e.to_string()),
                            None => Ok(msg.get("result").cloned().unwrap_or(Value::Null)),
                        });
                    }
                }
            }
            // The engine exited: fail whatever was waiting and let the next call restart it.
            for (_, tx) in pending.lock().unwrap().drain() {
                let _ = tx.send(Err("The server engine stopped.".into()));
            }
            let host = handle.state::<EngineHost>();
            host.stdin.lock().await.take();
            let _ = child.wait().await;
            let _ = handle.emit(EVENT_EXIT, ());
        });

        *slot = Some(stdin.clone());
        Ok(stdin)
    }
}

/// Stores a server's summary and returns the status it had before, if known.
fn track(summaries: &Arc<Mutex<BTreeMap<String, Value>>>, summary: &Value) -> Option<String> {
    let id = summary["config"]["id"].as_str()?;
    let previous = summaries.lock().unwrap().insert(id.to_string(), summary.clone());
    previous.and_then(|p| p["state"]["status"].as_str().map(String::from))
}

/// The bundled engine binary next to the app's executable, or `node` + the built
/// script during development.
fn engine_command() -> Result<(Command, bool), String> {
    if let Ok(cmd) = std::env::var("MULTISURF_ENGINE_CMD") {
        let mut parts = cmd.split_whitespace();
        let mut c = Command::new(parts.next().unwrap_or("node"));
        c.args(parts);
        return Ok((c, false));
    }
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)) {
        let sidecar = dir.join("multisurf-engine");
        if sidecar.is_file() {
            return Ok((Command::new(sidecar), true));
        }
    }
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../engine/dist/engine.cjs");
    if !script.is_file() {
        return Err("The server engine isn’t built. Run `npm run engine:build`.".into());
    }
    let node = ["/opt/homebrew/bin/node", "/usr/local/bin/node"]
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from("node"));
    let mut c = Command::new(node);
    c.arg(script);
    Ok((c, false))
}

/// Requests from the engine that need the app: native open and save panels, answered
/// in the shape Electron's dialog API returns so the vendored code is unchanged.
fn host_request(app: &AppHandle, method: &str, options: &Value) -> Result<Value, String> {
    let mut dialog = app.dialog().file();
    if let Some(title) = options["title"].as_str() {
        dialog = dialog.set_title(title);
    }
    if let Some(default) = options["defaultPath"].as_str() {
        let p = Path::new(default);
        if p.is_dir() {
            dialog = dialog.set_directory(p);
        } else {
            if let Some(parent) = p.parent().filter(|d| d.is_dir()) {
                dialog = dialog.set_directory(parent);
            }
            if let Some(name) = p.file_name() {
                dialog = dialog.set_file_name(name.to_string_lossy());
            }
        }
    }
    if let Some(filters) = options["filters"].as_array() {
        for f in filters {
            let exts: Vec<&str> = f["extensions"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
            if !exts.is_empty() && !exts.contains(&"*") {
                dialog = dialog.add_filter(f["name"].as_str().unwrap_or("Files"), &exts);
            }
        }
    }
    let to_path = |f: tauri_plugin_dialog::FilePath| f.into_path().map(|p| p.to_string_lossy().into_owned()).ok();

    match method {
        "dialog:open" => {
            let props: Vec<&str> = options["properties"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
            let folders = props.contains(&"openDirectory") && !props.contains(&"openFile");
            let multi = props.contains(&"multiSelections");
            let paths: Vec<String> = match (folders, multi) {
                (true, true) => dialog.blocking_pick_folders().unwrap_or_default().into_iter().filter_map(to_path).collect(),
                (true, false) => dialog.blocking_pick_folder().and_then(to_path).into_iter().collect(),
                (false, true) => dialog.blocking_pick_files().unwrap_or_default().into_iter().filter_map(to_path).collect(),
                (false, false) => dialog.blocking_pick_file().and_then(to_path).into_iter().collect(),
            };
            Ok(json!({ "canceled": paths.is_empty(), "filePaths": paths }))
        }
        "dialog:save" => {
            let path = dialog.blocking_save_file().and_then(to_path);
            Ok(json!({ "canceled": path.is_none(), "filePath": path }))
        }
        other => Err(format!("Unknown host request: {other}")),
    }
}

// ───────────────────────────── commands ─────────────────────────────

/// Calls this Mac's engine, or with `target`, a paired Mac's (see remote/).
#[tauri::command]
pub async fn engine_call(app: AppHandle, method: String, args: Vec<Value>, target: Option<String>) -> Result<Value, String> {
    match target {
        Some(target) => app.state::<crate::remote::RemoteClient>().call(&target, &method, args).await,
        None => app.state::<EngineHost>().call(&app, &method, args).await,
    }
}

#[tauri::command]
pub async fn engine_status(app: AppHandle) -> EngineStatus {
    app.state::<EngineHost>().status().await
}

/// Stop servers cleanly and quit (after the user confirmed in the UI).
#[tauri::command]
pub async fn quit_app(app: AppHandle) {
    app.state::<EngineHost>().shutdown(&app, Duration::from_secs(90)).await;
    crate::QUITTING.store(true, Ordering::SeqCst);
    app.exit(0);
}

// ───────────────────────────── multisurf:// assets ─────────────────────────────

/// Serves `multisurf://brand/<kind>`, `multisurf://skin/<player>` and
/// `multisurf://icon/<serverId>` from the engine, as Multisurf's protocol did.
pub fn serve_asset(app: AppHandle, request: tauri::http::Request<Vec<u8>>, responder: tauri::UriSchemeResponder) {
    use base64::Engine as _;
    let uri = request.uri().clone();
    tauri::async_runtime::spawn(async move {
        let (kind, name) = asset_target(uri.host(), uri.path());
        let not_found = || tauri::http::Response::builder().status(404).body(Vec::new()).unwrap();
        let image = |bytes: Vec<u8>, kind: &str| {
            tauri::http::Response::builder()
                .status(200)
                .header("Content-Type", kind)
                .header("Cache-Control", "max-age=3600")
                .header("Access-Control-Allow-Origin", "*")
                .body(bytes)
                .unwrap()
        };
        // Screenshots from a game folder, read by the app.
        if kind == "content" {
            let state = app.state::<crate::commands::AppState>();
            let response = match crate::library::content_image(&state, &name).and_then(|p| Ok(std::fs::read(p)?)) {
                Ok(data) => match crate::brand::image_type(&data) {
                    Some(t) => image(data, t),
                    None => not_found(),
                },
                Err(_) => not_found(),
            };
            return responder.respond(response);
        }
        // Official icons come from the app itself, so the engine isn't started for them.
        if kind == "brand" && crate::brand::is_brand(&name) {
            let http = app.state::<crate::commands::AppState>().http.clone();
            let response = match crate::brand::icon(&http, &name).await {
                Ok(data) => {
                    let t = crate::brand::image_type(&data).unwrap_or("image/png");
                    image(data, t)
                }
                Err(_) => not_found(),
            };
            return responder.respond(response);
        }
        // Skins too: the Play side shows them without the engine running.
        if kind == "skin" {
            let http = app.state::<crate::commands::AppState>().http.clone();
            let response = match crate::skins::skin(&http, &name).await {
                Ok(Some(data)) => image(data, "image/png"),
                _ => not_found(),
            };
            return responder.respond(response);
        }
        // A paired Mac's server icon: remote/<host fingerprint>/icon/<server id>.
        let result = if kind == "remote" {
            match name.splitn(3, '/').collect::<Vec<_>>()[..] {
                [host, kind, name] => app.state::<crate::remote::RemoteClient>().call(host, "asset:get", vec![json!(kind), json!(name)]).await,
                _ => Err("Invalid request.".into()),
            }
        } else {
            app.state::<EngineHost>().call(&app, "asset:get", vec![json!(kind), json!(name)]).await
        };
        let response = match result {
            Ok(Value::Object(o)) => {
                let bytes = o.get("base64").and_then(Value::as_str).and_then(|b| base64::engine::general_purpose::STANDARD.decode(b).ok());
                match bytes {
                    Some(bytes) => image(bytes, o.get("type").and_then(Value::as_str).unwrap_or("image/png")),
                    None => not_found(),
                }
            }
            _ => not_found(),
        };
        responder.respond(response);
    });
}

/// `multisurf://localhost/brand/fabric` (how macOS WebKit sends custom schemes) and
/// `multisurf://brand/fabric` both mean kind "brand", name "fabric".
fn asset_target(host: Option<&str>, path: &str) -> (String, String) {
    let path = path.trim_start_matches('/');
    match host {
        Some(h) if !h.is_empty() && h != "localhost" => (h.to_string(), percent_decode(path)),
        _ => {
            let (kind, name) = path.split_once('/').unwrap_or((path, ""));
            (kind.to_string(), percent_decode(name))
        }
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::percent_decode;

    #[test]
    fn reads_both_custom_scheme_forms() {
        use super::asset_target;
        let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
        assert_eq!(asset_target(Some("localhost"), "/brand/fabric"), pair("brand", "fabric"));
        assert_eq!(asset_target(Some("localhost"), "/skin/Steve%20Two"), pair("skin", "Steve Two"));
        assert_eq!(asset_target(Some("brand"), "/vanilla"), pair("brand", "vanilla"));
        assert_eq!(asset_target(None, "/icon/ab12cd34"), pair("icon", "ab12cd34"));
    }

    #[test]
    fn decodes_player_names() {
        assert_eq!(percent_decode("Steve"), "Steve");
        assert_eq!(percent_decode("a%20b"), "a b");
        assert_eq!(percent_decode("100%"), "100%");
    }
}
