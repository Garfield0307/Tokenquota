use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::state::AppState;

pub fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "tray_show_main", "显示主界面", true, None::<&str>)?;
    let refresh_item = MenuItem::with_id(app, "tray_refresh", "立即刷新", true, None::<&str>)?;
    let toggle_item =
        MenuItem::with_id(app, "tray_toggle_floating", "显示/隐藏悬浮窗", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(app, "tray_settings", "设置", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "退出", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &refresh_item,
            &toggle_item,
            &settings_item,
            &separator,
            &quit_item,
        ],
    )?;

    let icon = Image::from_bytes(include_bytes!("../icons/32x32.png"))?;
    let tray = TrayIconBuilder::with_id("tokenquota-tray")
        .icon(icon)
        .tooltip("TokenQuota")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let id: &str = event.id().as_ref();
            match id {
                "tray_show_main" => crate::windows::show_main_window(app),
                "tray_refresh" => crate::windows::refresh_from_tray(app),
                "tray_toggle_floating" => crate::windows::toggle_floating_from_tray(app),
                "tray_settings" => crate::windows::open_settings_from_tray(app),
                "tray_quit" => crate::windows::request_quit(app),
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => crate::windows::show_main_window(tray.app_handle()),
            _ => {}
        })
        .build(app)?;

    if let Ok(mut guard) = app.state::<AppState>().tray.lock() {
        *guard = Some(tray);
    }
    Ok(())
}
