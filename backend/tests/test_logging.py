"""Logging subsystem tests."""

from __future__ import annotations

import json
import logging
import queue
import sys
from pathlib import Path

from app.core.logging import (
    DroppingQueueHandler,
    LoggingRuntime,
    begin_run,
    end_run_cleanly,
    log_event,
    write_crash_record,
)
from tests.fakes import FakeClock


def _read_all_logs(runtime: LoggingRuntime) -> list[dict[str, object]]:
    records: list[dict[str, object]] = []
    for path in runtime.log_files():
        for line in path.read_text(encoding="utf-8").splitlines():
            records.append(json.loads(line))
    return records


def test_structured_log_fields_and_whitelist(tmp_path: Path) -> None:
    runtime = LoggingRuntime(tmp_path / "logs", FakeClock(), app_version="1.2.3")
    try:
        logger = runtime.get_logger("query")
        log_event(
            logger,
            logging.INFO,
            "query_finished",
            "查询完成",
            account_id="acc_1",
            platform="deepseek",
            account_name="SecretName",
            api_key="sk-abcdef123456",
        )
        runtime.flush()
        records = _read_all_logs(runtime)
        assert len(records) == 1
        record = records[0]
        assert record["timestamp"] == "2026-12-15T08:00:00Z"
        assert record["level"] == "INFO"
        assert record["module"] == "query"
        assert record["event"] == "query_finished"
        assert record["message"] == "查询完成"
        assert record["account_id"] == "acc_1"
        assert record["platform"] == "deepseek"
        assert record["app_version"] == "1.2.3"
        assert "account_name" not in record
        assert "api_key" not in record
    finally:
        runtime.shutdown()


def test_message_redaction(tmp_path: Path) -> None:
    runtime = LoggingRuntime(tmp_path / "logs", FakeClock(), app_version="1.0")
    try:
        logger = runtime.get_logger("security")
        log_event(
            logger,
            logging.WARNING,
            "redaction_check",
            r"key=sk-abcdef123456 auth=Bearer token123 path=C:\Users\Alice\AppData\Local",
        )
        runtime.flush()
        raw = runtime.log_files()[0].read_text(encoding="utf-8")
        assert "sk-abcdef123456" not in raw
        assert "token123" not in raw
        assert "Alice" not in raw
        record = json.loads(raw.splitlines()[0])
        assert "[REDACTED_KEY]" in record["message"]
        assert "Bearer [REDACTED_TOKEN]" in record["message"]
        assert r"C:\Users\<user>\AppData\Local" in record["message"]
    finally:
        runtime.shutdown()


def test_size_rotation(tmp_path: Path) -> None:
    runtime = LoggingRuntime(tmp_path / "logs", FakeClock(), app_version="1.0", max_bytes=250)
    try:
        logger = runtime.get_logger("rotation")
        for index in range(3):
            log_event(logger, logging.INFO, "entry", f"message-{index}-" + "x" * 140)
        runtime.flush()
        files = runtime.log_files()
        assert len(files) >= 2
        records = _read_all_logs(runtime)
        assert len(records) == 3
    finally:
        runtime.shutdown()


def test_retention_and_total_size_cleanup(tmp_path: Path) -> None:
    clock = FakeClock()
    log_dir = tmp_path / "logs"
    runtime = LoggingRuntime(
        log_dir,
        clock,
        app_version="1.0",
        retention_days=14,
        max_total_bytes=300,
    )
    try:
        old = log_dir / "tokenquota-20261130.log"
        old.write_text("old\n", encoding="utf-8")
        recent_old = log_dir / "tokenquota-20261210.log"
        recent_old.write_text("recent\n", encoding="utf-8")
        runtime.cleanup()
        assert not old.exists()
        assert recent_old.exists()

        first = log_dir / "tokenquota-20261212.log"
        second = log_dir / "tokenquota-20261213.log"
        third = log_dir / "tokenquota-20261214.log"
        first.write_bytes(b"a" * 200)
        second.write_bytes(b"b" * 200)
        third.write_bytes(b"c" * 100)
        runtime.cleanup()
        assert not first.exists()
        assert second.exists()
        assert third.exists()
    finally:
        runtime.shutdown()


def test_detailed_log_toggle(tmp_path: Path) -> None:
    runtime = LoggingRuntime(tmp_path / "logs", FakeClock(), app_version="1.0")
    try:
        logger = runtime.get_logger("detail")
        log_event(logger, logging.DEBUG, "debug_off", "before-toggle")
        runtime.flush()
        assert not any(r["event"] == "debug_off" for r in _read_all_logs(runtime))

        runtime.set_detailed(True)
        assert runtime.is_detailed()
        log_event(logger, logging.DEBUG, "debug_on", "after-toggle")
        runtime.flush()
        assert any(r["event"] == "debug_on" for r in _read_all_logs(runtime))

        runtime.set_detailed(False)
        assert not runtime.is_detailed()
        log_event(logger, logging.DEBUG, "debug_off_again", "after-disable")
        runtime.flush()
        assert not any(r["event"] == "debug_off_again" for r in _read_all_logs(runtime))
    finally:
        runtime.shutdown()


def test_dropping_queue_handler_counts_dropped_records() -> None:
    log_queue: queue.Queue[object] = queue.Queue(maxsize=1)
    handler = DroppingQueueHandler(log_queue)
    record = logging.LogRecord("tokenquota.test", logging.INFO, __file__, 1, "msg", (), None)
    log_queue.put_nowait(record)
    handler.enqueue(record)
    assert handler.dropped == 1
    assert log_queue.qsize() == 1


def test_unwritable_log_dir_degrades_silently(tmp_path: Path) -> None:
    blocker = tmp_path / "blocked"
    blocker.write_text("file", encoding="utf-8")
    runtime = LoggingRuntime(blocker / "logs", FakeClock(), app_version="1.0")
    try:
        assert runtime.available is False
        logger = runtime.get_logger("degraded")
        log_event(logger, logging.ERROR, "write_attempt", "should not raise")
        runtime.flush()
        assert runtime.log_files() == []
    finally:
        runtime.shutdown()


def test_crash_log_redacts_sensitive_data(tmp_path: Path) -> None:
    log_dir = tmp_path / "logs"
    clock = FakeClock()
    try:
        raise ValueError(r"sk-abcdef123456 at C:\Users\Alice\AppData\Local")
    except ValueError as exc:
        write_crash_record(log_dir, type(exc), exc, exc.__traceback__, "api", "1.2.3", clock)

    raw = (log_dir / "crash.log").read_text(encoding="utf-8")
    record = json.loads(raw.splitlines()[0])
    assert record["event"] == "unhandled_exception"
    assert record["exception_type"] == "ValueError"
    assert record["level"] == "ERROR"
    assert "sk-abcdef123456" not in raw
    assert "Alice" not in raw
    assert "[REDACTED_KEY]" in raw
    assert r"C:\Users\<user>" in record["message"]
    assert r"C:\Users\<user>" in record["stack"]


def test_abnormal_exit_marker_detection(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    runtime = LoggingRuntime(tmp_path / "logs", FakeClock(), app_version="1.0")
    try:
        logger = runtime.get_logger("app")
        assert begin_run(data_dir, logger, FakeClock()) is False
        assert (data_dir / ".running").exists()
        assert begin_run(data_dir, logger, FakeClock()) is True
        runtime.flush()
        records = _read_all_logs(runtime)
        assert any(record["event"] == "abnormal_exit_detected" for record in records)

        end_run_cleanly(data_dir)
        assert not (data_dir / ".running").exists()
        assert begin_run(data_dir, logger, FakeClock()) is False
    finally:
        runtime.shutdown()


def test_stop_and_delete_removes_logs_and_stops_writing(tmp_path: Path) -> None:
    log_dir = tmp_path / "logs"
    runtime = LoggingRuntime(log_dir, FakeClock(), app_version="1.0")
    logger = runtime.get_logger("clear")
    log_event(logger, logging.INFO, "before_clear", "before")
    runtime.flush()
    assert log_dir.exists()

    runtime.stop_and_delete()
    assert not log_dir.exists()

    log_event(logger, logging.INFO, "after_clear", "after")
    runtime.flush()
    assert not log_dir.exists()


def test_crash_hooks_can_be_installed_and_restored(tmp_path: Path) -> None:
    original = sys.excepthook
    runtime = LoggingRuntime(tmp_path / "logs", FakeClock(), app_version="1.0")
    runtime.install_crash_handlers()
    assert sys.excepthook is not original
    runtime.shutdown()
    assert sys.excepthook is original
