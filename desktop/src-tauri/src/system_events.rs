use std::ffi::c_void;
use std::sync::Arc;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, GetWindowLongPtrW,
    PostQuitMessage, RegisterClassExW, SetWindowLongPtrW, TranslateMessage, CREATESTRUCTW,
    GWLP_USERDATA, MSG, WM_DESTROY, WM_DISPLAYCHANGE, WM_NCCREATE, WM_SETTINGCHANGE, WNDCLASSEXW,
    WS_POPUP,
};

use crate::state::AppState;

const CLASS_NAME: &str = "TokenQuotaSystemEvents";
const WINDOW_TITLE: &str = "TokenQuota System Events";
const WM_POWERBROADCAST_MSG: u32 = 0x0218;
const PBT_APMRESUMESUSPEND: usize = 0x0007;
const PBT_APMRESUMEAUTOMATIC: usize = 0x0012;

struct WindowContext {
    app: AppHandle,
}

pub fn spawn(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("tokenquota-system-events".to_string())
        .spawn(move || {
            if let Err(err) = unsafe { run_message_window(app) } {
                eprintln!("[tokenquota] 系统事件窗口启动失败: {err}");
            }
        });
}

unsafe fn run_message_window(app: AppHandle) -> Result<(), String> {
    let hinstance: HINSTANCE = GetModuleHandleW(None)
        .map_err(|err| err.to_string())?
        .into();
    let class_name = wide(CLASS_NAME);
    let window_class = WNDCLASSEXW {
        cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
        lpfnWndProc: Some(window_proc),
        hInstance: hinstance,
        lpszClassName: PCWSTR(class_name.as_ptr()),
        ..Default::default()
    };
    RegisterClassExW(&window_class);

    let context = Box::new(WindowContext { app });
    let context_ptr = Box::into_raw(context);
    let title = wide(WINDOW_TITLE);
    let hwnd = match CreateWindowExW(
        Default::default(),
        PCWSTR(class_name.as_ptr()),
        PCWSTR(title.as_ptr()),
        WS_POPUP,
        0,
        0,
        0,
        0,
        None,
        None,
        Some(hinstance),
        Some(context_ptr as *const c_void),
    ) {
        Ok(hwnd) => hwnd,
        Err(err) => {
            let _ = Box::from_raw(context_ptr);
            return Err(err.to_string());
        }
    };
    if hwnd.0.is_null() {
        let _ = Box::from_raw(context_ptr);
        return Err("创建系统事件窗口失败".to_string());
    }
    let mut message = MSG::default();
    while GetMessageW(&mut message, None, 0, 0).as_bool() {
        let _ = TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    Ok(())
}

unsafe extern "system" fn window_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if message == WM_NCCREATE {
        let create = lparam.0 as *const CREATESTRUCTW;
        if !create.is_null() {
            let raw = (*create).lpCreateParams as *mut WindowContext;
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, raw as isize);
        }
        return DefWindowProcW(hwnd, message, wparam, lparam);
    }
    let raw = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const WindowContext;
    let Some(ctx) = raw.as_ref() else {
        return DefWindowProcW(hwnd, message, wparam, lparam);
    };
    match message {
        WM_POWERBROADCAST_MSG => {
            if wparam.0 == PBT_APMRESUMEAUTOMATIC || wparam.0 == PBT_APMRESUMESUSPEND {
                let app = ctx.app.clone();
                tauri::async_runtime::spawn(async move {
                    handle_wake(app).await;
                });
            }
            LRESULT(1)
        }
        WM_DISPLAYCHANGE | WM_SETTINGCHANGE => {
            let app = ctx.app.clone();
            let target = app.clone();
            let _ = app.run_on_main_thread(move || {
                crate::windows::on_display_changed(&target);
            });
            DefWindowProcW(hwnd, message, wparam, lparam)
        }
        WM_DESTROY => {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            if !raw.is_null() {
                let _ = Box::from_raw(raw as *mut WindowContext);
            }
            PostQuitMessage(0);
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, message, wparam, lparam),
    }
}

async fn handle_wake(app: AppHandle) {
    crate::logging::info(&app, "system", "system_wake", "收到系统唤醒事件");
    let sidecar = {
        let state = app.state::<AppState>();
        Arc::clone(&state.sidecar)
    };
    let result = sidecar
        .request("POST", "/api/v1/system/wake", None, 10_000)
        .await;
    let code = result
        .get("code")
        .and_then(Value::as_i64)
        .unwrap_or(50000);
    if code != 0 {
        crate::logging::warn(
            &app,
            "system",
            "wake_failed",
            "休眠唤醒补刷请求失败",
            json!({ "reason": code.to_string() }),
        );
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}
