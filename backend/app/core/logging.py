"""Structured asynchronous logging, rotation, retention, redaction and crash logs."""

from __future__ import annotations

import json
import logging
import logging.handlers
import queue
import re
import shutil
import sys
import threading
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import TracebackType
from typing import Any

from app.core.clock import Clock, format_utc

DEFAULT_MAX_BYTES = 10 * 1024 * 1024
DEFAULT_RETENTION_DAYS = 14
DEFAULT_MAX_TOTAL_BYTES = 50 * 1024 * 1024
DEFAULT_QUEUE_SIZE = 1000

ALLOWED_FIELDS = frozenset(
    {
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
    }
)

_API_KEY_RE = re.compile(r"sk-[A-Za-z0-9_-]{4,}")
_BEARER_RE = re.compile(r"(?i)Bearer\s+[A-Za-z0-9._~+/=-]+")
_USER_PATH_RE = re.compile(r"(?i)([A-Za-z]:\\Users\\)[^\\\s]+")
_LOG_NAME_RE = re.compile(r"^tokenquota-(\d{8})(?:-(\d+))?\.log$")
_CRASH_LOCK = threading.Lock()


def redact_text(text: str) -> str:
    """Redact API keys, bearer tokens and Windows user-directory names."""
    text = _API_KEY_RE.sub("[REDACTED_KEY]", text)
    text = _BEARER_RE.sub("Bearer [REDACTED_TOKEN]", text)
    text = _USER_PATH_RE.sub(r"\1<user>", text)
    return text


class StructuredFormatter(logging.Formatter):
    def __init__(self, clock: Clock, app_version: str) -> None:
        super().__init__()
        self._clock = clock
        self._app_version = app_version

    def format(self, record: logging.LogRecord) -> str:
        fields = getattr(record, "fields", None)
        payload: dict[str, Any] = {
            "timestamp": format_utc(self._clock.now()),
            "level": record.levelname,
            "module": record.name.removeprefix("tokenquota.") or "app",
            "event": str(getattr(record, "event", record.name)),
            "message": redact_text(record.getMessage()),
            "app_version": self._app_version,
        }
        if isinstance(fields, dict):
            for key in sorted(fields):
                if key in ALLOWED_FIELDS and fields[key] is not None:
                    payload[key] = fields[key]
        if record.exc_info:
            payload["stack"] = redact_text(self.formatException(record.exc_info))
        return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


class DailySizeRotatingHandler(logging.Handler):
    """Write structured lines to daily files with size-based rollover."""

    def __init__(
        self,
        log_dir: Path,
        clock: Clock,
        *,
        max_bytes: int = DEFAULT_MAX_BYTES,
        retention_days: int = DEFAULT_RETENTION_DAYS,
        max_total_bytes: int = DEFAULT_MAX_TOTAL_BYTES,
    ) -> None:
        super().__init__()
        self._log_dir = log_dir
        self._clock = clock
        self._max_bytes = max_bytes
        self._retention_days = retention_days
        self._max_total_bytes = max_total_bytes
        self._stream: Any | None = None
        self._current_date: str | None = None
        self._current_index = 0
        self._current_size = 0
        self._current_path: Path | None = None
        self.ready = False
        try:
            self._log_dir.mkdir(parents=True, exist_ok=True)
            self.ready = True
        except OSError:
            self.ready = False

    def _local_now(self) -> datetime:
        return self._clock.now().astimezone()

    def _existing_indexes(self, date_str: str) -> list[int]:
        if not self._log_dir.exists():
            return []
        found: list[int] = []
        for path in self._log_dir.iterdir():
            match = _LOG_NAME_RE.match(path.name)
            if match and match.group(1) == date_str:
                found.append(int(match.group(2) or "0"))
        return sorted(found)

    def _path_for(self, date_str: str, index: int) -> Path:
        name = f"tokenquota-{date_str}.log" if index == 0 else f"tokenquota-{date_str}-{index}.log"
        return self._log_dir / name

    def _close_stream(self) -> None:
        if self._stream is not None:
            try:
                self._stream.close()
            except OSError:
                pass
            self._stream = None

    def _open(self, date_str: str, index: int) -> None:
        self._close_stream()
        path = self._path_for(date_str, index)
        self._stream = path.open("a", encoding="utf-8")
        self._current_date = date_str
        self._current_index = index
        self._current_path = path
        try:
            self._current_size = path.stat().st_size
        except OSError:
            self._current_size = 0

    def _roll_if_needed(self, date_str: str, line_bytes: int) -> None:
        if self._stream is None or self._current_date != date_str:
            indexes = self._existing_indexes(date_str)
            index = indexes[-1] if indexes else 0
            self._open(date_str, index)
            if self._current_size > 0 and self._current_size + line_bytes > self._max_bytes:
                self._open(date_str, index + 1)
            return
        if self._current_size > 0 and self._current_size + line_bytes > self._max_bytes:
            self._open(date_str, self._current_index + 1)

    def emit(self, record: logging.LogRecord) -> None:
        if not self.ready:
            return
        try:
            line = self.format(record) + "\n"
            line_bytes = len(line.encode("utf-8"))
            date_str = self._local_now().strftime("%Y%m%d")
            self._roll_if_needed(date_str, line_bytes)
            if self._stream is None:
                return
            self._stream.write(line)
            self._stream.flush()
            self._current_size += line_bytes
        except Exception:  # noqa: BLE001 - logging must never break business flow
            self.handleError(record)

    def handleError(self, record: logging.LogRecord) -> None:
        # Requirement: logging failures degrade silently.
        return None

    def cleanup(self) -> None:
        if not self.ready or not self._log_dir.exists():
            return
        now_local = self._local_now()
        cutoff_date = (now_local - timedelta(days=self._retention_days - 1)).strftime("%Y%m%d")
        files: list[tuple[str, int, Path]] = []
        for path in self._log_dir.iterdir():
            match = _LOG_NAME_RE.match(path.name)
            if not match:
                continue
            date_str = match.group(1)
            index = int(match.group(2) or "0")
            files.append((date_str, index, path))
        for date_str, _index, path in list(files):
            if date_str < cutoff_date:
                try:
                    path.unlink()
                except OSError:
                    pass
        remaining = sorted(
            [(date_str, index, path) for date_str, index, path in files if path.exists()]
        )
        total = 0
        sizes: list[tuple[str, int, Path, int]] = []
        for date_str, index, path in remaining:
            try:
                size = path.stat().st_size
            except OSError:
                size = 0
            total += size
            sizes.append((date_str, index, path, size))
        if total <= self._max_total_bytes:
            return
        for date_str, index, path, size in sizes:
            candidate = self._path_for(date_str, index)
            if self._current_path is not None and candidate == self._current_path:
                continue
            try:
                path.unlink()
            except OSError:
                continue
            total -= size
            if total <= self._max_total_bytes:
                break

    def close(self) -> None:
        self._close_stream()
        super().close()


class DroppingQueueHandler(logging.handlers.QueueHandler):
    def __init__(self, log_queue: queue.Queue[Any]) -> None:
        super().__init__(log_queue)
        self.dropped = 0

    def enqueue(self, record: logging.LogRecord) -> None:
        try:
            self.queue.put_nowait(record)
        except queue.Full:
            self.dropped += 1


class _FlushRequest:
    def __init__(self) -> None:
        self.event = threading.Event()


class _LogWorker(threading.Thread):
    def __init__(self, log_queue: queue.Queue[Any], handler: logging.Handler) -> None:
        super().__init__(name="tokenquota-log-writer", daemon=True)
        self._queue = log_queue
        self._handler = handler

    def run(self) -> None:
        while True:
            item = self._queue.get()
            if item is None:
                self._handler.close()
                return
            if isinstance(item, _FlushRequest):
                item.event.set()
                continue
            if isinstance(item, logging.LogRecord):
                self._handler.handle(item)


class LoggingRuntime:
    """Owns the tokenquota logger hierarchy and its background writer."""

    def __init__(
        self,
        log_dir: Path,
        clock: Clock,
        *,
        app_version: str = "",
        max_bytes: int = DEFAULT_MAX_BYTES,
        retention_days: int = DEFAULT_RETENTION_DAYS,
        max_total_bytes: int = DEFAULT_MAX_TOTAL_BYTES,
        queue_size: int = DEFAULT_QUEUE_SIZE,
    ) -> None:
        self.log_dir = log_dir
        self._clock = clock
        self._app_version = app_version
        self._file_handler = DailySizeRotatingHandler(
            log_dir,
            clock,
            max_bytes=max_bytes,
            retention_days=retention_days,
            max_total_bytes=max_total_bytes,
        )
        self._file_handler.setFormatter(StructuredFormatter(clock, app_version))
        self._file_handler.cleanup()
        self._queue: queue.Queue[Any] = queue.Queue(maxsize=queue_size)
        self._queue_handler = DroppingQueueHandler(self._queue)
        self._worker = _LogWorker(self._queue, self._file_handler)
        self._worker.start()
        self._logger = logging.getLogger("tokenquota")
        self._logger.handlers = [self._queue_handler]
        self._logger.propagate = False
        self._logger.setLevel(logging.INFO)
        self._original_sys_hook: Callable[..., Any] = sys.excepthook
        self._original_thread_hook: Callable[..., Any] | None = None
        self._hooks_installed = False
        self._closed = False

    @property
    def dropped(self) -> int:
        return self._queue_handler.dropped

    @property
    def available(self) -> bool:
        return self._file_handler.ready

    def get_logger(self, module: str) -> logging.Logger:
        return logging.getLogger(f"tokenquota.{module}")

    def set_detailed(self, enabled: bool) -> None:
        self._logger.setLevel(logging.DEBUG if enabled else logging.INFO)

    def is_detailed(self) -> bool:
        return self._logger.level <= logging.DEBUG

    def flush(self, timeout: float = 5.0) -> None:
        if self._closed or not self._worker.is_alive():
            return
        request = _FlushRequest()
        try:
            self._queue.put(request, timeout=timeout)
        except queue.Full:
            return
        request.event.wait(timeout)

    def cleanup(self) -> None:
        self._file_handler.cleanup()

    def log_files(self) -> list[Path]:
        if not self.log_dir.exists():
            return []
        return sorted(self.log_dir.glob("tokenquota-*.log"))

    def install_crash_handlers(self) -> None:
        if self._hooks_installed:
            return
        self._original_sys_hook = sys.excepthook
        self._original_thread_hook = threading.excepthook

        def sys_hook(
            exc_type: type[BaseException],
            exc: BaseException,
            tb: TracebackType | None,
        ) -> None:
            write_crash_record(self.log_dir, exc_type, exc, tb, "app", self._app_version, self._clock)
            self._original_sys_hook(exc_type, exc, tb)

        def thread_hook(args: threading.ExceptHookArgs) -> None:
            if args.exc_value is not None:
                write_crash_record(
                    self.log_dir,
                    args.exc_type,
                    args.exc_value,
                    args.exc_traceback,
                    args.thread.name if args.thread else "thread",
                    self._app_version,
                    self._clock,
                )
            if self._original_thread_hook is not None:
                self._original_thread_hook(args)

        sys.excepthook = sys_hook
        threading.excepthook = thread_hook
        self._hooks_installed = True

    def _restore_hooks(self) -> None:
        if not self._hooks_installed:
            return
        sys.excepthook = self._original_sys_hook
        if self._original_thread_hook is not None:
            threading.excepthook = self._original_thread_hook
        self._hooks_installed = False

    def shutdown(self) -> None:
        if self._closed:
            return
        self.flush()
        self._closed = True
        self._logger.removeHandler(self._queue_handler)
        try:
            self._queue.put(None, timeout=5)
            self._worker.join(timeout=5)
        except queue.Full:
            pass
        self._file_handler.close()
        self._restore_hooks()

    def stop_for_clear(self) -> None:
        """Stop logging immediately, discarding queued records without flushing."""
        if self._closed:
            return
        self._closed = True
        self._logger.removeHandler(self._queue_handler)
        while True:
            try:
                self._queue.get_nowait()
            except queue.Empty:
                break
        try:
            self._queue.put_nowait(None)
        except queue.Full:
            pass
        self._worker.join(timeout=5)
        self._file_handler.close()
        self._restore_hooks()

    def delete_log_dir(self) -> None:
        shutil.rmtree(self.log_dir, ignore_errors=True)

    def stop_and_delete(self) -> None:
        """Stop writing, clear the queue and delete the logs directory."""
        self.stop_for_clear()
        self.delete_log_dir()


def get_logger(module: str) -> logging.Logger:
    return logging.getLogger(f"tokenquota.{module}")


def log_event(
    logger: logging.Logger,
    level: int,
    event: str,
    message: str,
    **fields: Any,
) -> None:
    logger.log(level, message, extra={"event": event, "fields": fields})


def write_crash_record(
    log_dir: Path,
    exc_type: type[BaseException],
    exc: BaseException,
    tb: TracebackType | None,
    module: str,
    app_version: str,
    clock: Clock,
) -> None:
    """Append one redacted crash entry to crash.log; never raise."""
    try:
        log_dir.mkdir(parents=True, exist_ok=True)
        stack = "".join(_format_exception(exc_type, exc, tb))
        payload = {
            "timestamp": format_utc(clock.now()),
            "level": "ERROR",
            "module": module,
            "event": "unhandled_exception",
            "message": redact_text(str(exc)),
            "exception_type": exc_type.__name__,
            "stack": redact_text(stack),
            "app_version": app_version,
        }
        line = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
        with _CRASH_LOCK:
            with (log_dir / "crash.log").open("a", encoding="utf-8") as handle:
                handle.write(line)
    except Exception:  # noqa: BLE001 - crash logging must never break the app
        return None


def _format_exception(
    exc_type: type[BaseException],
    exc: BaseException,
    tb: TracebackType | None,
) -> list[str]:
    import traceback

    return traceback.format_exception(exc_type, exc, tb)


def begin_run(data_dir: Path, logger: logging.Logger, clock: Clock) -> bool:
    """Create the running marker and report whether the previous run was abnormal."""
    marker = data_dir / ".running"
    abnormal = marker.exists()
    try:
        data_dir.mkdir(parents=True, exist_ok=True)
        marker.write_text(format_utc(clock.now()), encoding="utf-8")
    except OSError:
        pass
    if abnormal:
        log_event(
            logger,
            logging.WARNING,
            "abnormal_exit_detected",
            "检测到上次未正常退出",
            result="warning",
        )
    return abnormal


def end_run_cleanly(data_dir: Path) -> None:
    try:
        (data_dir / ".running").unlink(missing_ok=True)
    except OSError:
        pass


def crash_log_path(log_dir: Path) -> Path:
    return log_dir / "crash.log"


def crash_timestamp(clock: Clock) -> str:
    return format_utc(clock.now().astimezone(UTC))
