"""Settings API and validation tests (P2-04)."""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.helpers import seed_account, update_query_status


def test_settings_defaults_and_partial_update(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    response = client.get("/api/v1/settings", headers=auth_headers)
    assert response.status_code == 200
    data = response.json()["data"]
    assert len(data) == 20
    assert data["refresh_interval_minutes"] == 30
    assert data["threshold_cny"] == "10.00"
    assert data["threshold_usd"] == "0.00"
    assert data["theme"] == "system"
    assert data["floating_visible"] is False
    assert data["floating_account"] == "auto"

    patched = client.patch(
        "/api/v1/settings",
        json={
            "refresh_interval_minutes": 45,
            "theme": "dark",
            "threshold_cny": "8.5",
            "threshold_usd": "",
            "detailed_log": True,
        },
        headers=auth_headers,
    )
    assert patched.status_code == 200
    updated = patched.json()["data"]
    assert updated["refresh_interval_minutes"] == 45
    assert updated["theme"] == "dark"
    assert updated["threshold_cny"] == "8.50"
    assert updated["threshold_usd"] == "0.00"
    assert updated["detailed_log"] is True
    assert app.state.container.logging_runtime.is_detailed() is True

    persisted = client.get("/api/v1/settings", headers=auth_headers).json()["data"]
    assert persisted["theme"] == "dark"


def test_settings_validation_errors(
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    cases: list[dict[str, Any]] = [
        {"refresh_interval_minutes": 0},
        {"refresh_interval_minutes": 61},
        {"refresh_interval_minutes": 1.5},
        {"refresh_interval_minutes": True},
        {"theme": "blue"},
        {"threshold_cny": "-1"},
        {"threshold_cny": "1.234"},
        {"threshold_cny": 10},
        {"auto_start": "yes"},
        {"floating_position": {"x": 1}},
        {"floating_position": {"x": 1, "y": "2"}},
        {"main_window_state": {"x": 0, "y": 0, "width": 0, "height": 700, "maximized": False}},
        {"unknown_key": 1},
    ]
    for patch in cases:
        response = client.patch("/api/v1/settings", json=patch, headers=auth_headers)
        assert response.status_code == 422, patch
        assert response.json()["code"] == 14001, patch
        assert response.json()["data"]["fields"], patch

    empty_body = client.patch("/api/v1/settings", json={}, headers=auth_headers)
    assert empty_body.status_code == 422
    assert empty_body.json()["code"] == 14001

    after = client.get("/api/v1/settings", headers=auth_headers).json()["data"]
    assert after["refresh_interval_minutes"] == 30
    assert after["theme"] == "system"


def test_floating_account_must_be_available(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    database = app.state.container.database
    seed_account(database, "acc_enabled", name="可用", enabled=1)
    seed_account(database, "acc_disabled", name="禁用", enabled=0)
    seed_account(database, "acc_failed", name="异常", credential_status="decrypt_failed")

    ok = client.patch(
        "/api/v1/settings",
        json={"floating_account": "acc_enabled"},
        headers=auth_headers,
    )
    assert ok.status_code == 200
    assert ok.json()["data"]["floating_account"] == "acc_enabled"

    for invalid in ("acc_disabled", "acc_failed", "acc_missing"):
        response = client.patch(
            "/api/v1/settings",
            json={"floating_account": invalid},
            headers=auth_headers,
        )
        assert response.status_code == 422
        assert response.json()["code"] == 14001


def test_reset_settings_scope_and_preserved_values(
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    client.patch(
        "/api/v1/settings",
        json={
            "theme": "light",
            "refresh_interval_minutes": 5,
            "threshold_cny": "20.00",
            "first_close_hint_shown": True,
            "floating_position": {"x": 100, "y": 200},
            "main_window_state": {
                "x": 10,
                "y": 20,
                "width": 1280,
                "height": 800,
                "maximized": False,
            },
        },
        headers=auth_headers,
    )
    reset = client.post("/api/v1/settings/reset", headers=auth_headers)
    assert reset.status_code == 200
    data = reset.json()["data"]
    assert data["theme"] == "system"
    assert data["refresh_interval_minutes"] == 30
    assert data["threshold_cny"] == "10.00"
    assert data["first_close_hint_shown"] is True
    assert data["floating_position"] == {"x": 100, "y": 200}
    assert data["main_window_state"]["width"] == 1280


def test_interval_change_recalculates_next_refresh(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    created = client.post(
        "/api/v1/accounts",
        json={"api_key": "sk-settings-key-1234"},
        headers=auth_headers,
    ).json()["data"]
    database = app.state.container.database
    update_query_status(
        database,
        created["id"],
        last_finished_at="2026-12-15T07:00:00Z",
        next_refresh_at="2026-12-15T07:30:00Z",
    )
    patched = client.patch(
        "/api/v1/settings",
        json={"refresh_interval_minutes": 45},
        headers=auth_headers,
    )
    assert patched.status_code == 200
    detail = client.get(f"/api/v1/accounts/{created['id']}", headers=auth_headers).json()["data"]
    assert detail["next_refresh_at"] == "2026-12-15T07:45:00Z"
