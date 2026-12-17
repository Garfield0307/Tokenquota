"""Backend runtime state machine and maintenance access rules."""

from __future__ import annotations

import threading
from enum import StrEnum

from app.core.security import MAX_BODY_BYTES


class RuntimeState(StrEnum):
    INITIALIZING = "initializing"
    OK = "ok"
    REPAIR_REQUIRED = "repair_required"
    INCOMPATIBLE = "incompatible"
    CLEARING = "clearing"
    CLEAR_FAILED = "clear_failed"
    SHUTTING_DOWN = "shutting_down"
    RESTART_PENDING = "restart_pending"


_ALWAYS_ALLOWED = frozenset({"/api/health", "/api/v1/system/shutdown"})
_REPAIR_ALLOWED = _ALWAYS_ALLOWED | {"/api/v1/system/repair"}

# HTTP status, business code and user-facing message for blocked requests.
_DENIALS: dict[RuntimeState, tuple[int, int, str]] = {
    RuntimeState.INITIALIZING: (503, 13005, "服务正在初始化，请稍候"),
    RuntimeState.REPAIR_REQUIRED: (503, 13005, "数据库损坏且无法自动恢复，需要用户选择新建空库或退出"),
    RuntimeState.INCOMPATIBLE: (503, 13004, "数据库版本高于当前应用支持的版本，请升级 TokenQuota"),
    RuntimeState.CLEARING: (409, 16004, "系统正在清除本地数据"),
    RuntimeState.CLEAR_FAILED: (409, 16004, "系统处于清除数据失败的维护状态"),
    RuntimeState.SHUTTING_DOWN: (409, 16004, "系统正在关闭"),
    RuntimeState.RESTART_PENDING: (409, 16004, "系统正在等待重启"),
}


class RuntimeStatus:
    """Thread-safe wrapper around the current runtime state."""

    def __init__(self, initial: RuntimeState = RuntimeState.INITIALIZING) -> None:
        self._state = initial
        self._lock = threading.Lock()

    def get(self) -> RuntimeState:
        with self._lock:
            return self._state

    def set(self, state: RuntimeState) -> None:
        with self._lock:
            self._state = state

    def check_path(self, path: str) -> tuple[int, int, str] | None:
        """Return (http_status, code, message) if path is blocked in the current state."""
        state = self.get()
        if state == RuntimeState.OK:
            return None
        if state in (RuntimeState.REPAIR_REQUIRED, RuntimeState.INCOMPATIBLE):
            if path in _REPAIR_ALLOWED:
                return None
            return _DENIALS[state]
        if state == RuntimeState.CLEAR_FAILED and path in {"/api/v1/data/clear", "/api/v1/system/shutdown"}:
            return None
        if state == RuntimeState.CLEARING and path == "/api/v1/system/shutdown":
            return None
        if path in _ALWAYS_ALLOWED:
            return None
        return _DENIALS[state]


def body_limit_bytes() -> int:
    """Expose the request body limit for middleware/tests."""
    return MAX_BODY_BYTES
