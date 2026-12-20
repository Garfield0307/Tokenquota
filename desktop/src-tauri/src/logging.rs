use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};

use crate::state::AppState;

const MAX_PENDING: usize = 200;
const BATCH_SIZE: usize = 20;
const LOG_TIMEOUT_MS: u64 = 2_000;
const ALLOWED_FIELDS: &[&str] = &[
    "account_id",
    "platform",
    "trigger_source",
    "duration_ms",
    "http_status",
    "error_type",
    "retry_count",
    "notification_id",
    "notification_type",
    "result",
    "reason",
    "state",
    "window",
    "stage",
];
const LEVELS: &[&str] = &["ERROR", "WARN", "INFO", "DEBUG"];
const MODULES: &[&str] = &["notification", "floating", "window", "system"];

pub struct LogBuffer {
    pending: Mutex<VecDeque<Value>>,
    ready: AtomicBool,
    flushing: AtomicBool,
}

impl LogBuffer {
    pub fn new() -> Self {
        Self {
            pending: Mutex::new(VecDeque::new()),
            ready: AtomicBool::new(false),
            flushing: AtomicBool::new(false),
        }
    }

    fn enqueue(&self, entry: Value) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.push_back(entry);
            while pending.len() > MAX_PENDING {
                pending.pop_front();
            }
        }
    }

    fn take_batch(&self, limit: usize) -> Vec<Value> {
        let Ok(mut pending) = self.pending.lock() else {
            return Vec::new();
        };
        let count = pending.len().min(limit);
        pending.drain(..count).collect()
    }

    fn is_pending_empty(&self) -> bool {
        self.pending
            .lock()
            .map(|pending| pending.is_empty())
            .unwrap_or(true)
    }

    fn schedule_flush(self: &Arc<Self>, app: AppHandle) {
        if !self.ready.load(Ordering::SeqCst) || self.is_pending_empty() {
            return;
        }
        if self.flushing.swap(true, Ordering::SeqCst) {
            return;
        }
        let logs = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            loop {
                let batch = logs.take_batch(BATCH_SIZE);
                if batch.is_empty() {
                    break;
                }
                if !logs.ready.load(Ordering::SeqCst) {
                    for entry in batch {
                        logs.enqueue(entry);
                    }
                    break;
                }
                let sidecar = {
                    let state = app.state::<AppState>();
                    Arc::clone(&state.sidecar)
                };
                for entry in batch {
                    let _ = sidecar
                        .request("POST", "/api/v1/internal/logs", Some(&entry), LOG_TIMEOUT_MS)
                        .await;
                }
            }
            logs.flushing.store(false, Ordering::SeqCst);
            if logs.ready.load(Ordering::SeqCst) && !logs.is_pending_empty() {
                logs.schedule_flush(app.clone());
            }
        });
    }
}

pub fn set_ready(app: &AppHandle, ready: bool) {
    let logs = {
        let state = app.state::<AppState>();
        Arc::clone(&state.logs)
    };
    logs.ready.store(ready, Ordering::SeqCst);
    if ready {
        logs.schedule_flush(app.clone());
    }
}

pub fn info(app: &AppHandle, module: &str, event: &str, message: &str) {
    log(app, "INFO", module, event, message, json!({}));
}

pub fn warn(app: &AppHandle, module: &str, event: &str, message: &str, fields: Value) {
    log(app, "WARN", module, event, message, fields);
}

pub fn error(app: &AppHandle, module: &str, event: &str, message: &str, fields: Value) {
    log(app, "ERROR", module, event, message, fields);
}

pub fn log(app: &AppHandle, level: &str, module: &str, event: &str, message: &str, fields: Value) {
    let entry = sanitize_entry(level, module, event, message, fields);
    let logs = {
        let state = app.state::<AppState>();
        Arc::clone(&state.logs)
    };
    logs.enqueue(entry);
    logs.schedule_flush(app.clone());
}

pub async fn flush_now(app: &AppHandle) {
    let logs = {
        let state = app.state::<AppState>();
        Arc::clone(&state.logs)
    };
    let sidecar = {
        let state = app.state::<AppState>();
        Arc::clone(&state.sidecar)
    };
    loop {
        let batch = logs.take_batch(50);
        if batch.is_empty() {
            break;
        }
        for entry in batch {
            let _ = sidecar
                .request("POST", "/api/v1/internal/logs", Some(&entry), 800)
                .await;
        }
    }
}

pub fn install_panic_hook() {
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let raw_reason = info
            .payload()
            .downcast_ref::<&str>()
            .copied()
            .or_else(|| info.payload().downcast_ref::<String>().map(|value| value.as_str()))
            .unwrap_or("unknown");
        let reason = truncate_chars(&redact(raw_reason), 300);
        let log_dir = crate::sidecar::resolve_data_dir().join("logs");
        let _ = fs::create_dir_all(&log_dir);
        if let Ok(mut file) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_dir.join("desktop-panic.log"))
        {
            let timestamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|duration| duration.as_secs())
                .unwrap_or(0);
            let _ = writeln!(file, "{timestamp} {reason}");
        }
        default_hook(info);
    }));
}

pub(crate) fn sanitize_entry(
    level: &str,
    module: &str,
    event: &str,
    message: &str,
    fields: Value,
) -> Value {
    let level_upper = level.to_ascii_uppercase();
    let clean_level = if LEVELS.contains(&level_upper.as_str()) {
        level_upper
    } else {
        "INFO".to_string()
    };
    let clean_module = if MODULES.contains(&module) {
        module.to_string()
    } else {
        "system".to_string()
    };
    let clean_event = if valid_event(event) {
        event.to_string()
    } else {
        "desktop_event".to_string()
    };
    let normalized_message = message.replace(['\r', '\n'], " ");
    let mut clean_message = truncate_chars(&redact(normalized_message.trim()), 500);
    if clean_message.is_empty() {
        clean_message = clean_event.clone();
    }
    let mut clean_fields = Map::new();
    if let Some(object) = fields.as_object() {
        for (key, value) in object {
            if !ALLOWED_FIELDS.contains(&key.as_str()) {
                continue;
            }
            match value {
                Value::String(text) => {
                    clean_fields.insert(
                        key.clone(),
                        Value::String(truncate_chars(&redact(text), 200)),
                    );
                }
                Value::Number(_) | Value::Bool(_) => {
                    clean_fields.insert(key.clone(), value.clone());
                }
                _ => {}
            }
        }
    }
    json!({
        "level": clean_level,
        "module": clean_module,
        "event": clean_event,
        "message": clean_message,
        "fields": Value::Object(clean_fields),
    })
}

fn valid_event(event: &str) -> bool {
    if event.is_empty() || event.len() > 64 {
        return false;
    }
    let mut chars = event.chars();
    match chars.next() {
        Some(first) if first.is_ascii_lowercase() => {}
        _ => return false,
    }
    chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_')
}

fn truncate_chars(text: &str, limit: usize) -> String {
    text.chars().take(limit).collect()
}

fn redact(text: &str) -> String {
    let mut output: Vec<String> = Vec::new();
    let mut after_bearer = false;
    for token in text.split_whitespace() {
        let lower = token.to_ascii_lowercase();
        if after_bearer {
            output.push("[redacted]".to_string());
            after_bearer = false;
            continue;
        }
        if lower.starts_with("sk-") && token.len() > 6 {
            output.push("[redacted]".to_string());
            continue;
        }
        if lower == "bearer" {
            after_bearer = true;
            output.push("[redacted]".to_string());
            continue;
        }
        output.push(token.to_string());
    }
    output.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_filters_fields_and_truncates() {
        let entry = sanitize_entry(
            "warn",
            "window",
            "test_event",
            "hello\nworld",
            json!({
                "window": "main",
                "reason": "x".repeat(260),
                "unknown_field": "drop",
                "duration_ms": 12,
            }),
        );
        assert_eq!(entry["level"], "WARN");
        assert_eq!(entry["module"], "window");
        assert_eq!(entry["event"], "test_event");
        assert_eq!(entry["message"], "hello world");
        assert_eq!(entry["fields"]["window"], "main");
        assert_eq!(entry["fields"]["duration_ms"], 12);
        assert_eq!(entry["fields"]["reason"].as_str().unwrap().chars().count(), 200);
        assert!(entry["fields"].get("unknown_field").is_none());
    }

    #[test]
    fn sanitize_falls_back_on_invalid_values() {
        let entry = sanitize_entry("trace", "unknown", "Bad-Event", "   ", json!(null));
        assert_eq!(entry["level"], "INFO");
        assert_eq!(entry["module"], "system");
        assert_eq!(entry["event"], "desktop_event");
        assert_eq!(entry["message"], "desktop_event");
        assert_eq!(entry["fields"], json!({}));
    }

    #[test]
    fn sanitize_redacts_secrets() {
        let entry = sanitize_entry(
            "INFO",
            "system",
            "renderer_error",
            "failed sk-abcdef123 Bearer abc.def",
            json!({"reason": "token sk-secret-value"}),
        );
        let message = entry["message"].as_str().unwrap();
        assert!(!message.contains("sk-abcdef123"));
        assert!(!message.contains("abc.def"));
        assert!(message.contains("[redacted]"));
        assert_eq!(entry["fields"]["reason"], "token [redacted]");
    }

    #[test]
    fn buffer_caps_pending_and_drains_in_order() {
        let buffer = LogBuffer::new();
        for index in 0..205 {
            buffer.enqueue(json!({ "index": index }));
        }
        let first = buffer.take_batch(10);
        assert_eq!(first.len(), 10);
        assert_eq!(first[0]["index"], 5);
        assert_eq!(first[9]["index"], 14);
        let rest = buffer.take_batch(500);
        assert_eq!(rest.len(), 190);
        assert_eq!(rest.last().unwrap()["index"], 204);
        assert!(buffer.take_batch(10).is_empty());
        assert!(buffer.is_pending_empty());
    }

    #[test]
    fn take_batch_respects_limit() {
        let buffer = LogBuffer::new();
        for index in 0..5 {
            buffer.enqueue(json!({ "index": index }));
        }
        let first = buffer.take_batch(2);
        assert_eq!(first.len(), 2);
        assert_eq!(first[0]["index"], 0);
        assert_eq!(first[1]["index"], 1);
        assert!(!buffer.is_pending_empty());
    }
}
