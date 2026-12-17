"""Floating view API tests (P2-08)."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.helpers import seed_account, seed_snapshot


def test_floating_placeholders_and_auto_selection(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    empty = client.get("/api/v1/floating", headers=auth_headers)
    assert empty.status_code == 200
    assert empty.json()["data"]["placeholder"] == "no_accounts"
    assert empty.json()["data"]["resolved_account_id"] is None

    database = app.state.container.database
    seed_account(database, "acc_f1", name="无快照", created_at="2026-12-10T08:00:00Z")
    seed_account(database, "acc_f2", name="有快照", created_at="2026-12-11T08:00:00Z")
    seed_account(database, "acc_f3", name="更早?", enabled=0, created_at="2026-12-09T08:00:00Z")
    seed_snapshot(
        database,
        "acc_f2",
        "2026-12-15T08:00:00Z",
        [("CNY", "88.00", "0", "88"), ("USD", "2.00", "0", "2")],
    )

    # Specified account without snapshot -> no_data.
    client.patch(
        "/api/v1/settings",
        json={"floating_account": "acc_f1", "floating_visible": True},
        headers=auth_headers,
    )
    specified = client.get("/api/v1/floating", headers=auth_headers).json()["data"]
    assert specified["account_mode"] == "acc_f1"
    assert specified["resolved_account_id"] == "acc_f1"
    assert specified["placeholder"] == "no_data"
    assert specified["balances"] == []

    client.patch(
        "/api/v1/settings",
        json={"floating_account": "auto"},
        headers=auth_headers,
    )
    auto = client.get("/api/v1/floating", headers=auth_headers).json()["data"]
    assert auto["account_mode"] == "auto"
    assert auto["resolved_account_id"] == "acc_f2"
    assert auto["placeholder"] is None
    assert auto["visible"] is True
    assert [b["currency"] for b in auto["balances"]] == ["CNY", "USD"]
    assert auto["updated_at"] == "2026-12-15T08:00:00Z"


def test_floating_no_available_and_fallback(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    database = app.state.container.database
    seed_account(database, "acc_g1", name="A", created_at="2026-12-10T08:00:00Z")
    seed_account(database, "acc_g2", name="B", created_at="2026-12-11T08:00:00Z")
    seed_snapshot(database, "acc_g1", "2026-12-15T08:00:00Z", [("CNY", "10.00", "0", "10")])
    seed_snapshot(database, "acc_g2", "2026-12-15T08:00:00Z", [("CNY", "20.00", "0", "20")])

    client.patch(
        "/api/v1/settings",
        json={"floating_account": "acc_g1"},
        headers=auth_headers,
    )
    # Disabling the specified account triggers fallback reset to auto.
    client.patch(
        "/api/v1/accounts/acc_g1",
        json={"enabled": False},
        headers=auth_headers,
    )
    settings = client.get("/api/v1/settings", headers=auth_headers).json()["data"]
    assert settings["floating_account"] == "auto"
    view = client.get("/api/v1/floating", headers=auth_headers).json()["data"]
    assert view["account_mode"] == "auto"
    assert view["resolved_account_id"] == "acc_g2"

    # Disable remaining account -> no_available.
    client.patch(
        "/api/v1/accounts/acc_g2",
        json={"enabled": False},
        headers=auth_headers,
    )
    no_available = client.get("/api/v1/floating", headers=auth_headers).json()["data"]
    assert no_available["placeholder"] == "no_available"
    assert no_available["resolved_account_id"] is None


def test_floating_failed_query_keeps_last_snapshot(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    database = app.state.container.database
    seed_account(database, "acc_h1", name="A")
    seed_snapshot(database, "acc_h1", "2026-12-15T08:00:00Z", [("CNY", "30.00", "0", "30")])
    client.get("/api/v1/floating", headers=auth_headers)
    from tests.helpers import update_query_status

    update_query_status(
        database,
        "acc_h1",
        last_query_status="FAILED",
        last_error_type="NETWORK_ERROR",
        last_error_message="网络失败",
    )
    view = client.get("/api/v1/floating", headers=auth_headers).json()["data"]
    assert view["placeholder"] is None
    assert view["balances"][0]["total_balance"] == "30.00"
