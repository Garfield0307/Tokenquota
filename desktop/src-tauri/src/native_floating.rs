#![allow(non_snake_case)]

use std::ffi::c_void;
use std::ptr::{null_mut};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Theme};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{
    COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM,
};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, MonitorFromWindow,
    ReleaseDC, SelectObject, AC_SRC_ALPHA, AC_SRC_OVER, BI_RGB, BITMAPINFO, BITMAPINFOHEADER,
    BLENDFUNCTION, DIB_RGB_COLORS, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, GetDpiForWindow, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture};
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DispatchMessageW,
    GetCursorPos, GetMessageW, GetWindowLongPtrW, GetWindowRect, LoadCursorW, PostQuitMessage,
    RegisterClassExW, SetWindowLongPtrW, SetWindowPos, ShowWindow, TrackPopupMenuEx,
    TranslateMessage, UpdateLayeredWindow, CREATESTRUCTW, CS_DBLCLKS, GWLP_USERDATA, HWND_TOPMOST,
    IDC_HAND, MF_STRING, MSG, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE,
    SW_SHOWNOACTIVATE, TPM_NONOTIFY, TPM_RETURNCMD, TPM_RIGHTBUTTON, ULW_ALPHA, WM_DESTROY,
    WM_DISPLAYCHANGE, WM_DPICHANGED, WM_LBUTTONDBLCLK, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE,
    WM_NCCREATE, WM_RBUTTONUP, WM_SETTINGCHANGE, WNDCLASSEXW, WS_EX_LAYERED, WS_EX_TOOLWINDOW,
    WS_EX_TOPMOST, WS_POPUP,
};

use crate::state::AppState;

const CLASS_NAME: &str = "TokenQuotaFloatingNative";
const WINDOW_TITLE: &str = "TokenQuota 悬浮窗";
const DRAG_THRESHOLD: f64 = 4.0;

#[derive(Clone, Debug, PartialEq)]
pub enum FloatingView {
    Placeholder(String),
    Balances(Vec<(String, String)>),
    Quotas(Vec<(String, String)>),
}

impl FloatingView {
    fn placeholder() -> Self {
        Self::Placeholder("--".to_string())
    }
}

#[derive(Clone, Debug)]
pub struct FloatingUi {
    pub view: FloatingView,
    pub dark: bool,
}

pub struct NativeFloating {
    hwnd: isize,
    ui: Arc<std::sync::Mutex<FloatingUi>>,
}

impl NativeFloating {
    fn hwnd(&self) -> HWND {
        HWND(self.hwnd as *mut c_void)
    }
}

struct DragState {
    start_cursor: POINT,
    start_window: POINT,
    moved: bool,
}

struct WindowContext {
    app: AppHandle,
    ui: Arc<std::sync::Mutex<FloatingUi>>,
    drag: Option<DragState>,
    suppress_dblclick_until: Option<Instant>,
}

pub fn set_visible(app: &AppHandle, visible: bool) {
    if !visible {
        hide(app);
        return;
    }
    let Some(hwnd) = ensure_created(app) else {
        return;
    };
    show_window(hwnd);
    refresh_async(app);
}

pub fn hide(app: &AppHandle) {
    let hwnd = app
        .state::<AppState>()
        .native_floating
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().map(|item| item.hwnd()));
    if let Some(hwnd) = hwnd {
        unsafe {
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
    }
}

fn hide_by_user(app: &AppHandle) {
    hide(app);
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let _ = crate::windows::patch_settings_internal(
            &app_handle,
            json!({ "floating_visible": false }),
        )
        .await;
    });
}

fn show_window(hwnd: HWND) {
    unsafe {
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let _ = SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

fn ensure_created(app: &AppHandle) -> Option<HWND> {
    let state = app.state::<AppState>();
    let mut guard = state.native_floating.lock().ok()?;
    if let Some(existing) = guard.as_ref() {
        let existing_hwnd = existing.hwnd();
        if unsafe {
            windows::Win32::UI::WindowsAndMessaging::IsWindow(Some(existing_hwnd)).as_bool()
        } {
            return Some(existing_hwnd);
        }
    }
    let settings = state
        .settings
        .lock()
        .ok()
        .map(|item| item.clone())
        .unwrap_or(Value::Null);
    let ui = Arc::new(std::sync::Mutex::new(FloatingUi {
        view: FloatingView::placeholder(),
        dark: resolve_dark(app, &settings),
    }));
    let (sender, receiver) = std::sync::mpsc::sync_channel::<Result<isize, String>>(1);
    let app_thread = app.clone();
    let ui_thread = Arc::clone(&ui);
    std::thread::Builder::new()
        .name("tokenquota-floating".to_string())
        .spawn(move || {
            match unsafe { create_window(&app_thread, ui_thread) } {
                Ok(hwnd) => {
                    let _ = sender.send(Ok(hwnd.0 as isize));
                    unsafe { run_message_loop() };
                }
                Err(err) => {
                    let _ = sender.send(Err(err));
                }
            }
        })
        .ok()?;
    let raw = match receiver.recv_timeout(Duration::from_secs(3)) {
        Ok(Ok(raw)) => raw,
        Ok(Err(err)) => {
            crate::logging::error(
                app,
                "floating",
                "floating_window_create_failed",
                "创建悬浮窗失败",
                json!({ "reason": err }),
            );
            return None;
        }
        Err(_) => {
            crate::logging::error(
                app,
                "floating",
                "floating_window_create_failed",
                "创建悬浮窗超时",
                json!({ "reason": "timeout" }),
            );
            return None;
        }
    };
    let hwnd = HWND(raw as *mut c_void);
    *guard = Some(NativeFloating {
        hwnd: raw,
        ui: Arc::clone(&ui),
    });
    drop(guard);
    crate::logging::info(
        app,
        "floating",
        "floating_window_create",
        "原生悬浮窗已创建",
    );
    apply_saved_position_from_settings(app, &settings);
    Some(hwnd)
}

unsafe fn create_window(
    app: &AppHandle,
    ui: Arc<std::sync::Mutex<FloatingUi>>,
) -> Result<HWND, String> {
    let mut token = 0usize;
    let input = GdiplusStartupInput {
        GdiplusVersion: 1,
        DebugEventCallback: null_mut(),
        SuppressBackgroundThread: 0,
        SuppressExternalCodecs: 0,
    };
    if gdiplus::GdiplusStartup(&mut token, &input, null_mut()) != 0 {
        return Err("GDI+ 初始化失败".to_string());
    }
    let hinstance: HINSTANCE = GetModuleHandleW(None)
        .map_err(|err| err.to_string())?
        .into();
    let class_name = wide(CLASS_NAME);
    let cursor = LoadCursorW(None, IDC_HAND).unwrap_or_default();
    let window_class = WNDCLASSEXW {
        cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
        style: CS_DBLCLKS,
        lpfnWndProc: Some(window_proc),
        cbClsExtra: 0,
        cbWndExtra: 0,
        hInstance: hinstance,
        hIcon: Default::default(),
        hCursor: cursor,
        hbrBackground: Default::default(),
        lpszMenuName: PCWSTR::null(),
        lpszClassName: PCWSTR(class_name.as_ptr()),
        hIconSm: Default::default(),
    };
    RegisterClassExW(&window_class);
    let context = Box::new(WindowContext {
        app: app.clone(),
        ui,
        drag: None,
        suppress_dblclick_until: None,
    });
    let context_ptr = Box::into_raw(context);
    let title = wide(WINDOW_TITLE);
    let hwnd = match CreateWindowExW(
        WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_LAYERED,
        PCWSTR(class_name.as_ptr()),
        PCWSTR(title.as_ptr()),
        WS_POPUP,
        0,
        0,
        96,
        36,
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
    Ok(hwnd)
}

unsafe fn run_message_loop() {
    let mut message = MSG::default();
    while GetMessageW(&mut message, None, 0, 0).as_bool() {
        let _ = TranslateMessage(&message);
        DispatchMessageW(&message);
    }
}

unsafe fn context(hwnd: HWND) -> Option<&'static mut WindowContext> {
    let pointer = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut WindowContext;
    pointer.as_mut()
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
    let Some(ctx) = context(hwnd) else {
        return DefWindowProcW(hwnd, message, wparam, lparam);
    };
    match message {
        WM_LBUTTONDOWN => {
            let mut cursor = POINT::default();
            let _ = GetCursorPos(&mut cursor);
            let mut rect = RECT::default();
            let _ = GetWindowRect(hwnd, &mut rect);
            SetCapture(hwnd);
            ctx.drag = Some(DragState {
                start_cursor: cursor,
                start_window: POINT {
                    x: rect.left,
                    y: rect.top,
                },
                moved: false,
            });
            ctx.suppress_dblclick_until = None;
            LRESULT(0)
        }
        WM_MOUSEMOVE => {
            if let Some(drag) = ctx.drag.as_mut() {
                let mut cursor = POINT::default();
                let _ = GetCursorPos(&mut cursor);
                let dx = cursor.x - drag.start_cursor.x;
                let dy = cursor.y - drag.start_cursor.y;
                if (dx as f64).abs() > DRAG_THRESHOLD || (dy as f64).abs() > DRAG_THRESHOLD {
                    drag.moved = true;
                }
                let _ = SetWindowPos(
                    hwnd,
                    None,
                    drag.start_window.x + dx,
                    drag.start_window.y + dy,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
            LRESULT(0)
        }
        WM_LBUTTONUP => {
            let _ = ReleaseCapture();
            let Some(drag) = ctx.drag.take() else {
                return LRESULT(0);
            };
            let mut cursor = POINT::default();
            let _ = GetCursorPos(&mut cursor);
            let moved = drag.moved
                || (cursor.x - drag.start_cursor.x).abs() as f64 > DRAG_THRESHOLD
                || (cursor.y - drag.start_cursor.y).abs() as f64 > DRAG_THRESHOLD;
            let mut rect = RECT::default();
            let _ = GetWindowRect(hwnd, &mut rect);
            let scale = dpi_scale(hwnd);
            let height = (rect.bottom - rect.top) as f64 / scale;
            let areas = crate::floating::monitor_areas();
            let current = (
                rect.left as f64 / scale,
                rect.top as f64 / scale,
            );
            let (logical_x, logical_y) =
                crate::floating::validate_floating_position(Some(current), &areas, height);
            let target_x = (logical_x * scale).round() as i32;
            let target_y = (logical_y * scale).round() as i32;
            if target_x != rect.left || target_y != rect.top {
                let _ = SetWindowPos(
                    hwnd,
                    None,
                    target_x,
                    target_y,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
            if moved {
                ctx.suppress_dblclick_until =
                    Some(Instant::now() + Duration::from_millis(350));
                let app = ctx.app.clone();
                let position = json!({
                    "floating_position": {
                        "x": logical_x.round() as i64,
                        "y": logical_y.round() as i64
                    }
                });
                tauri::async_runtime::spawn(async move {
                    let result = crate::windows::patch_settings_internal(&app, position).await;
                    if result.get("code").and_then(Value::as_i64) == Some(0) {
                        crate::logging::info(
                            &app,
                            "floating",
                            "floating_position_adjusted",
                            "悬浮窗位置已保存",
                        );
                    } else {
                        crate::logging::warn(
                            &app,
                            "floating",
                            "floating_position_save_failed",
                            "悬浮窗位置保存失败",
                            json!({
                                "window": "floating",
                                "reason": result.get("code").and_then(Value::as_i64).map(|code| code.to_string()).unwrap_or_else(|| "unknown".to_string()),
                            }),
                        );
                    }
                });
            }
            LRESULT(0)
        }
        WM_LBUTTONDBLCLK => {
            if let Some(until) = ctx.suppress_dblclick_until {
                if Instant::now() < until {
                    return LRESULT(0);
                }
            }
            crate::windows::show_main_window(&ctx.app);
            LRESULT(0)
        }
        WM_RBUTTONUP => {
            show_context_menu(hwnd, ctx);
            LRESULT(0)
        }
        WM_DPICHANGED => {
            let new_dpi = (wparam.0 & 0xFFFF) as u32;
            let scale = if new_dpi > 0 {
                new_dpi as f64 / 96.0
            } else {
                dpi_scale(hwnd)
            };
            let rect_ptr = lparam.0 as *const RECT;
            let suggested = if rect_ptr.is_null() {
                None
            } else {
                let rect = *rect_ptr;
                Some((
                    rect.left as f64 / scale,
                    rect.top as f64 / scale,
                ))
            };
            let ui = ctx.ui.lock().ok().map(|item| item.clone());
            if let Some(ui) = ui {
                render_with_scale(hwnd, &ui, suggested.map(Some), scale);
            }
            LRESULT(0)
        }
        WM_SETTINGCHANGE | WM_DISPLAYCHANGE => {
            if ctx.drag.is_none() {
                let scale = dpi_scale(hwnd);
                let ui = ctx.ui.lock().ok().map(|item| item.clone());
                if let Some(ui) = ui {
                    let saved = saved_logical_position(&ctx.app);
                    render_with_scale(hwnd, &ui, saved.map(Some), scale);
                }
            }
            DefWindowProcW(hwnd, message, wparam, lparam)
        }
        WM_DESTROY => {
            let raw = context_pointer(hwnd);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            if !raw.is_null() {
                let _ = Box::from_raw(raw);
            }
            PostQuitMessage(0);
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, message, wparam, lparam),
    }
}

unsafe fn context_pointer(hwnd: HWND) -> *mut WindowContext {
    GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut WindowContext
}

unsafe fn show_context_menu(hwnd: HWND, ctx: &WindowContext) {
    let Ok(menu) = CreatePopupMenu() else {
        return;
    };
    let open = wide("打开主界面");
    let hide_label = wide("隐藏悬浮窗");
    let _ = AppendMenuW(menu, MF_STRING, 1, PCWSTR(open.as_ptr()));
    let _ = AppendMenuW(menu, MF_STRING, 2, PCWSTR(hide_label.as_ptr()));
    let mut cursor = POINT::default();
    let _ = GetCursorPos(&mut cursor);
    let command = TrackPopupMenuEx(
        menu,
        TPM_RETURNCMD.0 | TPM_NONOTIFY.0 | TPM_RIGHTBUTTON.0,
        cursor.x,
        cursor.y,
        hwnd,
        None,
    )
    .0;
    let _ = DestroyMenu(menu);
    match command {
        1 => crate::windows::show_main_window(&ctx.app),
        2 => hide_by_user(&ctx.app),
        _ => {}
    }
}

pub fn refresh_async(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        refresh_now(&handle).await;
    });
}

pub async fn refresh_now(app: &AppHandle) {
    let sidecar = {
        let state = app.state::<AppState>();
        Arc::clone(&state.sidecar)
    };
    let result = sidecar
        .request("GET", "/api/v1/floating", None, 10_000)
        .await;
    let view_data = result.get("data").cloned().unwrap_or(Value::Null);
    let settings = app
        .state::<AppState>()
        .settings
        .lock()
        .ok()
        .map(|item| item.clone())
        .unwrap_or(Value::Null);
    let ui = FloatingUi {
        view: convert_view(&view_data),
        dark: resolve_dark(app, &settings),
    };
    apply_ui(app, ui, None);
}

pub fn apply_saved_position_from_settings(app: &AppHandle, settings: &Value) {
    let position = settings.get("floating_position").and_then(|value| {
        let x = value.get("x")?.as_f64()?;
        let y = value.get("y")?.as_f64()?;
        Some((x, y))
    });
    apply_ui_position(app, Some(position));
}

pub fn apply_theme(app: &AppHandle, settings: &Value) {
    let dark = resolve_dark(app, settings);
    apply_dark(app, dark);
}

pub fn apply_system_theme(app: &AppHandle, dark: bool) {
    let settings = app
        .state::<AppState>()
        .settings
        .lock()
        .ok()
        .map(|settings| settings.clone())
        .unwrap_or(Value::Null);
    if settings
        .get("theme")
        .and_then(Value::as_str)
        .unwrap_or("system")
        != "system"
    {
        return;
    }
    apply_dark(app, dark);
}

fn apply_dark(app: &AppHandle, dark: bool) {
    let state = app.state::<AppState>();
    let controller = state
        .native_floating
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().map(|item| (item.hwnd(), Arc::clone(&item.ui))));
    let Some((hwnd, ui_arc)) = controller else {
        return;
    };
    let ui = {
        let Ok(mut ui) = ui_arc.lock() else {
            return;
        };
        if ui.dark == dark {
            return;
        }
        ui.dark = dark;
        ui.clone()
    };
    render_with_position(hwnd, &ui, None);
}

fn apply_ui_position(app: &AppHandle, position: Option<Option<(f64, f64)>>) {
    let state = app.state::<AppState>();
    let controller = state
        .native_floating
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().map(|item| (item.hwnd(), Arc::clone(&item.ui))));
    let Some((hwnd, ui_arc)) = controller else {
        return;
    };
    let ui = ui_arc.lock().ok().map(|item| item.clone());
    if let Some(ui) = ui {
        render_with_position(hwnd, &ui, position);
    }
}

fn apply_ui(app: &AppHandle, new_ui: FloatingUi, position: Option<Option<(f64, f64)>>) {
    let state = app.state::<AppState>();
    let controller = state
        .native_floating
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().map(|item| (item.hwnd(), Arc::clone(&item.ui))));
    let Some((hwnd, ui_arc)) = controller else {
        return;
    };
    if let Ok(mut ui) = ui_arc.lock() {
        *ui = new_ui.clone();
    }
    render_with_position(hwnd, &new_ui, position);
}

fn render_with_position(hwnd: HWND, ui: &FloatingUi, position: Option<Option<(f64, f64)>>) {
    let scale = dpi_scale(hwnd);
    render_with_scale(hwnd, ui, position, scale);
}

fn render_with_scale(
    hwnd: HWND,
    ui: &FloatingUi,
    position: Option<Option<(f64, f64)>>,
    scale: f64,
) {
    let height = logical_height(&ui.view);
    let areas = crate::floating::monitor_areas();
    let (logical_x, logical_y) = match position {
        Some(pos) => crate::floating::validate_floating_position(pos, &areas, height),
        None => {
            let current = current_logical_position(hwnd, scale);
            crate::floating::validate_floating_position(Some(current), &areas, height)
        }
    };
    let width_px = (crate::floating::FLOATING_WIDTH * scale).round().max(1.0) as i32;
    let height_px = (height * scale).round().max(1.0) as i32;
    let x_px = (logical_x * scale).round() as i32;
    let y_px = (logical_y * scale).round() as i32;
    unsafe {
        render_layered(hwnd, ui, x_px, y_px, width_px, height_px, scale);
    }
}

fn current_logical_position(hwnd: HWND, scale: f64) -> (f64, f64) {
    let mut rect = RECT::default();
    unsafe {
        let _ = GetWindowRect(hwnd, &mut rect);
    }
    (rect.left as f64 / scale, rect.top as f64 / scale)
}

fn dpi_scale(hwnd: HWND) -> f64 {
    unsafe {
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut dpi_x = 0u32;
        let mut dpi_y = 0u32;
        if GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y).is_ok() && dpi_x > 0
        {
            return dpi_x as f64 / 96.0;
        }
        let dpi = GetDpiForWindow(hwnd);
        if dpi > 0 {
            dpi as f64 / 96.0
        } else {
            1.0
        }
    }
}

fn saved_logical_position(app: &AppHandle) -> Option<(f64, f64)> {
    let state = app.state::<AppState>();
    let settings = state.settings.lock().ok()?;
    let value = settings.get("floating_position")?;
    Some((value.get("x")?.as_f64()?, value.get("y")?.as_f64()?))
}

fn resolve_dark(app: &AppHandle, settings: &Value) -> bool {
    match settings.get("theme").and_then(Value::as_str).unwrap_or("system") {
        "dark" => true,
        "light" => false,
        _ => app
            .get_webview_window("main")
            .and_then(|window| window.theme().ok())
            .map(|theme| theme == Theme::Dark)
            .unwrap_or(false),
    }
}

fn logical_height(view: &FloatingView) -> f64 {
    let height = match view {
        FloatingView::Placeholder(_) => 36.0,
        FloatingView::Balances(rows) => {
            let count = rows.len().max(1) as f64;
            16.0 + count * 15.0 + (count - 1.0) * 2.0
        }
        FloatingView::Quotas(rows) => {
            let count = rows.len().max(1) as f64;
            16.0 + count * 13.5 + (count - 1.0) * 4.0
        }
    };
    height.clamp(
        crate::floating::FLOATING_MIN_HEIGHT,
        crate::floating::FLOATING_MAX_HEIGHT,
    )
}

fn convert_view(data: &Value) -> FloatingView {
    if !data.is_object() {
        return FloatingView::Placeholder("--".to_string());
    }
    if let Some(placeholder) = data.get("placeholder").and_then(Value::as_str) {
        if !placeholder.is_empty() {
            let text = match placeholder {
                "no_accounts" => "暂无账户",
                "no_available" => "暂无可用账户",
                _ => "--",
            };
            return FloatingView::Placeholder(text.to_string());
        }
    }
    let data_mode = data.get("data_mode").and_then(Value::as_str).unwrap_or("");
    if data_mode == "quota" {
        let windows = data
            .get("windows")
            .and_then(Value::as_array)
            .map(|items| items.as_slice())
            .unwrap_or(&[]);
        if windows.is_empty() {
            return FloatingView::Placeholder("--".to_string());
        }
        let rows = windows
            .iter()
            .take(3)
            .map(|window| {
                let label = floating_quota_label(window);
                let value = floating_quota_text(window);
                (label, value)
            })
            .collect();
        return FloatingView::Quotas(rows);
    }
    let balances = data
        .get("balances")
        .and_then(Value::as_array)
        .map(|items| items.as_slice())
        .unwrap_or(&[]);
    if balances.is_empty() {
        return FloatingView::Placeholder("--".to_string());
    }
    let rows = balances
        .iter()
        .map(|balance| {
            let currency = balance
                .get("currency")
                .and_then(Value::as_str)
                .unwrap_or("");
            let total = balance
                .get("total_balance")
                .and_then(Value::as_str)
                .unwrap_or("");
            (
                currency_symbol(currency),
                format_money(total, 2),
            )
        })
        .collect();
    FloatingView::Balances(rows)
}

fn currency_symbol(currency: &str) -> String {
    let trimmed = currency.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    match trimmed.to_ascii_uppercase().as_str() {
        "CNY" => "¥".to_string(),
        "USD" => "$".to_string(),
        _ => trimmed.to_string(),
    }
}

fn format_money(value: &str, min_fraction: usize) -> String {
    let text = value.trim();
    if text.is_empty() {
        return "--".to_string();
    }
    let (negative, unsigned) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text.strip_prefix('+').unwrap_or(text)),
    };
    let mut parts = unsigned.splitn(2, '.');
    let integer_raw = parts.next().unwrap_or("");
    let fraction_raw = parts.next().unwrap_or("");
    if integer_raw.is_empty()
        || !integer_raw.chars().all(|ch| ch.is_ascii_digit())
        || !fraction_raw.chars().all(|ch| ch.is_ascii_digit())
        || unsigned.matches('.').count() > 1
    {
        return text.to_string();
    }
    let integer = integer_raw.trim_start_matches('0');
    let integer = if integer.is_empty() { "0" } else { integer };
    let mut fraction = fraction_raw.to_string();
    while fraction.len() < min_fraction {
        fraction.push('0');
    }
    let mut grouped = String::new();
    let chars: Vec<char> = integer.chars().collect();
    for (index, ch) in chars.iter().enumerate() {
        if index > 0 && (chars.len() - index).is_multiple_of(3) {
            grouped.push(',');
        }
        grouped.push(*ch);
    }
    let is_zero = integer == "0" && fraction.chars().all(|ch| ch == '0');
    let sign = if negative && !is_zero { "-" } else { "" };
    if fraction.is_empty() {
        format!("{sign}{grouped}")
    } else {
        format!("{sign}{grouped}.{fraction}")
    }
}

fn remaining_percent(window: &Value) -> Option<f64> {
    window
        .get("remaining_percent")
        .and_then(Value::as_str)?
        .trim()
        .parse::<f64>()
        .ok()
}

fn format_percent(value: Option<f64>) -> String {
    let Some(parsed) = value.filter(|item| item.is_finite()) else {
        return "--".to_string();
    };
    let rounded = (parsed * 100.0).round() / 100.0;
    if (rounded.fract()).abs() < 1e-9 {
        format!("{}%", rounded as i64)
    } else {
        let mut text = format!("{rounded:.2}");
        while text.ends_with('0') {
            text.pop();
        }
        if text.ends_with('.') {
            text.pop();
        }
        format!("{text}%")
    }
}

fn floating_quota_label(window: &Value) -> String {
    let key = window
        .get("window_key")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    match key.as_str() {
        "5h" => return "5H".to_string(),
        "weekly" => return "7D".to_string(),
        "monthly_tools" => return "MCP".to_string(),
        _ => {}
    }
    let label = window
        .get("window_label")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .or_else(|| window.get("window_key").and_then(Value::as_str))
        .unwrap_or("--");
    label.chars().take(4).collect()
}

fn floating_quota_text(window: &Value) -> String {
    if let Some(value) = window.get("remaining_value").and_then(Value::as_str) {
        if !value.trim().is_empty() {
            return format_money(value, 0);
        }
    }
    format_percent(remaining_percent(window))
}

fn amount_font_size(text: &str, base: f32) -> f32 {
    let length = text.chars().count();
    if length >= 17 {
        6.0
    } else if length >= 15 {
        7.0
    } else if length >= 13 {
        8.0
    } else if length >= 11 {
        9.0
    } else if length >= 9 {
        10.5
    } else {
        base
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe fn render_layered(
    hwnd: HWND,
    ui: &FloatingUi,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    scale: f64,
) {
    let screen_dc = GetDC(None);
    let mem_dc = CreateCompatibleDC(Some(screen_dc));
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            biSizeImage: 0,
            biXPelsPerMeter: 0,
            biYPelsPerMeter: 0,
            biClrUsed: 0,
            biClrImportant: 0,
        },
        ..Default::default()
    };
    let mut bits: *mut c_void = null_mut();
    let Ok(bitmap) = CreateDIBSection(
        Some(mem_dc),
        &info,
        DIB_RGB_COLORS,
        &mut bits,
        None,
        0,
    ) else {
        let _ = DeleteDC(mem_dc);
        ReleaseDC(None, screen_dc);
        return;
    };
    let old = SelectObject(mem_dc, bitmap.into());

    let mut gp_bitmap: GpBitmap = null_mut();
    let stride = width * 4;
    if gdiplus::GdipCreateBitmapFromScan0(
        width,
        height,
        stride,
        PIXEL_FORMAT_32BPP_PARGB,
        bits as *mut u8,
        &mut gp_bitmap,
    ) == 0
    {
        let mut graphics: GpGraphics = null_mut();
        if gdiplus::GdipGetImageGraphicsContext(gp_bitmap, &mut graphics) == 0 {
            gdiplus::GdipSetSmoothingMode(graphics, 4);
            gdiplus::GdipSetTextRenderingHint(graphics, 3);
            gdiplus::GdipSetPixelOffsetMode(graphics, 2);
            gdiplus::GdipGraphicsClear(graphics, 0);
            draw_content(graphics, ui, scale as f32, width as f32, height as f32);
            gdiplus::GdipDeleteGraphics(graphics);
        }
        gdiplus::GdipDisposeImage(gp_bitmap);
    }

    let destination = POINT { x, y };
    let size = SIZE {
        cx: width,
        cy: height,
    };
    let source = POINT { x: 0, y: 0 };
    let blend = BLENDFUNCTION {
        BlendOp: AC_SRC_OVER as u8,
        BlendFlags: 0,
        SourceConstantAlpha: 255,
        AlphaFormat: AC_SRC_ALPHA as u8,
    };
    let _ = UpdateLayeredWindow(
        hwnd,
        Some(screen_dc),
        Some(&destination),
        Some(&size),
        Some(mem_dc),
        Some(&source),
        COLORREF(0),
        Some(&blend),
        ULW_ALPHA,
    );

    SelectObject(mem_dc, old);
    let _ = DeleteObject(bitmap.into());
    let _ = DeleteDC(mem_dc);
    ReleaseDC(None, screen_dc);
}

unsafe fn draw_content(graphics: GpGraphics, ui: &FloatingUi, scale: f32, width: f32, height: f32) {
    let palette = if ui.dark {
        Palette {
            panel: 0xFF11_1B2E,
            border: 0xD1_2C4060,
            text: 0xFFE6_EDF8,
            text3: 0xFF5C_6780,
        }
    } else {
        Palette {
            panel: 0xEBFF_FFFF,
            border: 0x241E_3250,
            text: 0xFF1A_202C,
            text3: 0xFF71_8096,
        }
    };
    let inset = 0.5 * scale;
    let radius = 8.0 * scale;
    let path = round_rect_path(inset, inset, width - 2.0 * inset, height - 2.0 * inset, radius);
    if !path.is_null() {
        let brush = solid_brush(palette.panel);
        if !brush.is_null() {
            gdiplus::GdipFillPath(graphics, brush, path);
            gdiplus::GdipDeleteBrush(brush);
        }
        let pen = create_pen(palette.border, scale);
        if !pen.is_null() {
            gdiplus::GdipDrawPath(graphics, pen, path);
            gdiplus::GdipDeletePen(pen);
        }
        gdiplus::GdipDeletePath(path);
    }

    let pad_x = 8.0 * scale;
    let content_width = width - 2.0 * pad_x;
    match &ui.view {
        FloatingView::Placeholder(text) => {
            let font = create_font("Microsoft YaHei", 9.5 * scale, false);
            if !font.is_null() {
                draw_text(
                    graphics,
                    text,
                    font,
                    palette.text3,
                    pad_x,
                    0.0,
                    content_width,
                    height,
                    1,
                );
                gdiplus::GdipDeleteFont(font);
            }
        }
        FloatingView::Balances(rows) => {
            let count = rows.len().max(1) as f32;
            let row_height = 15.0 * scale;
            let gap = 2.0 * scale;
            let total = count * row_height + (count - 1.0) * gap;
            let mut row_y = (height - total) / 2.0;
            let small = create_font("Consolas", 9.0 * scale, false);
            for (symbol, amount) in rows {
                let amount_font =
                    create_font("Consolas", amount_font_size(amount, 12.0) * scale, true);
                draw_pair_row(
                    graphics,
                    symbol,
                    amount,
                    small,
                    amount_font,
                    palette,
                    pad_x,
                    row_y,
                    content_width,
                    row_height,
                    4.0 * scale,
                );
                if !amount_font.is_null() {
                    gdiplus::GdipDeleteFont(amount_font);
                }
                row_y += row_height + gap;
            }
            if !small.is_null() {
                gdiplus::GdipDeleteFont(small);
            }
        }
        FloatingView::Quotas(rows) => {
            let count = rows.len().max(1) as f32;
            let row_height = 13.5 * scale;
            let gap = 4.0 * scale;
            let total = count * row_height + (count - 1.0) * gap;
            let mut row_y = (height - total) / 2.0;
            let label_font = create_font("Consolas", 9.0 * scale, false);
            for (label, value) in rows {
                let value_font =
                    create_font("Consolas", amount_font_size(value, 11.0) * scale, true);
                draw_pair_row(
                    graphics,
                    label,
                    value,
                    label_font,
                    value_font,
                    palette,
                    pad_x,
                    row_y,
                    content_width,
                    row_height,
                    5.0 * scale,
                );
                if !value_font.is_null() {
                    gdiplus::GdipDeleteFont(value_font);
                }
                row_y += row_height + gap;
            }
            if !label_font.is_null() {
                gdiplus::GdipDeleteFont(label_font);
            }
        }
    }
}

#[derive(Clone, Copy)]
struct Palette {
    panel: u32,
    border: u32,
    text: u32,
    text3: u32,
}

#[allow(clippy::too_many_arguments)]
unsafe fn draw_pair_row(
    graphics: GpGraphics,
    left: &str,
    right: &str,
    left_font: GpFont,
    right_font: GpFont,
    palette: Palette,
    pad_x: f32,
    row_y: f32,
    content_width: f32,
    row_height: f32,
    gap: f32,
) {
    if left_font.is_null() || right_font.is_null() {
        return;
    }
    let left_width = measure_text(graphics, left, left_font);
    let right_width = measure_text(graphics, right, right_font);
    let total = left_width + gap + right_width;
    let mut x = pad_x + (content_width - total) / 2.0;
    if x < pad_x {
        x = pad_x;
    }
    draw_text(
        graphics,
        left,
        left_font,
        palette.text3,
        x,
        row_y,
        left_width + 2.0,
        row_height,
        0,
    );
    draw_text(
        graphics,
        right,
        right_font,
        palette.text,
        x + left_width + gap,
        row_y,
        right_width + 2.0,
        row_height,
        0,
    );
}

unsafe fn round_rect_path(x: f32, y: f32, width: f32, height: f32, radius: f32) -> GpPath {
    let mut path: GpPath = null_mut();
    if gdiplus::GdipCreatePath(0, &mut path) != 0 {
        return null_mut();
    }
    let diameter = radius * 2.0;
    gdiplus::GdipAddPathArc(path, x, y, diameter, diameter, 180.0, 90.0);
    gdiplus::GdipAddPathArc(path, x + width - diameter, y, diameter, diameter, 270.0, 90.0);
    gdiplus::GdipAddPathArc(
        path,
        x + width - diameter,
        y + height - diameter,
        diameter,
        diameter,
        0.0,
        90.0,
    );
    gdiplus::GdipAddPathArc(path, x, y + height - diameter, diameter, diameter, 90.0, 90.0);
    gdiplus::GdipClosePathFigure(path);
    path
}

unsafe fn solid_brush(color: u32) -> GpBrush {
    let mut brush: GpBrush = null_mut();
    if gdiplus::GdipCreateSolidFill(color, &mut brush) == 0 {
        brush
    } else {
        null_mut()
    }
}

unsafe fn create_pen(color: u32, width: f32) -> GpPen {
    let mut pen: GpPen = null_mut();
    if gdiplus::GdipCreatePen1(color, width, 2, &mut pen) == 0 {
        pen
    } else {
        null_mut()
    }
}

unsafe fn create_font(family_name: &str, size: f32, bold: bool) -> GpFont {
    let name = wide(family_name);
    let mut family: GpFontFamily = null_mut();
    if gdiplus::GdipCreateFontFamilyFromName(PCWSTR(name.as_ptr()), null_mut(), &mut family) != 0
    {
        return null_mut();
    }
    let mut font: GpFont = null_mut();
    let style = if bold { 1 } else { 0 };
    let status = gdiplus::GdipCreateFont(family, size, style, 2, &mut font);
    gdiplus::GdipDeleteFontFamily(family);
    if status == 0 {
        font
    } else {
        null_mut()
    }
}

unsafe fn make_format(align: i32) -> GpStringFormat {
    let mut format: GpStringFormat = null_mut();
    if gdiplus::GdipCreateStringFormat(0, 0, &mut format) != 0 {
        return null_mut();
    }
    gdiplus::GdipSetStringFormatAlign(format, align);
    gdiplus::GdipSetStringFormatLineAlign(format, 1);
    gdiplus::GdipSetStringFormatFlags(format, 0x5000);
    format
}

unsafe fn measure_text(graphics: GpGraphics, text: &str, font: GpFont) -> f32 {
    let format = make_format(0);
    if format.is_null() {
        return text.chars().count() as f32 * 6.0;
    }
    let data = wide(text);
    let layout = GpRectF {
        X: 0.0,
        Y: 0.0,
        Width: 1000.0,
        Height: 100.0,
    };
    let mut bounds = GpRectF::default();
    let mut fitted = 0i32;
    let mut lines = 0i32;
    let status = gdiplus::GdipMeasureString(
        graphics,
        PCWSTR(data.as_ptr()),
        (data.len() - 1) as i32,
        font,
        &layout,
        format,
        &mut bounds,
        &mut fitted,
        &mut lines,
    );
    gdiplus::GdipDeleteStringFormat(format);
    if status == 0 && bounds.Width > 0.0 {
        bounds.Width
    } else {
        text.chars().count() as f32 * 6.0
    }
}

#[allow(clippy::too_many_arguments)]
unsafe fn draw_text(
    graphics: GpGraphics,
    text: &str,
    font: GpFont,
    color: u32,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    align: i32,
) {
    if font.is_null() || text.is_empty() {
        return;
    }
    let format = make_format(align);
    if format.is_null() {
        return;
    }
    let brush = solid_brush(color);
    if !brush.is_null() {
        let data = wide(text);
        let layout = GpRectF {
            X: x,
            Y: y,
            Width: width,
            Height: height,
        };
        gdiplus::GdipDrawString(
            graphics,
            PCWSTR(data.as_ptr()),
            (data.len() - 1) as i32,
            font,
            &layout,
            format,
            brush,
        );
        gdiplus::GdipDeleteBrush(brush);
    }
    gdiplus::GdipDeleteStringFormat(format);
}

type GpGraphics = *mut c_void;
type GpBitmap = *mut c_void;
type GpBrush = *mut c_void;
type GpPen = *mut c_void;
type GpPath = *mut c_void;
type GpFont = *mut c_void;
type GpFontFamily = *mut c_void;
type GpStringFormat = *mut c_void;

const PIXEL_FORMAT_32BPP_PARGB: i32 = 0x000E_200B;

#[repr(C)]
struct GdiplusStartupInput {
    GdiplusVersion: u32,
    DebugEventCallback: *mut c_void,
    SuppressBackgroundThread: i32,
    SuppressExternalCodecs: i32,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct GpRectF {
    X: f32,
    Y: f32,
    Width: f32,
    Height: f32,
}

mod gdiplus {
    use super::*;

    #[link(name = "gdiplus")]
    extern "system" {
        pub fn GdiplusStartup(
            token: *mut usize,
            input: *const GdiplusStartupInput,
            output: *mut c_void,
        ) -> i32;
        pub fn GdipCreateBitmapFromScan0(
            width: i32,
            height: i32,
            stride: i32,
            format: i32,
            scan0: *mut u8,
            bitmap: *mut GpBitmap,
        ) -> i32;
        pub fn GdipDisposeImage(image: *mut c_void) -> i32;
        pub fn GdipGetImageGraphicsContext(
            image: GpBitmap,
            graphics: *mut GpGraphics,
        ) -> i32;
        pub fn GdipDeleteGraphics(graphics: GpGraphics) -> i32;
        pub fn GdipGraphicsClear(graphics: GpGraphics, color: u32) -> i32;
        pub fn GdipSetSmoothingMode(graphics: GpGraphics, mode: i32) -> i32;
        pub fn GdipSetTextRenderingHint(graphics: GpGraphics, hint: i32) -> i32;
        pub fn GdipSetPixelOffsetMode(graphics: GpGraphics, mode: i32) -> i32;
        pub fn GdipCreatePath(fill_mode: i32, path: *mut GpPath) -> i32;
        pub fn GdipAddPathArc(
            path: GpPath,
            x: f32,
            y: f32,
            width: f32,
            height: f32,
            start: f32,
            sweep: f32,
        ) -> i32;
        pub fn GdipClosePathFigure(path: GpPath) -> i32;
        pub fn GdipDeletePath(path: GpPath) -> i32;
        pub fn GdipCreateSolidFill(color: u32, brush: *mut GpBrush) -> i32;
        pub fn GdipDeleteBrush(brush: GpBrush) -> i32;
        pub fn GdipFillPath(graphics: GpGraphics, brush: GpBrush, path: GpPath) -> i32;
        pub fn GdipCreatePen1(
            color: u32,
            width: f32,
            unit: i32,
            pen: *mut GpPen,
        ) -> i32;
        pub fn GdipDeletePen(pen: GpPen) -> i32;
        pub fn GdipDrawPath(graphics: GpGraphics, pen: GpPen, path: GpPath) -> i32;
        pub fn GdipCreateFontFamilyFromName(
            name: PCWSTR,
            collection: *mut c_void,
            family: *mut GpFontFamily,
        ) -> i32;
        pub fn GdipDeleteFontFamily(family: GpFontFamily) -> i32;
        pub fn GdipCreateFont(
            family: GpFontFamily,
            em_size: f32,
            style: i32,
            unit: i32,
            font: *mut GpFont,
        ) -> i32;
        pub fn GdipDeleteFont(font: GpFont) -> i32;
        pub fn GdipCreateStringFormat(
            attrs: i32,
            language: u16,
            format: *mut GpStringFormat,
        ) -> i32;
        pub fn GdipSetStringFormatAlign(format: GpStringFormat, align: i32) -> i32;
        pub fn GdipSetStringFormatLineAlign(format: GpStringFormat, align: i32) -> i32;
        pub fn GdipSetStringFormatFlags(format: GpStringFormat, flags: i32) -> i32;
        pub fn GdipDeleteStringFormat(format: GpStringFormat) -> i32;
        pub fn GdipDrawString(
            graphics: GpGraphics,
            string: PCWSTR,
            length: i32,
            font: GpFont,
            layout_rect: *const GpRectF,
            format: GpStringFormat,
            brush: GpBrush,
        ) -> i32;
        pub fn GdipMeasureString(
            graphics: GpGraphics,
            string: PCWSTR,
            length: i32,
            font: GpFont,
            layout_rect: *const GpRectF,
            format: GpStringFormat,
            bounding_box: *mut GpRectF,
            codepoints_fitted: *mut i32,
            lines_filled: *mut i32,
        ) -> i32;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn currency_symbol_maps_known_and_keeps_unknown() {
        assert_eq!(currency_symbol("CNY"), "¥");
        assert_eq!(currency_symbol("usd"), "$");
        assert_eq!(currency_symbol("EUR"), "EUR");
        assert_eq!(currency_symbol("  "), "");
    }

    #[test]
    fn format_money_groups_and_pads() {
        assert_eq!(format_money("128.6", 2), "128.60");
        assert_eq!(format_money("1234567.8", 2), "1,234,567.80");
        assert_eq!(format_money("-0.00", 2), "0.00");
        assert_eq!(format_money("12", 0), "12");
        assert_eq!(format_money("bad-value", 2), "bad-value");
        assert_eq!(format_money("", 2), "--");
    }

    #[test]
    fn format_percent_rounds_and_strips_zeros() {
        assert_eq!(format_percent(Some(12.0)), "12%");
        assert_eq!(format_percent(Some(12.34)), "12.34%");
        assert_eq!(format_percent(None), "--");
    }

    #[test]
    fn quota_label_prefers_known_keys() {
        assert_eq!(floating_quota_label(&json!({"window_key": "5h"})), "5H");
        assert_eq!(floating_quota_label(&json!({"window_key": "weekly"})), "7D");
        assert_eq!(
            floating_quota_label(&json!({"window_key": "monthly_tools"})),
            "MCP"
        );
        assert_eq!(
            floating_quota_label(&json!({"window_label": "自定义标签"})),
            "自定义标"
        );
    }

    #[test]
    fn amount_font_size_uses_length_thresholds() {
        assert_eq!(amount_font_size("12345678", 12.0), 12.0);
        assert_eq!(amount_font_size("123456789", 12.0), 10.5);
        assert_eq!(amount_font_size("12345678901", 12.0), 9.0);
        assert_eq!(amount_font_size("1234567890123", 12.0), 8.0);
        assert_eq!(amount_font_size("123456789012345", 12.0), 7.0);
        assert_eq!(amount_font_size("12345678901234567", 12.0), 6.0);
    }

    #[test]
    fn convert_view_handles_placeholder_balance_and_quota() {
        assert_eq!(
            convert_view(&json!({"placeholder": "no_accounts"})),
            FloatingView::Placeholder("暂无账户".to_string())
        );
        assert_eq!(
            convert_view(&json!({
                "data_mode": "balance",
                "balances": [
                    {"currency": "CNY", "total_balance": "128.60"},
                    {"currency": "USD", "total_balance": "5.2"}
                ]
            })),
            FloatingView::Balances(vec![
                ("¥".to_string(), "128.60".to_string()),
                ("$".to_string(), "5.20".to_string()),
            ])
        );
        assert_eq!(
            convert_view(&json!({
                "data_mode": "quota",
                "windows": [
                    {"window_key": "5h", "remaining_percent": "12.00"},
                    {"window_key": "weekly", "remaining_percent": "19.00"}
                ]
            })),
            FloatingView::Quotas(vec![
                ("5H".to_string(), "12%".to_string()),
                ("7D".to_string(), "19%".to_string()),
            ])
        );
    }

    #[test]
    fn logical_height_follows_rows() {
        assert_eq!(logical_height(&FloatingView::Placeholder("--".to_string())), 36.0);
        assert_eq!(
            logical_height(&FloatingView::Balances(vec![
                ("¥".to_string(), "1.00".to_string()),
                ("$".to_string(), "2.00".to_string()),
            ])),
            48.0
        );
        assert_eq!(
            logical_height(&FloatingView::Quotas(vec![
                ("5H".to_string(), "12%".to_string()),
                ("7D".to_string(), "19%".to_string()),
            ])),
            47.0
        );
    }
}
