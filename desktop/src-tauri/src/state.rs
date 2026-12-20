use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI32};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde_json::Value;
use tauri::tray::TrayIcon;

use crate::logging::LogBuffer;
use crate::native_floating::NativeFloating;
use crate::sidecar::Sidecar;

#[derive(Clone, Debug)]
pub enum NotificationTarget {
    Main,
    Account(String),
}

pub struct AppState {
    pub sidecar: Arc<Sidecar>,
    pub settings: Mutex<Value>,
    pub quitting: AtomicBool,
    pub ready: AtomicBool,
    pub startup: Instant,
    pub auto_start_applied: Mutex<Option<bool>>,
    pub main_maximized: AtomicBool,
    pub main_state_gen: Mutex<u64>,
    pub last_export: Mutex<Option<PathBuf>>,
    pub tray: Mutex<Option<TrayIcon>>,
    pub stop_sse: Arc<tokio::sync::Notify>,
    pub next_notification_id: AtomicI32,
    pub notification_targets: Mutex<HashMap<i32, NotificationTarget>>,
    pub native_floating: Mutex<Option<NativeFloating>>,
    pub logs: Arc<LogBuffer>,
}

impl AppState {
    pub fn new(sidecar: Arc<Sidecar>) -> Self {
        Self {
            sidecar,
            settings: Mutex::new(Value::Object(Default::default())),
            quitting: AtomicBool::new(false),
            ready: AtomicBool::new(false),
            startup: Instant::now(),
            auto_start_applied: Mutex::new(None),
            main_maximized: AtomicBool::new(false),
            main_state_gen: Mutex::new(0),
            last_export: Mutex::new(None),
            tray: Mutex::new(None),
            stop_sse: Arc::new(tokio::sync::Notify::new()),
            next_notification_id: AtomicI32::new(1),
            notification_targets: Mutex::new(HashMap::new()),
            native_floating: Mutex::new(None),
            logs: Arc::new(LogBuffer::new()),
        }
    }
}
