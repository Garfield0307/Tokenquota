#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod api;
mod floating;
mod logging;
mod native_floating;
mod notifications;
mod sidecar;
mod state;
mod system;
mod system_events;
mod tray;
mod windows;

use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use tauri::Manager;

use crate::sidecar::Sidecar;
use crate::state::AppState;

fn restart_delay_ms() -> Option<u64> {
    let args: Vec<String> = std::env::args().collect();
    let index = args.iter().position(|arg| arg == "--restart-wait")?;
    args.get(index + 1)?.parse::<u64>().ok()
}

fn main() {
    logging::install_panic_hook();
    if let Some(delay_ms) = restart_delay_ms() {
        std::thread::sleep(Duration::from_millis(delay_ms.min(5_000)));
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            windows::show_main_window(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let sidecar = Arc::new(Sidecar::new(&handle));
            app.manage(AppState::new(sidecar));
            system_events::spawn(handle.clone());
            tauri::async_runtime::spawn(async move {
                windows::startup(handle).await;
            });
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                let quitting = window
                    .app_handle()
                    .state::<AppState>()
                    .quitting
                    .load(Ordering::SeqCst);
                if !quitting {
                    api.prevent_close();
                    if window.label() == "main" {
                        windows::handle_main_close_request(window.app_handle());
                    }
                }
            }
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_) => {
                if window.label() == "main" {
                    windows::on_main_window_changed(window.app_handle(), window);
                }
            }
            tauri::WindowEvent::ScaleFactorChanged { new_inner_size, .. } => {
                if window.label() == "main" {
                    windows::on_main_scale_changed(
                        window.app_handle(),
                        new_inner_size.width,
                        new_inner_size.height,
                    );
                }
            }
            tauri::WindowEvent::ThemeChanged(theme) if window.label() == "main" => {
                windows::on_system_theme_changed(window.app_handle(), *theme);
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            api::api_request,
            api::proto_status,
            windows::window_minimize,
            windows::window_toggle_maximize,
            windows::window_close,
            windows::window_is_maximized,
            windows::app_confirm_quit,
            windows::app_cancel_quit,
            windows::app_restart,
            windows::theme_is_system_dark,
            windows::report_renderer_error,
            windows::dialog_save_file,
            windows::shell_open_data_dir,
            windows::shell_open_log_dir,
            windows::shell_open_notification_settings,
            windows::shell_show_in_folder,
        ])
        .build(tauri::generate_context!())
        .expect("构建 TokenQuota 失败")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                let sidecar = {
                    let state = app.state::<AppState>();
                    Arc::clone(&state.sidecar)
                };
                tauri::async_runtime::block_on(sidecar.shutdown());
            }
        });
}
