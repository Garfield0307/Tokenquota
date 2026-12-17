"""Refresh API tests (P2-05 / P2-11 integration)."""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.fakes import FakeClock


def _force_tick(client: TestClient, app: FastAPI) -> None:
    services = app.state.container.services

    async def tick() -> None:
        await asyncio.sleep(0)
        await services.scheduler.tick()
        await asyncio.sleep(0)
        await services.scheduler.tick()

    assert client.portal is not None
    client.portal.call(tick)


def _create(
    client: TestClient,
    auth_headers: dict[str, str],
    key: str,
    name: str | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {"api_key": key}
    if name:
        payload["name"] = name
    response = client.post("/api/v1/accounts", json=payload, headers=auth_headers)
    assert response.status_code == 201
    data: dict[str, Any] = response.json()["data"]
    return data


def test_single_refresh_end_to_end_and_too_soon(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
    fake_clock: FakeClock,
) -> None:
    account = _create(client, auth_headers, "sk-refresh-key-1234", "刷新账号")
    account_id = account["id"]

    response = client.post(f"/api/v1/accounts/{account_id}/refresh", headers=auth_headers)
    assert response.status_code == 200
    round_data = response.json()["data"]
    assert round_data["trigger_source"] == "manual_single"
    assert round_data["status"] == "running"
    assert round_data["running"] == 1

    status = client.get("/api/v1/refresh/status", headers=auth_headers).json()["data"]
    assert status["active"] is True
    assert status["rounds"][0]["round_id"] == round_data["round_id"]

    _force_tick(client, app)
    last = client.get("/api/v1/refresh/last", headers=auth_headers).json()["data"]["result"]
    assert last is not None
    assert last["round_id"] == round_data["round_id"]
    assert last["success"] == 1
    assert last["failed"] == 0

    detail = client.get(f"/api/v1/accounts/{account_id}", headers=auth_headers).json()["data"]
    assert detail["status"] == "normal"
    assert detail["latest_snapshot"]["balances"][0]["currency"] == "CNY"
    assert detail["latest_snapshot"]["balances"][0]["total_balance"] == "100.00"
    assert detail["currencies"] == ["CNY"]
    assert detail["last_trigger_source"] == "manual_single"

    summary = client.get("/api/v1/summary", headers=auth_headers).json()["data"]
    assert summary["currencies"] == [{"currency": "CNY", "total_balance": "100.00"}]

    trend = client.get(
        f"/api/v1/accounts/{account_id}/trend",
        params={"currency": "CNY", "range": "7d"},
        headers=auth_headers,
    ).json()["data"]
    assert trend["granularity"] == "raw"
    assert len(trend["points"]) == 1

    too_soon = client.post(f"/api/v1/accounts/{account_id}/refresh", headers=auth_headers)
    assert too_soon.status_code == 409
    assert too_soon.json()["code"] == 12004
    assert too_soon.json()["data"]["retry_after_seconds"] == 30

    fake_clock.advance(30)
    retry = client.post(f"/api/v1/accounts/{account_id}/refresh", headers=auth_headers)
    assert retry.status_code == 200


def test_global_refresh_and_conflict_codes(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    empty = client.post("/api/v1/refresh", headers=auth_headers)
    assert empty.status_code == 409
    assert empty.json()["code"] == 12007

    first = _create(client, auth_headers, "sk-global-key-1111", "A")
    second = _create(client, auth_headers, "sk-global-key-2222", "B")
    response = client.post("/api/v1/refresh", headers=auth_headers)
    assert response.status_code == 200
    round_id = response.json()["data"]["round_id"]
    duplicate = client.post("/api/v1/refresh", headers=auth_headers)
    assert duplicate.status_code == 409
    assert duplicate.json()["code"] == 12003
    assert duplicate.json()["data"]["round_id"] == round_id

    _force_tick(client, app)
    last = client.get("/api/v1/refresh/last", headers=auth_headers).json()["data"]["result"]
    assert last["total"] == 2
    assert last["success"] == 2

    client.patch(
        f"/api/v1/accounts/{first['id']}",
        json={"enabled": False},
        headers=auth_headers,
    )
    disabled = client.post(f"/api/v1/accounts/{first['id']}/refresh", headers=auth_headers)
    assert disabled.status_code == 409
    assert disabled.json()["code"] == 12005

    missing = client.post("/api/v1/accounts/missing/refresh", headers=auth_headers)
    assert missing.status_code == 404
    assert missing.json()["code"] == 11003

    # Credential abnormal account cannot be refreshed.
    with app.state.container.database.transaction() as session:
        from app.models.account import Account

        account = session.get(Account, second["id"])
        assert account is not None
        account.api_key_cipher = "invalid-cipher"
    client.get("/api/v1/accounts", headers=auth_headers)
    credential = client.post(f"/api/v1/accounts/{second['id']}/refresh", headers=auth_headers)
    assert credential.status_code == 409
    assert credential.json()["code"] == 12006
