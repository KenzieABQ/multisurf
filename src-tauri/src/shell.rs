//! The Mac-side parts Multisurf 0.1 had in Electron: the menu bar icon, notifications
//! when a server is ready or stops unexpectedly, and open at login. They're driven by
//! the engine's events (see engine.rs) and act through the engine.

use std::collections::BTreeMap;

use serde_json::{json, Value};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

use crate::engine::EngineHost;

const TRAY: &str = "servers";
/// Asks the interface to show one server.
pub const EVENT_SHOW_SERVER: &str = "show-server";

/// Brings the window back (it hides while servers run) and focuses it.
pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Called for every engine event, with the server's previous status for updates.
pub fn on_engine_event(app: &AppHandle, channel: &str, args: &Value, before: Option<&str>) {
    match channel {
        "servers:update" => {
            notify_change(app, &args[0], before);
            refresh_tray(app);
        }
        "servers:removed" => refresh_tray(app),
        "host:tray" => set_tray_visible(app, args[0].as_bool().unwrap_or(true)),
        "host:login-item" => {
            let on = args[0].as_bool().unwrap_or(false);
            let launcher = app.autolaunch();
            let _ = if on { launcher.enable() } else { launcher.disable() };
        }
        _ => {}
    }
}

/// Whether open-at-login is on, for the engine's settings page.
pub fn login_item_enabled(app: &AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

// ───────────────────────────── notifications ─────────────────────────────

fn notify_change(app: &AppHandle, summary: &Value, before: Option<&str>) {
    let now = summary["state"]["status"].as_str().unwrap_or_default();
    if before == Some(now) || before.is_none() {
        return;
    }
    let focused = app
        .get_webview_window("main")
        .and_then(|w| Some(w.is_focused().ok()? && w.is_visible().ok()?))
        .unwrap_or(false);
    if focused {
        return;
    }
    let name = summary["config"]["name"].as_str().unwrap_or("Your server");
    let (title, body) = match (before, now) {
        (_, "crashed") => (
            format!("{name} stopped unexpectedly"),
            summary["state"]["problem"]["title"].as_str().unwrap_or("Open Multisurf to see why.").to_string(),
        ),
        (Some("starting"), "running") => (format!("{name} is ready"), "Friends can join now.".to_string()),
        _ => return,
    };
    let _ = app.notification().builder().title(title).body(body).show();
}

// ───────────────────────────── menu bar icon ─────────────────────────────

fn set_tray_visible(app: &AppHandle, visible: bool) {
    match (app.tray_by_id(TRAY), visible) {
        (None, true) => {
            let menu = match build_menu(app) {
                Ok(m) => m,
                Err(e) => return eprintln!("[tray] {e}"),
            };
            let built = TrayIconBuilder::with_id(TRAY)
                .icon_templated(cube_icon())
                .tooltip("Multisurf")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| handle_menu(app, event.id().as_ref()))
                .build(app);
            if let Err(e) = built {
                eprintln!("[tray] {e}");
            }
        }
        (Some(_), false) => {
            app.remove_tray_by_id(TRAY);
        }
        _ => refresh_tray(app),
    }
}

fn refresh_tray(app: &AppHandle) {
    if let Some(tray) = app.tray_by_id(TRAY) {
        if let Ok(menu) = build_menu(app) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

fn status_label(status: &str) -> &'static str {
    match status {
        "installing" => "Setting up",
        "starting" => "Starting",
        "running" => "Running",
        "stopping" => "Stopping",
        "crashed" => "Stopped unexpectedly",
        _ => "Stopped",
    }
}

/// Same menu as Multisurf 0.1: every server's status, with start, stop and addresses.
fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let servers: BTreeMap<String, Value> = app.state::<EngineHost>().summaries();
    let running = servers.values().filter(|s| s["state"]["status"] == "running").count();
    let menu = Menu::new(app)?;
    let header = if running > 0 { format!("{running} of {} running", servers.len()) } else { "No servers running".into() };
    menu.append(&MenuItem::new(app, header, false, None::<&str>)?)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    if servers.is_empty() {
        menu.append(&MenuItem::new(app, "No servers yet", false, None::<&str>)?)?;
    }
    for (id, s) in &servers {
        let status = s["state"]["status"].as_str().unwrap_or("stopped");
        let is_running = status == "running";
        let busy = matches!(status, "starting" | "stopping" | "installing");
        let detail = if is_running {
            format!(
                "{} of {} online",
                s["players"]["online"].as_array().map_or(0, |a| a.len()),
                s["players"]["max"].as_u64().unwrap_or(0)
            )
        } else {
            status_label(status).to_string()
        };
        let name = s["config"]["name"].as_str().unwrap_or(id);
        let sub = Submenu::new(app, format!("{}  {name}  —  {detail}", if is_running { "●" } else { "○" }), true)?;
        if is_running || busy {
            sub.append(&MenuItem::with_id(app, format!("stop:{id}"), "Stop", !busy || status == "starting", None::<&str>)?)?;
        } else {
            sub.append(&MenuItem::with_id(app, format!("start:{id}"), "Start", true, None::<&str>)?)?;
        }
        sub.append(&MenuItem::with_id(app, format!("restart:{id}"), "Restart", is_running, None::<&str>)?)?;
        sub.append(&MenuItem::with_id(app, format!("play:{id}"), "Play on This Server", true, None::<&str>)?)?;
        sub.append(&PredefinedMenuItem::separator(app)?)?;
        let tunnel = &s["config"]["tunnel"];
        if tunnel["enabled"].as_bool() == Some(true) && tunnel["address"].is_string() {
            sub.append(&MenuItem::with_id(app, format!("copy-public:{id}"), "Copy Public Address", true, None::<&str>)?)?;
        }
        sub.append(&MenuItem::with_id(app, format!("copy-lan:{id}"), "Copy Wi-Fi Address", true, None::<&str>)?)?;
        sub.append(&MenuItem::with_id(app, format!("show:{id}"), "Show in Multisurf", true, None::<&str>)?)?;
        menu.append(&sub)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, "open", "Open Multisurf", true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "quit", "Quit Multisurf", true, None::<&str>)?)?;
    Ok(menu)
}

fn handle_menu(app: &AppHandle, id: &str) {
    let app = app.clone();
    match id {
        "open" => return show_main(&app),
        "quit" => {
            if app.state::<EngineHost>().servers_busy() {
                show_main(&app);
                let _ = app.emit(crate::EVENT_CONFIRM_QUIT, ());
            } else {
                app.exit(0);
            }
            return;
        }
        _ => {}
    }
    let Some((action, server)) = id.split_once(':') else { return };
    let (action, server) = (action.to_string(), server.to_string());
    tauri::async_runtime::spawn(async move {
        let host = app.state::<EngineHost>();
        let result = match action.as_str() {
            "start" => host.call(&app, "servers:start", vec![json!(server)]).await.map(|_| ()),
            "stop" => host.call(&app, "servers:stop", vec![json!(server)]).await.map(|_| ()),
            "restart" => host.call(&app, "servers:restart", vec![json!(server)]).await.map(|_| ()),
            "show" | "play" => {
                show_main(&app);
                let _ = app.emit(EVENT_SHOW_SERVER, json!({ "id": server, "play": action == "play" }));
                Ok(())
            }
            "copy-public" => {
                let address = host.summaries().get(&server).and_then(|s| s["config"]["tunnel"]["address"].as_str().map(String::from));
                address.map(|a| copy(&a)).ok_or_else(|| "No public address".to_string())
            }
            "copy-lan" => match host.call(&app, "system:info", vec![]).await {
                Ok(info) => {
                    let port = host.summaries().get(&server).and_then(|s| s["config"]["port"].as_u64()).unwrap_or(25565);
                    match info["lanAddress"].as_str() {
                        Some(lan) if port == 25565 => Ok(copy(lan)),
                        Some(lan) => Ok(copy(&format!("{lan}:{port}"))),
                        None => Err("Not connected to a network".into()),
                    }
                }
                Err(e) => Err(e),
            },
            _ => Ok(()),
        };
        if let Err(e) = result {
            eprintln!("[tray] {action}: {e}");
        }
    });
}

fn copy(text: &str) {
    use std::io::Write;
    if let Ok(mut child) = std::process::Command::new("/usr/bin/pbcopy").stdin(std::process::Stdio::piped()).spawn() {
        if let Some(stdin) = child.stdin.as_mut() {
            let _ = stdin.write_all(text.as_bytes());
        }
        let _ = child.wait();
    }
}

/// Multisurf's cube outline at 18 pt, as a template image so macOS tints it for the menu bar.
fn cube_icon() -> Image<'static> {
    const SIZE: usize = 36;
    let p = |x: f32, y: f32| (x, y);
    let (top, rt, c, lt, b, rb, lb) = (p(18., 3.), p(32., 11.), p(18., 19.), p(4., 11.), p(18., 33.), p(32., 25.), p(4., 25.));
    let segments = [(top, rt), (rt, c), (c, lt), (lt, top), (lt, lb), (lb, b), (b, rb), (rb, rt), (c, b)];
    let mut rgba = vec![0u8; SIZE * SIZE * 4];
    for y in 0..SIZE {
        for x in 0..SIZE {
            let (px, py) = (x as f32 + 0.5, y as f32 + 0.5);
            let d = segments.iter().map(|&(a, b)| distance(px, py, a, b)).fold(f32::INFINITY, f32::min);
            rgba[(y * SIZE + x) * 4 + 3] = ((2.1 - d).clamp(0.0, 1.0) * 255.0).round() as u8;
        }
    }
    Image::new_owned(rgba, SIZE as u32, SIZE as u32)
}

fn distance(px: f32, py: f32, (ax, ay): (f32, f32), (bx, by): (f32, f32)) -> f32 {
    let (dx, dy) = (bx - ax, by - ay);
    let t = (((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
    ((px - (ax + t * dx)).powi(2) + (py - (ay + t * dy)).powi(2)).sqrt()
}
