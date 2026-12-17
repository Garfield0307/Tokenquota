"""Cross-module backend integration flow test (P2-11)."""

from __future__ import annotations

import asyncio

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.adapters.base import BalanceEntry, BalanceResult
from app.core.clock import format_utc
from app.models.notification_state import NotificationState
from tests.fakes import FakeAdapter


def test_account_refresh_summary_trend_floating_notification_flow(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
    fake_adapter: FakeAdapter,
    fake_clock: object,
) -> None:
    def fetch_handler(account_id: str, _key: str) -> BalanceResult:
        from tests.fakes import FakeClock

        clock = fake_clock if isinstance(fake_clock, FakeClock) else FakeClock()
        return BalanceResult(
            platform="deepseek",
            account_id=account_id,
            query_status="SUCCESS",
            fetched_at=format_utc(clock.now()),
            is_available=True,
            balances=[
                BalanceEntry(
                    currency="CNY",
                    total_balance="5.00",
                    granted_balance="0",
                    topped_up_balance="5.00",
                )
            ],
            error=None,
        )

    fake_adapter.fetch_handler = fetch_handler
    created = client.post(
        "/api/v1/accounts",
        json={"api_key": "sk-integration-key-1234", "name": "集成账号"},
        headers=auth_headers,
    )
    assert created.status_code == 201
    account_id = created.json()["data"]["id"]

    services = app.state.container.services

    async def run_startup_round() -> None:
        await services.scheduler.create_startup_round()
        for _ in range(3):
            await asyncio.sleep(0)
            await services.scheduler.tick()

    assert client.portal is not None
    client.portal.call(run_startup_round)

    detail = client.get(f"/api/v1/accounts/{account_id}", headers=auth_headers).json()["data"]
    assert detail["latest_snapshot"]["balances"][0]["total_balance"] == "5.00"
    summary = client.get("/api/v1/summary", headers=auth_headers).json()["data"]
    assert summary["currencies"] == [{"currency": "CNY", "total_balance": "5.00"}]
    trend = client.get(
        f"/api/v1/accounts/{account_id}/trend?currency=CNY&range=7d",
        headers=auth_headers,
    ).json()["data"]
    assert trend["points"][0]["total_balance"] == "5.00"
    floating = client.get("/api/v1/floating", headers=auth_headers).json()["data"]
    assert floating["balances"][0]["total_balance"] == "5.00"

    with app.state.container.database.session() as session:
        states = list(session.scalars(select(NotificationState)).all())
    low_states = [s for s in states if s.notification_type == "low_balance"]
    assert len(low_states) == 1
    assert low_states[0].armed == 0
    assert low_states[0].scope == "CNY"

    settings = client.get("/api/v1/settings", headers=auth_headers).json()["data"]
    assert settings["floating_account"] == "auto"
