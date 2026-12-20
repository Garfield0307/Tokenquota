use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::state::AppState;

const API_TIMEOUT_MS: u64 = 10_000;

#[tauri::command]
pub async fn api_request(
    app: AppHandle,
    window: WebviewWindow,
    method: String,
    path: String,
    body: Option<Value>,
) -> Value {
    if !matches!(window.label(), "main" | "floating") {
        return json!({ "code": 10001, "message": "未授权的调用方", "data": null });
    }
    let method_upper = method.to_ascii_uppercase();
    if !matches!(method_upper.as_str(), "GET" | "POST" | "PUT" | "PATCH" | "DELETE")
        || !valid_api_path(&path)
    {
        return json!({ "code": 10001, "message": "请求参数非法", "data": null });
    }

    let state = app.state::<AppState>();
    let result = state
        .sidecar
        .request(&method_upper, &path, body.as_ref(), API_TIMEOUT_MS)
        .await;
    let succeeded = result.get("code").and_then(Value::as_i64) == Some(0);
    if succeeded {
        if method_upper == "PATCH" && path == "/api/v1/settings" {
            if let Some(settings) = result.get("data").filter(|value| value.is_object()) {
                let keys: Vec<String> = body
                    .as_ref()
                    .and_then(Value::as_object)
                    .map(|map| map.keys().cloned().collect())
                    .unwrap_or_default();
                crate::windows::apply_settings_snapshot(&app, settings, Some(keys.as_slice()));
            }
        } else if method_upper == "POST" && path == "/api/v1/settings/reset" {
            if let Some(settings) = result.get("data").filter(|value| value.is_object()) {
                let keys = ["theme", "floating_visible", "auto_start"];
                crate::windows::apply_settings_snapshot(&app, settings, Some(&keys[..]));
            }
        } else if method_upper == "POST" && path == "/api/v1/diagnostics/export" {
            if let Some(export_path) = result.pointer("/data/path").and_then(Value::as_str) {
                if let Ok(mut last) = state.last_export.lock() {
                    *last = Some(PathBuf::from(export_path));
                }
            }
        }
    }
    result
}

#[tauri::command]
pub fn proto_status(app: AppHandle) -> Value {
    let state = app.state::<AppState>();
    let mut status = state.sidecar.status_json();
    if let Some(object) = status.as_object_mut() {
        object.insert("ready".to_string(), json!(state.ready.load(Ordering::SeqCst)));
        object.insert(
            "uptimeMs".to_string(),
            json!(state.startup.elapsed().as_millis() as u64),
        );
    }
    status
}

fn valid_api_path(path: &str) -> bool {
    if !path.starts_with("/api/") || path.len() > 2048 {
        return false;
    }
    if path.starts_with("//")
        || path.contains("://")
        || path.contains("..")
        || path.contains('\\')
        || path.contains('#')
    {
        return false;
    }
    !path.chars().any(|ch| ch.is_control() || ch == ' ')
}

pub fn spawn_sse(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut backoff_ms: u64 = 500;
        let mut ever_connected = false;
        let stop = Arc::clone(&app.state::<AppState>().stop_sse);
        loop {
            if app.state::<AppState>().quitting.load(Ordering::SeqCst) {
                break;
            }
            let sidecar = Arc::clone(&app.state::<AppState>().sidecar);
            let Some((base_url, token)) = sidecar.connection() else {
                tokio::time::sleep(Duration::from_millis(1000)).await;
                continue;
            };
            let url = format!("{base_url}/api/v1/events");
            let response = tokio::select! {
                _ = stop.notified() => break,
                result = sidecar
                    .client()
                    .get(&url)
                    .bearer_auth(&token)
                    .header("Accept", "text/event-stream")
                    .send() => result,
            };

            if let Ok(response) = response {
                if response.status().is_success() {
                    backoff_ms = 500;
                    if ever_connected {
                        let _ = app.emit("tq:resync", json!({}));
                        crate::windows::refresh_settings(&app).await;
                        crate::native_floating::refresh_async(&app);
                    }
                    ever_connected = true;
                    let mut stream = response.bytes_stream();
                    let mut buffer: Vec<u8> = Vec::new();
                    let mut should_stop = false;
                    loop {
                        let next = tokio::select! {
                            _ = stop.notified() => {
                                should_stop = true;
                                None
                            }
                            chunk = stream.next() => chunk,
                        };
                        let Some(chunk) = next else {
                            break;
                        };
                        match chunk {
                            Ok(bytes) => {
                                buffer.extend_from_slice(&bytes);
                                while let Some(position) = find_double_newline(&buffer) {
                                    let block: Vec<u8> = buffer.drain(..position + 2).collect();
                                    let text = String::from_utf8_lossy(&block);
                                    handle_sse_block(&app, &text);
                                }
                                if buffer.len() > 1_000_000 {
                                    buffer.clear();
                                }
                            }
                            Err(_) => break,
                        }
                    }
                    if should_stop {
                        break;
                    }
                }
            }

            if app.state::<AppState>().quitting.load(Ordering::SeqCst) {
                break;
            }
            tokio::select! {
                _ = stop.notified() => break,
                _ = tokio::time::sleep(Duration::from_millis(backoff_ms)) => {}
            }
            backoff_ms = (backoff_ms * 2).min(30_000);
        }
    });
}

fn find_double_newline(buffer: &[u8]) -> Option<usize> {
    buffer.windows(2).position(|pair| pair == b"\n\n")
}

fn handle_sse_block(app: &AppHandle, block: &str) {
    let mut data_lines: Vec<&str> = Vec::new();
    for line in block.lines() {
        if let Some(rest) = line.strip_prefix("data:") {
            data_lines.push(rest.trim_start());
        }
    }
    if data_lines.is_empty() {
        return;
    }
    let payload = data_lines.join("\n");
    let Ok(envelope) = serde_json::from_str::<Value>(&payload) else {
        return;
    };
    if envelope.get("event").and_then(Value::as_str).is_none() {
        return;
    }
    let event = envelope
        .get("event")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let _ = app.emit("tq:event", envelope.clone());
    if event == "notification" {
        if let Some(data) = envelope.get("data") {
            crate::notifications::show_from_event(app, data);
        }
    } else if event == "floating_updated" {
        crate::native_floating::refresh_async(app);
    } else if event == "settings_updated" {
        if let Some(data) = envelope.get("data") {
            if let Some(settings) = data.get("settings").filter(|value| value.is_object()) {
                let keys: Vec<String> = data
                    .get("changed_keys")
                    .and_then(Value::as_array)
                    .map(|items| {
                        items
                            .iter()
                            .filter_map(|item| item.as_str().map(String::from))
                            .collect()
                    })
                    .unwrap_or_default();
                if keys.is_empty() {
                    crate::windows::apply_settings_snapshot(app, settings, None::<&[&str]>);
                } else {
                    crate::windows::apply_settings_snapshot(app, settings, Some(keys.as_slice()));
                }
            }
        }
    }
}
