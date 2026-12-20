use std::sync::atomic::Ordering;
use std::sync::Arc;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::state::{AppState, NotificationTarget};

const MAX_TRACKED_NOTIFICATIONS: usize = 64;

pub fn install_action_handler(app: &AppHandle) {
    let handle = app.clone();
    let result = app.notification().on_action(move |performed| {
        let action = performed.action_id();
        if action != "tap" && action != "default" {
            return;
        }
        let notification_id = performed.notification().map(|item| item.id());
        let target = {
            let state = handle.state::<AppState>();
            let Ok(mut targets) = state.notification_targets.lock() else {
                return;
            };
            notification_id
                .and_then(|id| targets.remove(&id))
                .unwrap_or(NotificationTarget::Main)
        };
        let app_handle = handle.clone();
        tauri::async_runtime::spawn(async move {
            activate(&app_handle, target).await;
        });
    });
    if let Err(err) = result {
        crate::logging::error(
            app,
            "notification",
            "notification_action_handler_failed",
            "注册通知点击处理器失败",
            json!({ "reason": err.to_string() }),
        );
    }
}

pub fn show_from_event(app: &AppHandle, data: &Value) {
    let title = data
        .get("title")
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .unwrap_or("TokenQuota");
    let body = data.get("body").and_then(Value::as_str).unwrap_or("");
    let target = parse_target(data.get("target"));
    show_notification(app, title, body, target);
}

pub fn show_simple(app: &AppHandle, title: &str, body: &str) {
    show_notification(app, title, body, NotificationTarget::Main);
}

fn show_notification(app: &AppHandle, title: &str, body: &str, target: NotificationTarget) {
    let id = {
        let state = app.state::<AppState>();
        let id = state.next_notification_id.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut targets) = state.notification_targets.lock() {
            if targets.len() >= MAX_TRACKED_NOTIFICATIONS {
                if let Some(oldest) = targets.keys().min().copied() {
                    targets.remove(&oldest);
                }
            }
            targets.insert(id, target);
        }
        id
    };
    if let Err(err) = app
        .notification()
        .builder()
        .id(id)
        .title(title)
        .body(body)
        .show()
    {
        crate::logging::warn(
            app,
            "notification",
            "notification_send_result",
            "系统通知发送失败",
            json!({
                "result": "failed",
                "notification_id": id.to_string(),
                "reason": err.to_string(),
            }),
        );
    } else {
        crate::logging::info(app, "notification", "notification_send_result", "系统通知已发送");
    }
}

fn parse_target(value: Option<&Value>) -> NotificationTarget {
    let Some(value) = value else {
        return NotificationTarget::Main;
    };
    if value.get("type").and_then(Value::as_str) == Some("account") {
        if let Some(account_id) = value.get("account_id").and_then(Value::as_str) {
            if valid_account_id(account_id) {
                return NotificationTarget::Account(account_id.to_string());
            }
        }
    }
    NotificationTarget::Main
}

fn valid_account_id(account_id: &str) -> bool {
    !account_id.is_empty()
        && account_id.len() <= 128
        && account_id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
}

async fn activate(app: &AppHandle, target: NotificationTarget) {
    crate::windows::show_main_window(app);
    match target {
        NotificationTarget::Main => navigate(app, json!({ "page": "dashboard" })),
        NotificationTarget::Account(account_id) => {
            if !valid_account_id(&account_id) {
                navigate_notice(app, "account_unavailable", "无法打开账号详情");
                return;
            }
            let sidecar = {
                let state = app.state::<AppState>();
                Arc::clone(&state.sidecar)
            };
            let path = format!("/api/v1/accounts/{account_id}");
            let result = sidecar.request("GET", &path, None, 10_000).await;
            let code = result.get("code").and_then(Value::as_i64).unwrap_or(50000);
            if code == 0 {
                navigate(
                    app,
                    json!({ "page": "detail", "account_id": account_id }),
                );
            } else if code == 11003 {
                navigate_notice(app, "account_not_found", "账号不存在");
            } else {
                let message = result
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("无法打开账号详情");
                navigate_notice(app, "account_unavailable", message);
            }
        }
    }
}

fn navigate_notice(app: &AppHandle, code: &str, message: &str) {
    navigate(
        app,
        json!({
            "page": "dashboard",
            "notice": { "code": code, "message": message }
        }),
    );
}

fn navigate(app: &AppHandle, payload: Value) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.emit("tq:ui:navigate", payload);
    }
}
