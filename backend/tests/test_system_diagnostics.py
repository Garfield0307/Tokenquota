"""System, repair, clear-data, diagnostics and internal log tests."""

from __future__ import annotations

import asyncio
import shutil
import sqlite3
import zipfile
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.config import AppConfig
from app.core.runtime import RuntimeState
from app.db.bootstrap import get_head_revision, get_schema_version
from app.main import create_app
from tests.fakes import FakeAdapter, FakeClock, FakeCryptoProvider, make_registry
from tests.helpers import seed_account, update_query_status


def _make_client(
    tmp_path: Path,
    *,
    token: str = "test-token",
    corrupt: bool = False,
    future_schema: bool = False,
    shutdown_callback: Any = None,
) -> tuple[TestClient, FastAPI, AppConfig]:
    config = AppConfig(
        env="test",
        session_token=token,
        data_dir=tmp_path / "data",
        app_version="0.1.0-test",
    )
    if corrupt:
        config.data_dir.mkdir(parents=True, exist_ok=True)
        config.db_path.write_bytes(b"corrupt bytes")
    if future_schema:
        config.data_dir.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(str(config.db_path))
        try:
            connection.execute(
                "CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY)"
            )
            connection.execute("INSERT INTO alembic_version VALUES ('9999_future')")
            connection.commit()
        finally:
            connection.close()
    clock = FakeClock()
    adapter = FakeAdapter(clock)
    app = create_app(
        config=config,
        clock=clock,
        crypto=FakeCryptoProvider(),
        platform_registry=make_registry(adapter),
        shutdown_callback=shutdown_callback,
    )
    return TestClient(app, raise_server_exceptions=False), app, config


def test_system_info_and_wake_endpoints(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
    fake_adapter: FakeAdapter,
) -> None:
    info = client.get("/api/v1/system/info", headers=auth_headers)
    assert info.status_code == 200
    data = info.json()["data"]
    assert data["app_name"] == "TokenQuota"
    assert data["app_version"] == "0.1.0-test"
    assert data["db_schema_version"] == get_head_revision()
    assert data["language"] == "zh-CN"
    assert data["recovery"] is None
    assert data["data_dir"] and data["db_path"] and data["log_dir"] and data["backup_dir"]

    database = app.state.container.database
    seed_account(database, "acc_wake", name="唤醒")
    update_query_status(database, "acc_wake", next_refresh_at="2026-12-16T00:00:00Z")
    not_due = client.post("/api/v1/system/wake", headers=auth_headers)
    assert not_due.status_code == 200
    assert not_due.json()["data"] == {"started": False, "reason": "none_due", "round": None}

    update_query_status(database, "acc_wake", next_refresh_at="2026-12-15T07:00:00Z")
    due = client.post("/api/v1/system/wake", headers=auth_headers)
    assert due.status_code == 200
    payload = due.json()["data"]
    assert payload["started"] is True
    assert payload["round"]["trigger_source"] == "wake"
    assert len(fake_adapter.fetch_calls) == 1
    assert fake_adapter.fetch_calls[0][0] == "acc_wake"


def test_shutdown_is_idempotent_and_blocks_other_apis(tmp_path: Path) -> None:
    called: list[bool] = []
    client, app, _config = _make_client(
        tmp_path,
        shutdown_callback=lambda: called.append(True),
    )
    headers = {"Authorization": "Bearer test-token"}
    with client:
        first = client.post("/api/v1/system/shutdown", headers=headers)
        assert first.status_code == 200
        assert first.json()["data"] == {"closing": True}
        assert app.state.container.runtime.get() == RuntimeState.SHUTTING_DOWN

        blocked = client.get("/api/v1/accounts", headers=headers)
        assert blocked.status_code == 409
        assert blocked.json()["code"] == 16004

        second = client.post("/api/v1/system/shutdown", headers=headers)
        assert second.status_code == 200
        assert second.json()["data"] == {"closing": True}

        assert client.portal is not None

        async def wait_later() -> None:
            await asyncio.sleep(0.4)

        client.portal.call(wait_later)
        assert called == [True]


def test_repair_required_flow(tmp_path: Path) -> None:
    client, app, config = _make_client(tmp_path, corrupt=True)
    headers = {"Authorization": "Bearer test-token"}
    with client:
        health = client.get("/api/health", headers=headers)
        assert health.status_code == 200
        assert health.json()["data"]["status"] == "repair_required"

        blocked = client.get("/api/v1/accounts", headers=headers)
        assert blocked.status_code == 503
        assert blocked.json()["code"] == 13005

        repair = client.get("/api/v1/system/repair", headers=headers)
        assert repair.status_code == 200
        data = repair.json()["data"]
        assert data["state"] == "needs_create_empty"
        assert data["can_create_empty"] is True
        assert data["corrupt_file"].startswith("tokenquota.corrupt-")
        assert list(config.data_dir.glob("tokenquota.corrupt-*.db"))

        no_confirm = client.post(
            "/api/v1/system/repair",
            json={"action": "create_empty", "confirm": False},
            headers=headers,
        )
        assert no_confirm.status_code == 422
        assert no_confirm.json()["code"] == 10001

        created = client.post(
            "/api/v1/system/repair",
            json={"action": "create_empty", "confirm": True},
            headers=headers,
        )
        assert created.status_code == 200
        assert created.json()["data"] == {"created": True, "restart_required": True}
        assert config.db_path.exists()
        assert get_schema_version(config.db_path) == get_head_revision()
        assert app.state.container.runtime.get() == RuntimeState.RESTART_PENDING

        blocked_after = client.get("/api/v1/accounts", headers=headers)
        assert blocked_after.status_code == 409
        assert blocked_after.json()["code"] == 16004


def test_incompatible_schema_flow(tmp_path: Path) -> None:
    client, _app, _config = _make_client(tmp_path, future_schema=True)
    headers = {"Authorization": "Bearer test-token"}
    with client:
        health = client.get("/api/health", headers=headers)
        assert health.json()["data"]["status"] == "incompatible"
        repair = client.get("/api/v1/system/repair", headers=headers)
        assert repair.json()["data"]["state"] == "incompatible"
        assert repair.json()["data"]["can_create_empty"] is False
        attempt = client.post(
            "/api/v1/system/repair",
            json={"action": "create_empty", "confirm": True},
            headers=headers,
        )
        assert attempt.status_code == 409
        assert attempt.json()["code"] == 10003


def test_clear_data_success(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    config = app.state.container.config
    created = client.post(
        "/api/v1/accounts",
        json={"api_key": "sk-clear-key-1234"},
        headers=auth_headers,
    )
    assert created.status_code == 201
    config.backup_dir.mkdir(parents=True, exist_ok=True)
    (config.backup_dir / "tokenquota-20261215-080000.db").write_bytes(b"backup")
    client.post(
        "/api/v1/internal/logs",
        json={
            "level": "INFO",
            "module": "system",
            "event": "clear_test",
            "message": "before clear",
        },
        headers=auth_headers,
    )
    app.state.container.logging_runtime.flush()
    assert config.log_dir.exists()

    no_confirm = client.post("/api/v1/data/clear", json={"confirm": False}, headers=auth_headers)
    assert no_confirm.status_code == 422
    assert no_confirm.json()["code"] == 10001

    cleared = client.post("/api/v1/data/clear", json={"confirm": True}, headers=auth_headers)
    assert cleared.status_code == 200
    assert cleared.json()["data"] == {"cleared": True, "restart_required": True}
    assert not config.db_path.exists()
    assert not config.backup_dir.exists()
    assert not config.log_dir.exists()
    assert app.state.container.runtime.get() == RuntimeState.RESTART_PENDING
    blocked = client.get("/api/v1/accounts", headers=auth_headers)
    assert blocked.status_code == 409
    assert blocked.json()["code"] == 16004


def test_clear_data_failure_and_retry(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
    monkeypatch: Any,
) -> None:
    config = app.state.container.config
    config.backup_dir.mkdir(parents=True, exist_ok=True)
    (config.backup_dir / "tokenquota-20261215-080000.db").write_bytes(b"backup")
    original_rmtree = shutil.rmtree

    def failing_rmtree(path: Any, *args: Any, **kwargs: Any) -> None:
        if Path(path) == config.backup_dir:
            raise OSError("backup locked")
        original_rmtree(path, *args, **kwargs)

    monkeypatch.setattr("app.services.system.shutil.rmtree", failing_rmtree)
    failed = client.post("/api/v1/data/clear", json={"confirm": True}, headers=auth_headers)
    assert failed.status_code == 500
    body = failed.json()
    assert body["code"] == 16003
    assert body["data"] == {"stage": "delete_backups"}
    assert app.state.container.runtime.get() == RuntimeState.CLEAR_FAILED

    monkeypatch.setattr("app.services.system.shutil.rmtree", original_rmtree)
    retry = client.post("/api/v1/data/clear", json={"confirm": True}, headers=auth_headers)
    assert retry.status_code == 200
    assert retry.json()["data"] == {"cleared": True, "restart_required": True}
    assert app.state.container.runtime.get() == RuntimeState.RESTART_PENDING


def test_diagnostics_export_and_internal_logs(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
    tmp_path: Path,
) -> None:
    valid = client.post(
        "/api/v1/internal/logs",
        json={
            "level": "INFO",
            "module": "notification",
            "event": "notification_send_result",
            "message": "发送成功 key=sk-abcdef123456",
            "fields": {
                "account_id": "acc_1",
                "notification_type": "low_balance",
                "result": "success",
            },
        },
        headers=auth_headers,
    )
    assert valid.status_code == 200
    assert valid.json()["data"] == {"accepted": True}

    invalid = client.post(
        "/api/v1/internal/logs",
        json={
            "level": "TRACE",
            "module": "unknown",
            "event": "Bad Event",
            "message": "",
            "fields": {"api_key": "sk-secret"},
        },
        headers=auth_headers,
    )
    assert invalid.status_code == 422
    assert invalid.json()["code"] == 10001
    field_names = {item["field"] for item in invalid.json()["data"]["fields"]}
    assert {"level", "module", "event", "message", "fields.api_key"}.issubset(field_names)

    app.state.container.logging_runtime.flush()
    log_files = app.state.container.logging_runtime.log_files()
    assert log_files
    raw_logs = "\n".join(path.read_text(encoding="utf-8") for path in log_files)
    assert "sk-abcdef123456" not in raw_logs
    assert "[REDACTED_KEY]" in raw_logs
    assert "notification_send_result" in raw_logs

    for bad_path in (
        "relative.zip",
        str(tmp_path / "diag.txt"),
        str(tmp_path / "missing" / "diag.zip"),
    ):
        response = client.post(
            "/api/v1/diagnostics/export",
            json={"path": bad_path},
            headers=auth_headers,
        )
        assert response.status_code == 400
        assert response.json()["code"] == 16001

    target = tmp_path / "TokenQuota-diagnostics.zip"
    exported = client.post(
        "/api/v1/diagnostics/export",
        json={"path": str(target)},
        headers=auth_headers,
    )
    assert exported.status_code == 200
    result = exported.json()["data"]
    assert result["file_name"] == target.name
    assert result["size_bytes"] > 0
    assert target.exists()

    with zipfile.ZipFile(target) as archive:
        names = archive.namelist()
        assert "environment.json" in names
        assert any(name.startswith("logs/tokenquota-") for name in names)
        assert not any(name.endswith(".db") for name in names)
        environment = archive.read("environment.json").decode("utf-8")
        assert "0.1.0-test" in environment
        logs = "".join(
            archive.read(name).decode("utf-8")
            for name in names
            if name.startswith("logs/")
        )
        assert "sk-abcdef123456" not in logs
        assert "account_name" not in logs


def test_export_cleanup_temp_on_failure(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
    tmp_path: Path,
    monkeypatch: Any,
) -> None:
    import app.services.diagnostics as diagnostics_module

    original_zip = diagnostics_module.zipfile.ZipFile

    class BrokenZip:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            raise OSError("disk full")

    monkeypatch.setattr(diagnostics_module.zipfile, "ZipFile", BrokenZip)
    target = tmp_path / "broken.zip"
    response = client.post(
        "/api/v1/diagnostics/export",
        json={"path": str(target)},
        headers=auth_headers,
    )
    assert response.status_code == 500
    assert response.json()["code"] == 16002
    assert not target.exists()
    assert list(tmp_path.glob(".broken.zip.*.tmp")) == []
    monkeypatch.setattr(diagnostics_module.zipfile, "ZipFile", original_zip)
