use std::path::Path;
use std::process::Command;

use tauri::{AppHandle, WebviewWindow};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const RUN_KEY: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run";
const AUTOSTART_VALUE: &str = "TokenQuota";
const ERROR_FILE_NOT_FOUND: i32 = 0x8007_0002_u32 as i32;

pub fn is_autostart_launch() -> bool {
    std::env::args().any(|arg| arg == "--autostart")
}

#[cfg(windows)]
pub fn set_auto_start(_app: &AppHandle, enabled: bool) -> Result<(), String> {
    if enabled {
        let exe = std::env::current_exe().map_err(|err| err.to_string())?;
        let command = format!("\"{}\" --autostart", exe.display());
        windows_registry::CURRENT_USER
            .create(RUN_KEY)
            .and_then(|key| key.set_string(AUTOSTART_VALUE, command))
            .map_err(|err| err.to_string())
    } else {
        let key = match windows_registry::CURRENT_USER.options().write().open(RUN_KEY) {
            Ok(key) => key,
            Err(_) => return Ok(()),
        };
        match key.remove_value(AUTOSTART_VALUE) {
            Ok(()) => Ok(()),
            Err(err) if err.code().0 == ERROR_FILE_NOT_FOUND => Ok(()),
            Err(err) => Err(err.to_string()),
        }
    }
}

#[cfg(not(windows))]
pub fn set_auto_start(_app: &AppHandle, _enabled: bool) -> Result<(), String> {
    Err("当前平台不支持开机自启".to_string())
}

pub fn open_directory(path: &Path) -> Result<(), String> {
    Command::new("explorer.exe")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|err| err.to_string())
}

pub fn show_in_folder(path: &Path) -> Result<(), String> {
    Command::new("explorer.exe")
        .arg("/select,")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|err| err.to_string())
}

pub fn open_notification_settings() -> Result<(), String> {
    let mut command = Command::new("cmd");
    command.args(["/C", "start", "", "ms-settings:notifications"]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.spawn().map(|_| ()).map_err(|err| err.to_string())
}

pub fn is_system_dark(window: &WebviewWindow) -> bool {
    matches!(window.theme(), Ok(tauri::Theme::Dark))
}

pub fn spawn_restart_delay(exe: &Path, delay_ms: u64) -> Result<(), String> {
    Command::new(exe)
        .arg("--restart-wait")
        .arg(delay_ms.to_string())
        .spawn()
        .map(|_| ())
        .map_err(|err| err.to_string())
}
