"""Lightweight performance smoke for Phase 6 (P6-06-01)."""

from __future__ import annotations

import sqlite3
import time
from datetime import UTC, datetime, timedelta

from fastapi import FastAPI
from fastapi.testclient import TestClient

MAX_QUERY_SECONDS = 1.5


def _seed_large_dataset(app: FastAPI) -> None:
    config = app.state.container.config
    connection = sqlite3.connect(config.db_path)
    now = datetime(2026, 12, 15, 8, 0, 0, tzinfo=UTC)
    try:
        for index in range(20):
            account_id = f"acc_perf_{index:02d}"
            created = (now - timedelta(days=30 - index)).strftime("%Y-%m-%dT%H:%M:%SZ")
            connection.execute(
                "INSERT INTO accounts (id, platform, name, api_key_cipher, api_key_last4, api_key_hash, credential_status, enabled, created_at, updated_at, key_updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (
                    account_id,
                    "deepseek",
                    f"性能账号 {index}",
                    "cipher",
                    f"{index:04d}",
                    (f"perf{index}".encode().hex() + "0" * 64)[:64],
                    "normal",
                    1,
                    created,
                    created,
                    created,
                ),
            )
            connection.execute(
                "INSERT INTO query_statuses (account_id, last_started_at, last_finished_at, last_success_at, next_refresh_at, last_query_status, consecutive_failures, last_trigger_source, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
                (
                    account_id,
                    created,
                    created,
                    created,
                    "2026-12-16T00:00:00Z",
                    "SUCCESS",
                    0,
                    "scheduled",
                    created,
                ),
            )
            for point in range(60):
                fetched = (now - timedelta(hours=(59 - point) * 6)).strftime("%Y-%m-%dT%H:%M:%SZ")
                cursor = connection.execute(
                    "INSERT INTO balance_snapshots (account_id, fetched_at, trigger_source, is_available, created_at) VALUES (?,?,?,?,?)",
                    (account_id, fetched, "scheduled", 1, fetched),
                )
                snapshot_id = cursor.lastrowid
                connection.execute(
                    "INSERT INTO balance_details (snapshot_id, currency, total_balance, granted_balance, topped_up_balance, sort_order) VALUES (?,?,?,?,?,?)",
                    (snapshot_id, "CNY", f"{100 + index + point / 10:.2f}", "10.00", "90.00", 0),
                )
        connection.commit()
    finally:
        connection.close()


def test_large_dataset_core_queries_within_budget(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    _seed_large_dataset(app)
    checks = [
        ("GET", "/api/v1/accounts"),
        ("GET", "/api/v1/summary"),
        ("GET", "/api/v1/settings"),
        ("GET", "/api/v1/accounts/acc_perf_00/trend?currency=CNY&range=7d"),
    ]
    timings: dict[str, float] = {}
    for method, path in checks:
        started = time.perf_counter()
        response = client.request(method, path, headers=auth_headers)
        elapsed = time.perf_counter() - started
        timings[path] = elapsed
        assert response.status_code == 200, path
        assert elapsed < MAX_QUERY_SECONDS, f"{path} 耗时 {elapsed:.3f}s 超过阈值"
    accounts = client.get("/api/v1/accounts", headers=auth_headers).json()["data"]
    assert accounts["total"] == 20
    trend = client.get(checks[-1][1], headers=auth_headers).json()["data"]
    assert len(trend["points"]) > 0
    assert len(trend["points"]) <= 2000
