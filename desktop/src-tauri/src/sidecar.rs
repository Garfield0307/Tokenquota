use std::fs;
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rand::distributions::Alphanumeric;
use rand::Rng;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

const HEALTH_TIMEOUT: Duration = Duration::from_secs(10);
const HEALTH_INTERVAL: Duration = Duration::from_millis(500);
const SHUTDOWN_HTTP_TIMEOUT_MS: u64 = 800;
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(3);
const KILL_WAIT: Duration = Duration::from_secs(1);
const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct BackendCommand {
    program: PathBuf,
    args: Vec<String>,
    cwd: Option<PathBuf>,
    env_mode: &'static str,
    mode: &'static str,
}

struct Runtime {
    child: Child,
    base_url: String,
    token: String,
    pid: u32,
    mode: &'static str,
}

pub struct Sidecar {
    pub data_dir: PathBuf,
    client: reqwest::Client,
    runtime: Mutex<Option<Runtime>>,
    lifecycle: tokio::sync::Mutex<()>,
    backend: Result<BackendCommand, String>,
}

impl Sidecar {
    pub fn new(app: &AppHandle) -> Self {
        let data_dir = resolve_data_dir();
        let _ = fs::create_dir_all(&data_dir);
        let client = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            data_dir,
            client,
            runtime: Mutex::new(None),
            lifecycle: tokio::sync::Mutex::new(()),
            backend: resolve_backend(app),
        }
    }

    pub fn is_running(&self) -> bool {
        self.runtime.lock().map(|r| r.is_some()).unwrap_or(false)
    }

    pub fn connection(&self) -> Option<(String, String)> {
        self.runtime
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|rt| (rt.base_url.clone(), rt.token.clone())))
    }

    pub fn client(&self) -> &reqwest::Client {
        &self.client
    }

    pub fn status_json(&self) -> Value {
        let runtime = self.runtime.lock().ok().and_then(|guard| {
            guard.as_ref().map(|rt| {
                json!({
                    "mode": rt.mode,
                    "pid": rt.pid,
                    "baseUrl": rt.base_url,
                })
            })
        });
        json!({
            "running": runtime.is_some(),
            "runtime": runtime,
            "dataDir": self.data_dir.to_string_lossy(),
            "backend": self.backend.as_ref().ok().map(|b| b.program.to_string_lossy().to_string()),
            "backendMode": self.backend.as_ref().map(|b| b.mode).unwrap_or("missing"),
            "backendError": self.backend.as_ref().err(),
        })
    }

    pub async fn start(&self) -> Result<String, String> {
        let _guard = self.lifecycle.lock().await;
        if self.is_running() {
            return Ok("running".to_string());
        }
        let backend = self.backend.as_ref().map_err(|err| err.clone())?;
        let port = find_free_port()?;
        let token = generate_token();
        let base_url = format!("http://127.0.0.1:{port}");

        let mut command = Command::new(&backend.program);
        command
            .args(&backend.args)
            .env("TQ_PORT", port.to_string())
            .env("TQ_SESSION_TOKEN", &token)
            .env("TQ_DATA_DIR", &self.data_dir)
            .env("TQ_ENV", backend.env_mode)
            .env("TQ_APP_VERSION", env!("CARGO_PKG_VERSION"))
            .env("PYTHONUNBUFFERED", "1")
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if let Some(cwd) = &backend.cwd {
            command.current_dir(cwd);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(CREATE_NO_WINDOW);
        }

        let child = command
            .spawn()
            .map_err(|err| format!("启动本地服务失败: {err}"))?;
        let pid = child.id();
        {
            let mut guard = self.runtime.lock().map_err(|_| "状态锁异常".to_string())?;
            *guard = Some(Runtime {
                child,
                base_url: base_url.clone(),
                token: token.clone(),
                pid,
                mode: backend.mode,
            });
        }

        let deadline = Instant::now() + HEALTH_TIMEOUT;
        loop {
            if self.child_exited() {
                self.cleanup_failed().await;
                return Err("exited".to_string());
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                break;
            }
            let timeout_ms = remaining.as_millis().clamp(200, 1000) as u64;
            let result = self
                .request_with(&base_url, &token, "GET", "/api/health", None, timeout_ms)
                .await;
            if result.get("code").and_then(Value::as_i64) == Some(0) {
                if let Some(status) = result.pointer("/data/status").and_then(Value::as_str) {
                    if matches!(status, "ok" | "repair_required" | "incompatible") {
                        return Ok(status.to_string());
                    }
                }
            }
            let wait = HEALTH_INTERVAL.min(remaining);
            if wait.is_zero() {
                break;
            }
            tokio::time::sleep(wait).await;
        }
        self.cleanup_failed().await;
        Err("timeout".to_string())
    }

    pub async fn shutdown(&self) {
        let _guard = self.lifecycle.lock().await;
        self.shutdown_locked().await;
    }

    async fn shutdown_locked(&self) {
        let runtime = self.runtime.lock().ok().and_then(|mut guard| guard.take());
        let Some(mut runtime) = runtime else {
            return;
        };
        let _ = self
            .request_with(
                &runtime.base_url,
                &runtime.token,
                "POST",
                "/api/v1/system/shutdown",
                None,
                SHUTDOWN_HTTP_TIMEOUT_MS,
            )
            .await;
        let deadline = Instant::now() + SHUTDOWN_TIMEOUT;
        loop {
            match runtime.child.try_wait() {
                Ok(Some(_)) => {
                    eprintln!("[tokenquota] sidecar shutdown graceful");
                    return;
                }
                Ok(None) => {}
                Err(_) => break,
            }
            if Instant::now() >= deadline {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        eprintln!("[tokenquota] sidecar shutdown forced");
        let _ = runtime.child.kill();
        let deadline = Instant::now() + KILL_WAIT;
        while Instant::now() < deadline {
            if matches!(runtime.child.try_wait(), Ok(Some(_))) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let _ = runtime.child.wait();
    }

    pub async fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
        timeout_ms: u64,
    ) -> Value {
        let Some((base_url, token)) = self.connection() else {
            return unavailable();
        };
        self.request_with(&base_url, &token, method, path, body, timeout_ms)
            .await
    }

    async fn request_with(
        &self,
        base_url: &str,
        token: &str,
        method: &str,
        path: &str,
        body: Option<&Value>,
        timeout_ms: u64,
    ) -> Value {
        let url = format!("{base_url}{path}");
        let timeout = Duration::from_millis(timeout_ms);
        let mut builder = match method {
            "GET" => self.client.get(&url),
            "POST" => self.client.post(&url),
            "PUT" => self.client.put(&url),
            "PATCH" => self.client.patch(&url),
            "DELETE" => self.client.delete(&url),
            _ => return invalid_response(),
        };
        builder = builder
            .bearer_auth(token)
            .header("Accept", "application/json")
            .timeout(timeout);
        if let Some(payload) = body {
            builder = builder.json(payload);
        }
        let response = match builder.send().await {
            Ok(response) => response,
            Err(_) => return unavailable(),
        };
        let bytes = match response.bytes().await {
            Ok(bytes) => bytes,
            Err(_) => return unavailable(),
        };
        if bytes.len() > MAX_RESPONSE_BYTES {
            return invalid_response();
        }
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(parsed)
                if parsed
                    .get("code")
                    .map(|code| code.is_i64() || code.is_u64())
                    .unwrap_or(false) =>
            {
                parsed
            }
            _ => invalid_response(),
        }
    }

    fn child_exited(&self) -> bool {
        let Ok(mut guard) = self.runtime.lock() else {
            return true;
        };
        let Some(runtime) = guard.as_mut() else {
            return true;
        };
        matches!(runtime.child.try_wait(), Ok(Some(_)) | Err(_))
    }

    async fn cleanup_failed(&self) {
        let runtime = self.runtime.lock().ok().and_then(|mut guard| guard.take());
        if let Some(mut runtime) = runtime {
            let _ = runtime.child.kill();
            let _ = runtime.child.wait();
        }
    }
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.runtime.lock() {
            if let Some(mut runtime) = guard.take() {
                let _ = runtime.child.kill();
                let _ = runtime.child.wait();
            }
        }
    }
}

fn unavailable() -> Value {
    json!({ "code": 50001, "message": "本地服务不可用", "data": null })
}

fn invalid_response() -> Value {
    json!({ "code": 50000, "message": "本地服务响应异常", "data": null })
}

fn find_free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|_| "无法获取空闲端口".to_string())?;
    let port = listener
        .local_addr()
        .map_err(|_| "无法获取空闲端口".to_string())?
        .port();
    drop(listener);
    Ok(port)
}

fn generate_token() -> String {
    let mut rng = rand::thread_rng();
    (0..48)
        .map(|_| rng.sample(Alphanumeric) as char)
        .collect::<String>()
}

pub(crate) fn resolve_data_dir() -> PathBuf {
    if cfg!(debug_assertions) {
        if let Ok(dir) = std::env::var("TQ_DATA_DIR") {
            if !dir.trim().is_empty() {
                return PathBuf::from(dir);
            }
        }
        return PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join(".devdata");
    }
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    base.join("TokenQuota")
}

fn resolve_backend(app: &AppHandle) -> Result<BackendCommand, String> {
    if cfg!(debug_assertions) {
        if let Some(command) = find_dev_backend() {
            return Ok(command);
        }
    }
    match find_real_backend(app) {
        Some(program) => Ok(BackendCommand {
            program,
            args: Vec::new(),
            cwd: None,
            env_mode: "production",
            mode: "real",
        }),
        None => Err("找不到本地服务程序".to_string()),
    }
}

fn backend_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("backend")
}

fn find_dev_backend() -> Option<BackendCommand> {
    let backend_dir = backend_dir();
    let python = backend_dir.join(".venv").join("Scripts").join("python.exe");
    if !python.is_file() {
        return None;
    }
    let test_env = std::env::var("TQ_ENV").ok().as_deref() == Some("test");
    let env_mode = if test_env { "test" } else { "development" };
    let use_mock =
        test_env && std::env::var("TQ_MOCK_SIDECAR").ok().as_deref() == Some("1");
    let module = if use_mock {
        "app.testing.mock_sidecar"
    } else {
        "app.sidecar"
    };
    Some(BackendCommand {
        program: python,
        args: vec!["-m".to_string(), module.to_string()],
        cwd: Some(backend_dir),
        env_mode,
        mode: if use_mock { "mock" } else { "real" },
    })
}

fn find_real_backend(app: &AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("backend").join("tokenquota-backend.exe"));
        candidates.push(
            dir.join("resources")
                .join("backend")
                .join("tokenquota-backend.exe"),
        );
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("backend").join("tokenquota-backend.exe"));
            candidates.push(
                dir.join("resources")
                    .join("backend")
                    .join("tokenquota-backend.exe"),
            );
        }
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("backend")
            .join("tokenquota-backend.exe"),
    );
    candidates.into_iter().find(|path| path.is_file())
}
