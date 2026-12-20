use std::fs;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Theme, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

use crate::floating;
use crate::state::AppState;

pub const MAIN_LABEL: &str = "main";

pub async fn startup(app: AppHandle) {
    crate::notifications::install_action_handler(&app);
    let sidecar = {
        let state = app.state::<AppState>();
        Arc::clone(&state.sidecar)
    };
    let sidecar_begin = std::time::Instant::now();
    let status = match sidecar.start().await {
        Ok(status) if status == "ok" => status,
        Ok(status) => {
            fail_startup(&app, &format!("本地服务状态异常：{status}")).await;
            return;
        }
        Err(err) => {
            fail_startup(&app, &format!("无法启动本地服务：{err}")).await;
            return;
        }
    };
    let sidecar_ms = sidecar_begin.elapsed().as_millis();
    crate::logging::log(
        &app,
        "INFO",
        "system",
        "sidecar_ready",
        "本地服务已就绪",
        json!({
            "duration_ms": sidecar_ms as u64,
            "result": status,
        }),
    );
    crate::logging::set_ready(&app, true);

    let settings = fetch_settings(&app).await;
    if let Ok(mut guard) = app.state::<AppState>().settings.lock() {
        *guard = settings.clone();
    }
    let app_handle = app.clone();
    let settings_for_main = settings.clone();
    let _ = app.run_on_main_thread(move || {
        if let Err(err) = setup_windows(&app_handle, &settings_for_main) {
            crate::logging::error(
                &app_handle,
                "system",
                "startup_failed",
                "应用启动失败",
                json!({ "reason": err.to_string() }),
            );
            app_handle
                .dialog()
                .message(format!("无法加载界面组件（WebView2）：{err}"))
                .title("TokenQuota 启动失败")
                .kind(MessageDialogKind::Error)
                .blocking_show();
            app_handle.exit(1);
            return;
        }
        if let Err(err) = crate::tray::create_tray(&app_handle) {
            crate::logging::error(
                &app_handle,
                "system",
                "tray_create_failed",
                "创建托盘失败",
                json!({ "reason": err.to_string() }),
            );
        }
        sync_auto_start_on_startup(&app_handle, &settings_for_main);
        crate::api::spawn_sse(app_handle.clone());
        app_handle
            .state::<AppState>()
            .ready
            .store(true, Ordering::SeqCst);
        let total_ms = app_handle.state::<AppState>().startup.elapsed().as_millis();
        crate::logging::log(
            &app_handle,
            "INFO",
            "system",
            "app_started",
            "应用启动完成",
            json!({ "duration_ms": total_ms as u64 }),
        );
    });
}

async fn fail_startup(app: &AppHandle, detail: &str) {
    crate::logging::error(
        app,
        "system",
        "startup_failed",
        "应用启动失败",
        json!({ "reason": detail }),
    );
    eprintln!("[tokenquota] {detail}");
    let app_handle = app.clone();
    let message = detail.to_string();
    let _ = app.run_on_main_thread(move || {
        app_handle
            .dialog()
            .message(message)
            .title("TokenQuota 启动失败")
            .kind(MessageDialogKind::Error)
            .blocking_show();
        app_handle.exit(1);
    });
}

pub async fn fetch_settings(app: &AppHandle) -> Value {
    let sidecar = {
        let state = app.state::<AppState>();
        Arc::clone(&state.sidecar)
    };
    let result = sidecar
        .request("GET", "/api/v1/settings", None, 10_000)
        .await;
    result
        .get("data")
        .filter(|value| value.is_object())
        .cloned()
        .unwrap_or_else(|| json!({}))
}

pub async fn refresh_settings(app: &AppHandle) {
    let settings = fetch_settings(app).await;
    apply_settings_snapshot(app, &settings, None::<&[&str]>);
}

pub async fn patch_settings_internal(app: &AppHandle, patch: Value) -> Value {
    let sidecar = {
        let state = app.state::<AppState>();
        Arc::clone(&state.sidecar)
    };
    let result = sidecar
        .request("PATCH", "/api/v1/settings", Some(&patch), 10_000)
        .await;
    if result.get("code").and_then(Value::as_i64) == Some(0) {
        if let Some(settings) = result.get("data").filter(|value| value.is_object()) {
            let keys: Vec<String> = patch
                .as_object()
                .map(|map| map.keys().cloned().collect())
                .unwrap_or_default();
            apply_settings_snapshot(app, settings, Some(keys.as_slice()));
        }
    }
    result
}

fn local_navigation_only(url: &tauri::Url) -> bool {
    url.host_str() == Some("tauri.localhost") || url.scheme() == "about"
}

fn main_debug_port() -> Option<String> {
    if cfg!(debug_assertions) {
        return Some("9222".to_string());
    }
    #[cfg(feature = "smoke-cdp")]
    {
        if let Ok(port) = std::env::var("TQ_SMOKE_DEBUG_PORT") {
            let trimmed = port.trim();
            if !trimmed.is_empty() && trimmed.chars().all(|ch| ch.is_ascii_digit()) {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn setup_windows(app: &AppHandle, settings: &Value) -> tauri::Result<()> {
    let data_dir = {
        let state = app.state::<AppState>();
        state.sidecar.data_dir.clone()
    };
    let main_port = main_debug_port();
    let main_data_dir = data_dir.join("webview2");

    let main_builder =
        WebviewWindowBuilder::new(app, MAIN_LABEL, WebviewUrl::App("index.html".into()))
            .title("TokenQuota")
            .inner_size(1280.0, 800.0)
            .decorations(false)
            .visible(false)
            .on_navigation(local_navigation_only)
            .data_directory(main_data_dir);
    let main_builder = match main_port.as_deref() {
        Some(port) => main_builder.additional_browser_args(&format!(
            "--remote-debugging-port={port} --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection"
        )),
        None => main_builder,
    };
    let main = main_builder.build()?;

    let scale = main.scale_factor().unwrap_or(1.0).max(1.0);
    let (frame_width, frame_height) = main_frame_margins(&main, scale);
    let areas = floating::monitor_areas();
    let (min_width, min_height) = floating::main_min_size(&areas, frame_width, frame_height);
    let _ = main.set_min_size(Some(LogicalSize::new(min_width, min_height)));
    let saved_state = settings
        .get("main_window_state")
        .and_then(floating::parse_main_state);
    let bounds = floating::validate_main_bounds(saved_state, &areas, frame_width, frame_height);
    let _ = main.set_size(LogicalSize::new(bounds.width, bounds.height));
    let _ = main.set_position(LogicalPosition::new(bounds.x, bounds.y));

    let autostart = crate::system::is_autostart_launch();
    let start_minimized = settings
        .get("start_minimized")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    if !(autostart && start_minimized) {
        let _ = main.show();
        if bounds.maximized {
            let _ = main.maximize();
        }
        let _ = main.set_focus();
    }

    if settings
        .get("floating_visible")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        crate::native_floating::set_visible(app, true);
    }
    Ok(())
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn apply_settings_snapshot<S: AsRef<str>>(
    app: &AppHandle,
    settings: &Value,
    keys: Option<&[S]>,
) {
    if !settings.is_object() {
        return;
    }
    if let Ok(mut guard) = app.state::<AppState>().settings.lock() {
        *guard = settings.clone();
    }
    let has_key = |name: &str| match keys {
        None => true,
        Some(list) => list.iter().any(|key| key.as_ref() == name),
    };
    if has_key("theme") {
        let theme = settings
            .get("theme")
            .and_then(Value::as_str)
            .unwrap_or("system");
        apply_theme(app, theme);
        crate::native_floating::apply_theme(app, settings);
    }
    if has_key("floating_visible") {
        let visible = settings
            .get("floating_visible")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        crate::native_floating::set_visible(app, visible);
    }
    if has_key("floating_position") {
        crate::native_floating::apply_saved_position_from_settings(app, settings);
    }
    if has_key("auto_start") {
        let target = settings
            .get("auto_start")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        apply_auto_start_change(app, target);
    }
}

fn apply_theme(app: &AppHandle, theme: &str) {
    let target = match theme {
        "dark" => Some(Theme::Dark),
        "light" => Some(Theme::Light),
        _ => None,
    };
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.set_theme(target);
    }
}

fn apply_auto_start_change(app: &AppHandle, target: bool) {
    let state = app.state::<AppState>();
    let Ok(mut applied) = state.auto_start_applied.lock() else {
        return;
    };
    if *applied == Some(target) {
        return;
    }
    let previous = *applied;
    match crate::system::set_auto_start(app, target) {
        Ok(()) => {
            *applied = Some(target);
        }
        Err(err) => {
            crate::logging::error(
                app,
                "system",
                "auto_start_apply_failed",
                "开机自启设置应用失败",
                json!({ "reason": err }),
            );
            drop(applied);
            let rollback = previous.unwrap_or(!target);
            let app_handle = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = patch_settings_internal(
                    &app_handle,
                    json!({ "auto_start": rollback }),
                )
                .await;
            });
        }
    }
}

fn sync_auto_start_on_startup(app: &AppHandle, settings: &Value) {
    let target = settings
        .get("auto_start")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    match crate::system::set_auto_start(app, target) {
        Ok(()) => {
            if let Ok(mut guard) = app.state::<AppState>().auto_start_applied.lock() {
                *guard = Some(target);
            }
        }
        Err(err) => {
            crate::logging::warn(
                app,
                "system",
                "auto_start_sync_failed",
                "开机自启状态同步失败",
                json!({ "reason": err }),
            );
            if let Ok(mut guard) = app.state::<AppState>().auto_start_applied.lock() {
                *guard = None;
            }
        }
    }
}

pub fn toggle_floating_from_tray(app: &AppHandle) {
    let visible = app
        .state::<AppState>()
        .settings
        .lock()
        .ok()
        .and_then(|settings| {
            settings
                .get("floating_visible")
                .and_then(Value::as_bool)
        })
        .unwrap_or(false);
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = patch_settings_internal(
            &app_handle,
            json!({ "floating_visible": !visible }),
        )
        .await;
        if result.get("code").and_then(Value::as_i64) != Some(0) {
            crate::logging::warn(
                &app_handle,
                "floating",
                "floating_toggle_failed",
                "切换悬浮窗失败",
                json!({ "reason": result.get("code").and_then(Value::as_i64).map(|code| code.to_string()).unwrap_or_else(|| "unknown".to_string()) }),
            );
        }
    });
}

pub fn refresh_from_tray(app: &AppHandle) {
    show_main_window(app);
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let sidecar = {
            let state = app_handle.state::<AppState>();
            Arc::clone(&state.sidecar)
        };
        let result = sidecar
            .request("POST", "/api/v1/refresh", None, 10_000)
            .await;
        if result.get("code").and_then(Value::as_i64) != Some(0) {
            crate::logging::warn(
                &app_handle,
                "system",
                "tray_refresh_failed",
                "托盘刷新失败",
                json!({ "reason": result.get("code").and_then(Value::as_i64).map(|code| code.to_string()).unwrap_or_else(|| "unknown".to_string()) }),
            );
        }
    });
}

pub fn open_settings_from_tray(app: &AppHandle) {
    show_main_window(app);
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.emit("tq:ui:navigate", json!({ "page": "settings" }));
    }
}

pub fn request_quit(app: &AppHandle) {
    show_main_window(app);
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.emit("tq:app:quit-requested", json!({}));
    } else {
        perform_quit(app);
    }
}

pub fn perform_quit(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    crate::logging::info(app, "system", "app_quit", "应用正在退出");
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        crate::logging::flush_now(&app_handle).await;
        {
            let state = app_handle.state::<AppState>();
            state.stop_sse.notify_one();
        }
        tokio::time::sleep(Duration::from_millis(80)).await;
        let sidecar = {
            let state = app_handle.state::<AppState>();
            Arc::clone(&state.sidecar)
        };
        sidecar.shutdown().await;
        app_handle.exit(0);
    });
}

pub fn perform_restart(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    crate::logging::info(app, "system", "app_restart", "应用正在重启");
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        crate::logging::flush_now(&app_handle).await;
        {
            let state = app_handle.state::<AppState>();
            state.stop_sse.notify_one();
        }
        tokio::time::sleep(Duration::from_millis(80)).await;
        let sidecar = {
            let state = app_handle.state::<AppState>();
            Arc::clone(&state.sidecar)
        };
        sidecar.shutdown().await;
        if let Err(err) = std::env::current_exe()
            .map_err(|err| err.to_string())
            .and_then(|exe| crate::system::spawn_restart_delay(&exe, 800))
        {
            crate::logging::error(
                &app_handle,
                "system",
                "app_restart_failed",
                "应用重启失败",
                json!({ "reason": err }),
            );
            let _ = crate::logging::flush_now(&app_handle).await;
        }
        app_handle.exit(0);
    });
}

fn schedule_save_main_state(app: &AppHandle) {
    let generation = {
        let state = app.state::<AppState>();
        let value = match state.main_state_gen.lock() {
            Ok(mut guard) => {
                *guard += 1;
                *guard
            }
            Err(_) => return,
        };
        value
    };
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(450)).await;
        let current_generation = app_handle
            .state::<AppState>()
            .main_state_gen
            .lock()
            .ok()
            .map(|guard| *guard)
            .unwrap_or(0);
        if current_generation != generation {
            return;
        }
        let Some(window) = app_handle.get_webview_window(MAIN_LABEL) else {
            return;
        };
        if window.is_minimized().unwrap_or(false) {
            return;
        }
        let scale = window.scale_factor().unwrap_or(1.0).max(1.0);
        let (Ok(position), Ok(size)) = (window.outer_position(), window.inner_size()) else {
            return;
        };
        let maximized = window.is_maximized().unwrap_or(false);
        let state = json!({
            "x": (position.x as f64 / scale).round() as i64,
            "y": (position.y as f64 / scale).round() as i64,
            "width": (size.width as f64 / scale).round() as i64,
            "height": (size.height as f64 / scale).round() as i64,
            "maximized": maximized,
        });
        let result =
            patch_settings_internal(&app_handle, json!({ "main_window_state": state })).await;
        if result.get("code").and_then(Value::as_i64) != Some(0) {
            crate::logging::warn(
                &app_handle,
                "window",
                "window_state_save_failed",
                "主窗口状态保存失败",
                json!({ "window": "main" }),
            );
        }
    });
}

pub fn on_main_window_changed(app: &AppHandle, window: &tauri::Window) {
    let maximized = window.is_maximized().unwrap_or(false);
    let previous = app
        .state::<AppState>()
        .main_maximized
        .swap(maximized, Ordering::SeqCst);
    if previous != maximized {
        if let Some(main) = app.get_webview_window(MAIN_LABEL) {
            let _ = main.emit("tq:window:maximized-changed", maximized);
        }
    }
    schedule_save_main_state(app);
}

fn main_frame_margins(main: &WebviewWindow, scale: f64) -> (f64, f64) {
    let scale = scale.max(1.0);
    match (main.outer_size(), main.inner_size()) {
        (Ok(outer), Ok(inner)) => (
            outer.width.saturating_sub(inner.width) as f64 / scale,
            outer.height.saturating_sub(inner.height) as f64 / scale,
        ),
        _ => (0.0, 0.0),
    }
}

pub fn on_main_scale_changed(app: &AppHandle, new_inner_width: u32, new_inner_height: u32) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(80)).await;
        let target_app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            fit_main_window(&target_app, Some((new_inner_width, new_inner_height)));
        });
    });
}

fn fit_main_window(app: &AppHandle, desired_inner: Option<(u32, u32)>) {
    let Some(main) = app.get_webview_window(MAIN_LABEL) else {
        return;
    };
    let scale = main.scale_factor().unwrap_or(1.0).max(1.0);
    let (frame_width, frame_height) = main_frame_margins(&main, scale);
    let areas = floating::monitor_areas();
    let (min_width, min_height) = floating::main_min_size(&areas, frame_width, frame_height);
    let _ = main.set_min_size(Some(LogicalSize::new(min_width, min_height)));
    if main.is_maximized().unwrap_or(false) || main.is_minimized().unwrap_or(false) {
        return;
    }
    let (Ok(position), Ok(size)) = (main.outer_position(), main.inner_size()) else {
        return;
    };
    let actual_width = size.width as f64 / scale;
    let actual_height = size.height as f64 / scale;
    let (desired_width, desired_height) = match desired_inner {
        Some((width, height)) if width > 0 && height > 0 => {
            (width as f64 / scale, height as f64 / scale)
        }
        _ => (actual_width, actual_height),
    };
    let current = floating::Bounds {
        x: position.x as f64 / scale,
        y: position.y as f64 / scale,
        width: desired_width,
        height: desired_height,
        maximized: false,
    };
    let fitted = floating::validate_main_bounds(Some(current), &areas, frame_width, frame_height);
    if (fitted.width - actual_width).abs() > 0.5 || (fitted.height - actual_height).abs() > 0.5 {
        let _ = main.set_size(LogicalSize::new(fitted.width, fitted.height));
    }
    if (fitted.x - current.x).abs() > 0.5 || (fitted.y - current.y).abs() > 0.5 {
        let _ = main.set_position(LogicalPosition::new(fitted.x, fitted.y));
    }
}

fn ensure_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == MAIN_LABEL {
        Ok(())
    } else {
        Err("无权控制主窗口".to_string())
    }
}

#[tauri::command]
pub fn window_minimize(window: WebviewWindow) -> Result<(), String> {
    ensure_main(&window)?;
    window.minimize().map_err(|err| err.to_string())
}

#[tauri::command]
pub fn window_toggle_maximize(window: WebviewWindow) -> Result<(), String> {
    ensure_main(&window)?;
    if window.is_maximized().unwrap_or(false) {
        window.unmaximize().map_err(|err| err.to_string())
    } else {
        window.maximize().map_err(|err| err.to_string())
    }
}

#[tauri::command]
pub fn window_is_maximized(window: WebviewWindow) -> Result<bool, String> {
    ensure_main(&window)?;
    window.is_maximized().map_err(|err| err.to_string())
}

pub fn handle_main_close_request(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.quitting.load(Ordering::SeqCst) {
        return;
    }
    let close_to_tray = state
        .settings
        .lock()
        .ok()
        .and_then(|settings| settings.get("close_to_tray").and_then(Value::as_bool))
        .unwrap_or(true);
    if !close_to_tray {
        request_quit(app);
        return;
    }
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.hide();
    }
    let hint_shown = state
        .settings
        .lock()
        .ok()
        .and_then(|settings| {
            settings
                .get("first_close_hint_shown")
                .and_then(Value::as_bool)
        })
        .unwrap_or(false);
    if !hint_shown {
        crate::notifications::show_simple(
            app,
            "TokenQuota",
            "程序已最小化到托盘，双击托盘图标可重新打开。",
        );
        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            let result = patch_settings_internal(
                &app_handle,
                json!({ "first_close_hint_shown": true }),
            )
            .await;
            if result.get("code").and_then(Value::as_i64) != Some(0) {
                crate::logging::warn(
                    &app_handle,
                    "window",
                    "close_hint_state_save_failed",
                    "首次关闭提示状态保存失败",
                    json!({ "window": "main" }),
                );
            }
        });
    }
}

#[tauri::command]
pub fn window_close(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    ensure_main(&window)?;
    handle_main_close_request(&app);
    Ok(())
}

#[tauri::command]
pub fn app_confirm_quit(app: AppHandle) -> Result<(), String> {
    perform_quit(&app);
    Ok(())
}

#[tauri::command]
pub fn app_cancel_quit() -> Result<(), String> {
    Ok(())
}

#[tauri::command]
pub fn app_restart(app: AppHandle) -> Result<(), String> {
    perform_restart(&app);
    Ok(())
}

#[tauri::command]
pub fn theme_is_system_dark(window: WebviewWindow) -> Result<bool, String> {
    Ok(crate::system::is_system_dark(&window))
}

#[tauri::command]
pub fn report_renderer_error(app: AppHandle, message: String) -> Result<(), String> {
    let normalized = message.replace(['\r', '\n'], " ");
    let clean: String = normalized.chars().take(400).collect();
    let clean = clean.trim();
    if !clean.is_empty() {
        crate::logging::error(
            &app,
            "window",
            "renderer_error",
            clean,
            json!({}),
        );
    }
    Ok(())
}

pub fn on_system_theme_changed(app: &AppHandle, theme: Theme) {
    let dark = theme == Theme::Dark;
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.emit(
            "tq:theme:system-changed",
            json!({ "shouldUseDarkColors": dark }),
        );
    }
    crate::native_floating::apply_system_theme(app, dark);
}

pub fn on_display_changed(app: &AppHandle) {
    crate::logging::info(app, "window", "display_changed", "显示器配置已变化");
    fit_main_window(app, None);
    let settings = app
        .state::<AppState>()
        .settings
        .lock()
        .ok()
        .map(|settings| settings.clone())
        .unwrap_or(Value::Null);
    crate::native_floating::apply_saved_position_from_settings(app, &settings);
}

#[tauri::command]
pub async fn dialog_save_file(app: AppHandle, options: Option<Value>) -> Result<Option<String>, String> {
    let options = options.unwrap_or(Value::Null);
    let title = options
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("保存文件")
        .to_string();
    let default_path = options
        .get("defaultPath")
        .and_then(Value::as_str)
        .unwrap_or("");
    let filters: Vec<(String, Vec<String>)> = options
        .get("filters")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let name = item.get("name").and_then(Value::as_str)?.to_string();
                    let extensions = item
                        .get("extensions")
                        .and_then(Value::as_array)
                        .map(|values| {
                            values
                                .iter()
                                .filter_map(|value| value.as_str().map(String::from))
                                .collect()
                        })
                        .unwrap_or_default();
                    Some((name, extensions))
                })
                .collect()
        })
        .unwrap_or_default();

    let mut builder = app.dialog().file().set_title(title);
    if !default_path.is_empty() {
        let path = Path::new(default_path);
        if let Some(name) = path.file_name().and_then(|value| value.to_str()) {
            builder = builder.set_file_name(name);
        }
        if let Some(parent) = path.parent().filter(|parent| !parent.as_os_str().is_empty()) {
            if parent.is_dir() {
                builder = builder.set_directory(parent);
            }
        }
    }
    for (name, extensions) in filters {
        let refs: Vec<&str> = extensions.iter().map(String::as_str).collect();
        builder = builder.add_filter(&name, &refs);
    }

    let (sender, receiver) = tokio::sync::oneshot::channel();
    builder.save_file(move |file_path| {
        let _ = sender.send(file_path);
    });
    match receiver.await {
        Ok(Some(path)) => Ok(path.into_path().ok().map(|p| p.to_string_lossy().to_string())),
        _ => Ok(None),
    }
}

#[tauri::command]
pub fn shell_open_data_dir(app: AppHandle) -> Result<Value, String> {
    let data_dir = app.state::<AppState>().sidecar.data_dir.clone();
    if let Err(err) = fs::create_dir_all(&data_dir) {
        return Ok(json!({ "ok": false, "message": format!("无法创建数据目录：{err}") }));
    }
    match crate::system::open_directory(&data_dir) {
        Ok(()) => Ok(json!({ "ok": true, "message": null })),
        Err(_) => Ok(json!({ "ok": false, "message": "无法打开数据目录" })),
    }
}

#[tauri::command]
pub fn shell_open_log_dir(app: AppHandle) -> Result<Value, String> {
    let log_dir = app.state::<AppState>().sidecar.data_dir.join("logs");
    if let Err(err) = fs::create_dir_all(&log_dir) {
        return Ok(json!({ "ok": false, "message": format!("无法创建日志目录：{err}") }));
    }
    match crate::system::open_directory(&log_dir) {
        Ok(()) => Ok(json!({ "ok": true, "message": null })),
        Err(_) => Ok(json!({ "ok": false, "message": "无法打开日志目录" })),
    }
}

#[tauri::command]
pub fn shell_open_notification_settings() -> Result<Value, String> {
    match crate::system::open_notification_settings() {
        Ok(()) => Ok(json!({ "ok": true, "message": null })),
        Err(_) => Ok(json!({ "ok": false, "message": "无法打开系统通知设置" })),
    }
}

#[tauri::command]
pub fn shell_show_in_folder(app: AppHandle, path: String) -> Result<Value, String> {
    let Some(last_export) = app
        .state::<AppState>()
        .last_export
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
    else {
        return Ok(json!({ "ok": false, "message": "仅支持定位最近导出的诊断包" }));
    };
    let requested = Path::new(&path);
    let same = requested
        .to_string_lossy()
        .eq_ignore_ascii_case(&last_export.to_string_lossy());
    if path.is_empty() || path.len() > 1024 || !same {
        return Ok(json!({ "ok": false, "message": "仅支持定位最近导出的诊断包" }));
    }
    if !last_export.exists() {
        return Ok(json!({ "ok": false, "message": "诊断包文件不存在" }));
    }
    match crate::system::show_in_folder(&last_export) {
        Ok(()) => Ok(json!({ "ok": true, "message": null })),
        Err(_) => Ok(json!({ "ok": false, "message": "无法在资源管理器中打开诊断包" })),
    }
}
