"""API contract coverage checks for Phase 6 (P6-03)."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

EXPECTED_OPERATIONS = {
    ("GET", "/api/health"),
    ("GET", "/api/v1/accounts"),
    ("POST", "/api/v1/accounts"),
    ("GET", "/api/v1/accounts/{account_id}"),
    ("PATCH", "/api/v1/accounts/{account_id}"),
    ("PUT", "/api/v1/accounts/{account_id}/key"),
    ("DELETE", "/api/v1/accounts/{account_id}"),
    ("GET", "/api/v1/accounts/{account_id}/trend"),
    ("GET", "/api/v1/accounts/{account_id}/quota/latest"),
    ("GET", "/api/v1/accounts/{account_id}/quota/trend"),
    ("GET", "/api/v1/platforms"),
    ("POST", "/api/v1/accounts/{account_id}/refresh"),
    ("GET", "/api/v1/summary"),
    ("POST", "/api/v1/refresh"),
    ("GET", "/api/v1/refresh/status"),
    ("GET", "/api/v1/refresh/last"),
    ("GET", "/api/v1/floating"),
    ("GET", "/api/v1/settings"),
    ("PATCH", "/api/v1/settings"),
    ("POST", "/api/v1/settings/reset"),
    ("GET", "/api/v1/system/info"),
    ("POST", "/api/v1/system/wake"),
    ("POST", "/api/v1/system/shutdown"),
    ("GET", "/api/v1/system/repair"),
    ("POST", "/api/v1/system/repair"),
    ("POST", "/api/v1/data/clear"),
    ("POST", "/api/v1/diagnostics/export"),
    ("POST", "/api/v1/internal/logs"),
    ("GET", "/api/v1/events"),
}


def test_openapi_exposes_all_29_operations(app: FastAPI) -> None:
    paths = app.openapi()["paths"]
    operations = {
        (method.upper(), path)
        for path, item in paths.items()
        if path.startswith("/api/")
        for method in item
        if method.upper() in {"GET", "POST", "PUT", "PATCH", "DELETE"}
    }
    assert operations == EXPECTED_OPERATIONS


def test_all_api_operations_require_bearer_token(client: TestClient) -> None:
    for method, path in sorted(EXPECTED_OPERATIONS):
        concrete = path.replace("{account_id}", "acc_missing")
        response = client.request(method, concrete)
        assert response.status_code == 401, f"{method} {concrete} 应要求认证"
        body = response.json()
        assert body == {
            "code": 10000,
            "message": "未认证或会话令牌无效",
            "data": None,
        }


def test_success_envelopes_have_uniform_shape(
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    for path in (
        "/api/health",
        "/api/v1/accounts",
        "/api/v1/summary",
        "/api/v1/floating",
        "/api/v1/settings",
        "/api/v1/platforms",
        "/api/v1/system/info",
        "/api/v1/refresh/status",
        "/api/v1/refresh/last",
    ):
        response = client.get(path, headers=auth_headers)
        assert response.status_code == 200, path
        body = response.json()
        assert set(body) == {"code", "message", "data"}
        assert body["code"] == 0
        assert body["message"] == "ok"


def test_validation_and_not_found_envelopes(
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    invalid = client.post("/api/v1/accounts", json={}, headers=auth_headers)
    assert invalid.status_code == 422
    assert invalid.json()["code"] == 10001

    invalid_settings = client.patch(
        "/api/v1/settings",
        json={"unknown_key": 1},
        headers=auth_headers,
    )
    assert invalid_settings.status_code == 422
    assert invalid_settings.json()["code"] == 14001
    assert invalid_settings.json()["data"]["fields"]

    on_missing = client.get("/api/v1/accounts/acc_missing", headers=auth_headers)
    assert on_missing.status_code == 404
    assert on_missing.json()["code"] == 11003

    not_found = client.get("/api/v1/no-such-route", headers=auth_headers)
    assert not_found.status_code == 404
    assert not_found.json()["code"] == 10002

    method_not_allowed = client.put(
        "/api/v1/settings",
        json={},
        headers=auth_headers,
    )
    assert method_not_allowed.status_code == 405
    assert method_not_allowed.json()["code"] == 10004


def test_create_account_and_key_validation_errors(
    client: TestClient,
    auth_headers: dict[str, str],
    fake_adapter: object,
) -> None:
    from tests.fakes import FakeAdapter

    assert isinstance(fake_adapter, FakeAdapter)
    created = client.post(
        "/api/v1/accounts",
        json={"api_key": "sk-contract-1234", "name": "契约账号"},
        headers=auth_headers,
    )
    assert created.status_code == 201
    account_id = created.json()["data"]["id"]

    duplicate = client.post(
        "/api/v1/accounts",
        json={"api_key": "sk-contract-1234"},
        headers=auth_headers,
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["code"] == 11002

    too_long = client.post(
        "/api/v1/accounts",
        json={"api_key": "x" * 201},
        headers=auth_headers,
    )
    assert too_long.status_code == 422
    assert too_long.json()["code"] == 10001

    missing_name = client.patch(
        f"/api/v1/accounts/{account_id}",
        json={"name": "x" * 31},
        headers=auth_headers,
    )
    assert missing_name.status_code == 422
    assert missing_name.json()["code"] == 10001
