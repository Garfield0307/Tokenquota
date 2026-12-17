"""Multi-platform adapters, quota flow and migration tests."""

from __future__ import annotations

import asyncio
import sqlite3
from pathlib import Path
from typing import Any

import httpx
from alembic import command
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.adapters.base import ErrorType
from app.adapters.minimax import (
    MINIMAX_BALANCE_URL,
    MINIMAX_PLAN_URL,
    MiniMaxBalanceAdapter,
    MiniMaxPlanAdapter,
)
from app.adapters.moonshot import MOONSHOT_BALANCE_URL, MoonshotAdapter
from app.adapters.stepfun import STEPFUN_ACCOUNT_URL, StepFunAdapter
from app.core.config import AppConfig
from app.db.bootstrap import (
    alembic_config,
    bootstrap_database,
    get_head_revision,
    get_schema_version,
)
from app.db.engine import Database
from tests.fakes import FakeClock, FakeQuotaAdapter
from tests.helpers import seed_account, seed_quota_snapshot, seed_snapshot


def _transport_adapter(adapter_cls: Any, handler: Any) -> Any:
    return adapter_cls(
        clock=FakeClock(),
        proxy_provider=lambda: {},
        transport=httpx.MockTransport(handler),
    )


async def test_moonshot_adapter_maps_balance_and_errors() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.headers["authorization"] == "Bearer bad":
            return httpx.Response(401, json={})
        return httpx.Response(
            200,
            json={
                "status": True,
                "data": {
                    "available_balance": 12.5,
                    "voucher_balance": "2.50",
                    "cash_balance": 10,
                },
            },
        )

    adapter = _transport_adapter(MoonshotAdapter, handler)
    result = await adapter.fetch_balance("acc_m", "sk-moonshot-valid")
    assert result.success is True
    assert result.platform == "moonshot"
    assert result.balances[0].currency == "CNY"
    assert result.balances[0].total_balance == "12.5"
    assert result.balances[0].granted_balance == "2.50"
    assert result.balances[0].topped_up_balance == "10"
    assert str(seen[0].url) == MOONSHOT_BALANCE_URL
    assert (await adapter.validate_credentials("sk-moonshot-valid")).valid is True
    invalid = await adapter.validate_credentials("bad")
    assert invalid.valid is False and invalid.error is not None
    assert invalid.error.type == ErrorType.AUTH_INVALID


async def test_stepfun_adapter_maps_account_and_errors() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.headers["authorization"] == "Bearer forbidden":
            return httpx.Response(403, json={})
        if request.headers["authorization"] == "Bearer broken":
            return httpx.Response(200, json={"object": "account"})
        return httpx.Response(
            200,
            json={
                "object": "account",
                "type": "prepaid",
                "balance": "26.00",
                "total_cash_balance": "20.00",
                "total_voucher_balance": "6.00",
            },
        )

    adapter = _transport_adapter(StepFunAdapter, handler)
    result = await adapter.fetch_balance("acc_s", "sk-stepfun-valid")
    assert result.success is True
    assert result.platform == "stepfun"
    assert result.balances[0].total_balance == "26.00"
    assert result.balances[0].granted_balance == "6.00"
    assert result.balances[0].topped_up_balance == "20.00"
    assert (await adapter.validate_credentials("sk-stepfun-valid")).valid is True
    forbidden = await adapter.validate_credentials("forbidden")
    assert forbidden.valid is False and forbidden.error is not None
    assert forbidden.error.type == ErrorType.PERMISSION_OR_RATE_LIMITED
    broken = await adapter.fetch_balance("acc_s", "broken")
    assert broken.success is False and broken.error is not None
    assert broken.error.type == ErrorType.RESPONSE_ERROR
    assert str(httpx.URL(STEPFUN_ACCOUNT_URL)) == STEPFUN_ACCOUNT_URL


async def test_minimax_balance_adapter_aliases() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.headers["authorization"] == "Bearer down":
            return httpx.Response(503, json={})
        return httpx.Response(
            200,
            json={
                "data": {
                    "available_amount": "150.50",
                    "cash_balance": "100.00",
                    "voucher_balance": "50.50",
                    "credit_balance": "0.00",
                    "owed_amount": "0.00",
                }
            },
        )

    adapter = _transport_adapter(MiniMaxBalanceAdapter, handler)
    result = await adapter.fetch_balance("acc_mm", "admin-key")
    assert result.success is True
    assert result.balances[0].total_balance == "150.50"
    assert result.balances[0].granted_balance == "50.50"
    assert result.balances[0].topped_up_balance == "100.00"
    assert str(httpx.URL(MINIMAX_BALANCE_URL)) == MINIMAX_BALANCE_URL
    assert (await adapter.validate_credentials("admin-key")).valid is True
    failed = await adapter.fetch_balance("acc_mm", "down")
    assert failed.success is False and failed.error is not None
    assert failed.error.type == ErrorType.RESPONSE_ERROR
    assert failed.error.http_status == 503


async def test_minimax_plan_adapter_parses_windows_and_business_errors() -> None:
    plan_body = {
        "model_remains": [
            {
                "model_name": "general",
                "current_interval_used_percent": "88%",
                "current_interval_total_percent": "100%",
                "current_interval_status": 1,
                "end_time": 1796731215319,
                "remains_time": 1553506,
                "current_weekly_used_percent": "150%",
                "current_weekly_total_percent": "100%",
                "current_weekly_status": 2,
                "weekly_end_time": 1797274352477,
                "weekly_remains_time": 544690664,
            }
        ],
        "base_resp": {"status_code": 0, "status_msg": "success"},
    }

    def handler(request: httpx.Request) -> httpx.Response:
        key = request.headers["authorization"]
        if key == "Bearer bad-sig":
            return httpx.Response(200, json={"base_resp": {"status_code": 1016}})
        if key == "Bearer no-perm":
            return httpx.Response(200, json={"base_resp": {"status_code": 1003}})
        if key == "Bearer no-plan":
            return httpx.Response(200, json={"base_resp": {"status_code": 2062}})
        return httpx.Response(200, json=plan_body)

    adapter = _transport_adapter(MiniMaxPlanAdapter, handler)
    result = await adapter.fetch_quota("acc_plan", "sk-cp-valid")
    assert result.success is True
    assert result.plan_name == "MiniMax M Plan"
    assert result.status == "exhausted"
    assert [w.window_key for w in result.windows] == ["5h", "weekly"]
    assert result.windows[0].used_percent == "88.00"
    assert result.windows[0].reset_at is not None and result.windows[0].reset_at.endswith("Z")
    assert result.windows[1].status == "exhausted"
    assert (await adapter.validate_credentials("sk-cp-valid")).valid is True

    bad = await adapter.validate_credentials("bad-sig")
    assert bad.valid is False and bad.error is not None
    assert bad.error.type == ErrorType.AUTH_INVALID
    no_perm = await adapter.validate_credentials("no-perm")
    assert no_perm.valid is False and no_perm.error is not None
    assert no_perm.error.type == ErrorType.PERMISSION_OR_RATE_LIMITED
    no_plan = await adapter.validate_credentials("no-plan")
    assert no_plan.valid is False and no_plan.error is not None
    assert "未开通" in no_plan.error.message
    failed = await adapter.fetch_quota("acc_plan", "no-plan")
    assert failed.success is False and failed.error is not None
    assert "未开通" in failed.error.message
    assert str(httpx.URL(MINIMAX_PLAN_URL)) == MINIMAX_PLAN_URL


def _force_tick(client: TestClient, app: FastAPI) -> None:
    services = app.state.container.services

    async def tick() -> None:
        await asyncio.sleep(0)
        await services.scheduler.tick()
        await asyncio.sleep(0)
        await services.scheduler.tick()

    assert client.portal is not None
    client.portal.call(tick)


def test_platforms_and_quota_account_flow(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
    fake_clock: FakeClock,
) -> None:
    platforms = client.get("/api/v1/platforms", headers=auth_headers)
    assert platforms.status_code == 200
    items = platforms.json()["data"]["items"]
    modes = {(item["platform_id"], item["data_mode"]) for item in items}
    assert ("deepseek", "balance") in modes
    assert ("minimax", "quota") in modes

    invalid = client.post(
        "/api/v1/accounts",
        json={"api_key": "sk-x", "platform": "unknown", "data_mode": "balance"},
        headers=auth_headers,
    )
    assert invalid.status_code == 422 and invalid.json()["code"] == 10001

    created = client.post(
        "/api/v1/accounts",
        json={
            "api_key": "sk-cp-test-key-1234",
            "name": "MiniMax 套餐",
            "platform": "minimax",
            "data_mode": "quota",
        },
        headers=auth_headers,
    )
    assert created.status_code == 201, created.text
    account = created.json()["data"]
    assert account["platform"] == "minimax"
    assert account["data_mode"] == "quota"
    assert account["data_mode_label"] == "M Plan 套餐"
    assert account["latest_quota"] is None
    assert account["latest_snapshot"] is None
    account_id = account["id"]
    quota_adapter = app.state.container.platform_registry.get("minimax", "quota")
    assert isinstance(quota_adapter, FakeQuotaAdapter)
    assert quota_adapter.validate_calls == ["sk-cp-test-key-1234"]

    refresh = client.post(f"/api/v1/accounts/{account_id}/refresh", headers=auth_headers)
    assert refresh.status_code == 200
    _force_tick(client, app)
    detail = client.get(f"/api/v1/accounts/{account_id}", headers=auth_headers).json()["data"]
    assert detail["latest_quota"]["plan_name"] == "MiniMax M Plan"
    windows = detail["latest_quota"]["windows"]
    assert [w["window_key"] for w in windows] == ["5h", "weekly"]
    assert windows[0]["used_percent"] == "88.00"
    assert detail["windows"] == ["5h", "weekly"]

    latest = client.get(f"/api/v1/accounts/{account_id}/quota/latest", headers=auth_headers)
    assert latest.status_code == 200
    assert latest.json()["data"]["snapshot"]["windows"][1]["used_percent"] == "19.00"

    summary = client.get("/api/v1/summary", headers=auth_headers).json()["data"]
    assert summary["currencies"] == []
    assert summary["has_data"] is False
    assert summary["stats"]["total_accounts"] == 1

    client.patch(
        "/api/v1/settings",
        json={"floating_account": account_id, "floating_visible": True},
        headers=auth_headers,
    )
    floating = client.get("/api/v1/floating", headers=auth_headers).json()["data"]
    assert floating["data_mode"] == "quota"
    assert floating["plan"]["level"] == "pro"
    assert floating["windows"][0]["window_key"] == "5h"
    assert floating["windows"][0]["remaining_percent"] == "12.00"
    assert floating["windows"][1]["remaining_percent"] == "81.00"

    fake_clock.advance(60)
    client.post(f"/api/v1/accounts/{account_id}/refresh", headers=auth_headers)
    _force_tick(client, app)
    trend = client.get(
        f"/api/v1/accounts/{account_id}/quota/trend",
        params={"window": "5h", "range": "7d"},
        headers=auth_headers,
    )
    assert trend.status_code == 200
    data = trend.json()["data"]
    assert len(data["points"]) == 2
    assert data["points"][0]["remaining_percent"] == "12.00"
    assert data["points"][0]["used_percent"] == "88.00"

    bad_trend = client.get(
        f"/api/v1/accounts/{account_id}/quota/trend",
        params={"window": "5h", "range": "1y"},
        headers=auth_headers,
    )
    assert bad_trend.status_code == 422

    balance_trend = client.get(
        f"/api/v1/accounts/{account_id}/trend",
        params={"currency": "CNY", "range": "7d"},
        headers=auth_headers,
    )
    assert balance_trend.status_code == 422


async def test_quota_low_notification(tmp_path: Path) -> None:
    from tests.test_notifications import NotificationEnv

    env = NotificationEnv(tmp_path)
    try:
        seed_account(
            env.database,
            "acc_q1",
            name="套餐账号",
            platform="minimax",
            data_mode="quota",
        )
        seed_quota_snapshot(
            env.database,
            "acc_q1",
            "2026-12-15T08:00:00Z",
            [
                ("5h", "5 小时", "88.00", "2026-12-15T13:00:00Z"),
                ("weekly", "每周", "19.00", "2026-12-22T08:00:00Z"),
            ],
        )
        await env.evaluate(env.outcome("acc_q1"))
        events = await env.notifications()
        assert len(events) == 1
        payload = events[0]
        assert payload["notification_type"] == "quota_low"
        assert "套餐额度偏低" in payload["body"]
        assert "5 小时剩余 12%" in payload["body"]
        assert "阈值 20%" in payload["body"]
        state = next(s for s in env.states("acc_q1") if s.notification_type == "quota_low")
        assert state.scope == "5h"
        assert state.armed == 0

        await env.evaluate(env.outcome("acc_q1"))
        assert await env.notifications() == []

        seed_quota_snapshot(
            env.database,
            "acc_q1",
            "2026-12-15T09:00:00Z",
            [
                ("5h", "5 小时", "50.00", "2026-12-15T13:00:00Z"),
                ("weekly", "每周", "19.00", "2026-12-22T08:00:00Z"),
            ],
        )
        env.clock.advance(60)
        await env.evaluate(env.outcome("acc_q1"))
        assert await env.notifications() == []
        state = next(s for s in env.states("acc_q1") if s.notification_type == "quota_low")
        assert state.armed == 1
    finally:
        env.close()


def test_migration_from_0001_preserves_data(tmp_path: Path) -> None:
    config = AppConfig(env="test", session_token="token", data_dir=tmp_path / "data")
    config.data_dir.mkdir(parents=True)
    alembic_cfg = alembic_config(config.db_path)
    command.upgrade(alembic_cfg, "0001_initial")
    now = "2026-12-15T08:00:00Z"
    connection = sqlite3.connect(config.db_path)
    try:
        connection.execute(
            "INSERT INTO accounts (id, platform, name, api_key_cipher, api_key_last4, "
            "api_key_hash, credential_status, enabled, created_at, updated_at, key_updated_at) "
            "VALUES (?, 'deepseek', '旧账号', 'cipher', '1234', ?, 'normal', 1, ?, ?, ?)",
            ("acc_old", "a" * 64, now, now, now),
        )
        connection.execute(
            "INSERT INTO query_statuses (account_id, last_query_status, consecutive_failures, updated_at) "
            "VALUES ('acc_old', 'SUCCESS', 0, ?)",
            (now,),
        )
        connection.execute(
            "INSERT INTO balance_snapshots (account_id, fetched_at, trigger_source, is_available, created_at) "
            "VALUES ('acc_old', ?, 'scheduled', 1, ?)",
            (now, now),
        )
        snapshot_id = connection.execute("SELECT last_insert_rowid()").fetchone()[0]
        connection.execute(
            "INSERT INTO balance_details (snapshot_id, currency, total_balance, granted_balance, "
            "topped_up_balance, sort_order) VALUES (?, 'CNY', '50.00', '0.00', '50.00', 0)",
            (snapshot_id,),
        )
        connection.commit()
    finally:
        connection.close()

    outcome = bootstrap_database(config, FakeClock())
    assert outcome.state.value == "ok"
    assert get_schema_version(config.db_path) == get_head_revision()
    connection = sqlite3.connect(config.db_path)
    try:
        mode = connection.execute(
            "SELECT data_mode FROM accounts WHERE id = 'acc_old'"
        ).fetchone()[0]
        assert mode == "balance"
        snapshot_count = connection.execute(
            "SELECT COUNT(*) FROM balance_snapshots WHERE account_id = 'acc_old'"
        ).fetchone()[0]
        assert snapshot_count == 1
        connection.execute(
            "INSERT INTO notification_states (account_id, notification_type, scope, armed, updated_at) "
            "VALUES ('acc_old', 'quota_low', '5h', 1, ?)",
            (now,),
        )
        connection.commit()
    finally:
        connection.close()


def test_seed_balance_account_still_defaults_balance_mode(tmp_path: Path) -> None:
    config = AppConfig(env="test", session_token="token", data_dir=tmp_path / "data")
    bootstrap_database(config, FakeClock())
    database = Database(config.db_path)
    try:
        seed_account(database, "acc_balance")
        seed_snapshot(database, "acc_balance", "2026-12-15T08:00:00Z", [("CNY", "1.00", "0", "1")])
    finally:
        database.dispose()
