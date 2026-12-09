//! Multisurf: Minecraft servers on your Mac, and a native launcher to play on them.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod config;
mod doh;
mod downloader;
mod forge;
mod engine;
mod error;
mod brand;
mod bundle;
mod java_detector;
mod java_install;
mod content;
mod curseforge;
mod instances;
mod library;
mod modrinth;
mod launcher;
mod manifest;
mod mirrors;
mod profiles;
mod remote;
mod shell;
mod skins;
mod traffic_lights;
mod updater;

#[cfg(test)]
mod live_tests;

use std::sync::atomic::{AtomicBool, Ordering};

use commands::AppState;
use engine::EngineHost;
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

/// Set once the user has agreed to quit, so the exit isn't intercepted again.
pub static QUITTING: AtomicBool = AtomicBool::new(false);

/// Asks the interface to confirm before quitting while servers run.
pub const EVENT_CONFIRM_QUIT: &str = "confirm-quit";

fn main() {
    let paths = config::Paths::init().expect("could not create the launcher data directory");
    let engine = EngineHost::new(config::app_data_dir());
    let state = AppState::new(paths);

    let mut builder = tauri::Builder::default();
    // A second copy would fight the first over the same servers: show this one instead.
    // A test copy with its own data folder (config::app_data_dir) has servers of its own.
    if !config::test_data() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| shell::show_main(app)));
    }
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        // The window reopens where you left it. Never restored hidden: it hides while servers run.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(tauri_plugin_window_state::StateFlags::all() - tauri_plugin_window_state::StateFlags::VISIBLE)
                .build(),
        )
        .manage(state)
        .manage(engine)
        .manage(remote::RemoteHost::new())
        .manage(remote::RemoteClient::new())
        .register_asynchronous_uri_scheme_protocol("multisurf", |ctx, request, responder| {
            engine::serve_asset(ctx.app_handle().clone(), request, responder)
        })
        .setup(|app| {
            updater::watch(app.handle().clone());
            remote::start(app.handle());
            if let Some(w) = app.get_webview_window("main") {
                traffic_lights::place(&w);
            }
            // Servers set to start with the app need the engine running from the start.
            let handle = app.handle().clone();
            if handle.state::<EngineHost>().has_servers() {
                tauri::async_runtime::spawn(async move {
                    let host = handle.state::<EngineHost>();
                    if let Err(e) = host.call(&handle, "engine:hello", vec![]).await {
                        eprintln!("[engine] failed to start: {e}");
                    }
                });
            }
            Ok(())
        })
        // Closing the window keeps running servers going, as in Multisurf 0.1: the window
        // hides, and the Dock icon or the menu bar brings it back. ⌘Q asks first.
        .on_window_event(|window, event| {
            // AppKit moves the window buttons back on these; put them where the title bar is.
            if matches!(
                event,
                WindowEvent::Resized(_) | WindowEvent::Focused(_) | WindowEvent::ThemeChanged(_) | WindowEvent::ScaleFactorChanged { .. }
            ) {
                if let Some(w) = window.app_handle().get_webview_window(window.label()) {
                    traffic_lights::place(&w);
                }
            }
            if let WindowEvent::Focused(true) = event {
                updater::check_on_focus(window.app_handle());
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                // Other Macs can only reach this one while the app runs.
                if !QUITTING.load(Ordering::SeqCst) && (app.state::<EngineHost>().servers_busy() || remote::hosting(app)) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_settings,
            commands::system_info,
            commands::open_folder,
            commands::list_profiles,
            commands::create_profile,
            commands::delete_profile,
            commands::set_active_profile,
            commands::preview_offline_uuid,
            commands::list_versions,
            commands::detect_java,
            commands::probe_java,
            commands::install_java,
            library::list_instances,
            library::create_instance,
            library::loader_games,
            library::loader_builds,
            library::rename_instance,
            library::delete_instance,
            library::install_modpack,
            library::modrinth_search,
            library::modrinth_project,
            library::list_content,
            library::set_content_enabled,
            library::remove_content,
            library::add_content,
            library::open_content_folder,
            library::install_content,
            bundle::bundle_options,
            bundle::bundle_plan,
            bundle::export_bundle,
            bundle::import_bundle,
            commands::game_state,
            commands::launch_game,
            commands::stop_game,
            engine::engine_call,
            engine::engine_status,
            engine::quit_app,
            remote::commands::remote_host_status,
            remote::commands::remote_host_enable,
            remote::commands::remote_host_port,
            remote::commands::remote_host_relay,
            remote::commands::remote_invite,
            remote::commands::remote_invite_cancel,
            remote::commands::remote_device_update,
            remote::commands::remote_device_revoke,
            remote::commands::remote_hosts,
            remote::commands::remote_pair,
            remote::commands::remote_forget,
            remote::commands::remote_set_address,
            remote::commands::remote_reconnect,
            remote::commands::remote_upload,
            remote::commands::remote_download,
            updater::check_update,
            updater::install_update,
            updater::set_auto_update,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Multisurf");

    app.run(|app, event| match event {
        // ⌘Q with servers running: worlds only save on a proper stop, so ask first.
        RunEvent::ExitRequested { api, .. } => {
            if QUITTING.load(Ordering::SeqCst) {
                return;
            }
            if app.state::<EngineHost>().servers_busy() {
                api.prevent_exit();
                shell::show_main(app);
                let _ = app.emit(EVENT_CONFIRM_QUIT, ());
            }
        }
        RunEvent::Reopen { .. } => shell::show_main(app),
        // Leaving with nothing running: close the engine so it exits cleanly.
        RunEvent::Exit => {
            let handle = app.clone();
            tauri::async_runtime::block_on(async move {
                handle
                    .state::<EngineHost>()
                    .shutdown(&handle, std::time::Duration::from_secs(20))
                    .await;
            });
        }
        _ => {}
    });
}
