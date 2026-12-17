"""Unified errors, auth, body limit and maintenance gating tests."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError

from app.core.errors import AccountNotFoundError
from app.core.runtime import RuntimeState
from app.core.security import MAX_BODY_BYTES


def _add_test_routes(app: FastAPI) -> None:
    @app.get("/api/v1/test/validate")
    async def validate(q: int) -> dict[str, object]:
        return {"code": 0, "message": "ok", "data": {"q": q}}

    @app.get("/api/v1/test/domain")
    async def domain_error() -> dict[str, object]:
        raise AccountNotFoundError()

    @app.get("/api/v1/test/integrity")
    async def integrity_error() -> dict[str, object]:
        raise IntegrityError(
            "insert into accounts",
            {},
            Exception("UNIQUE constraint failed: accounts.platform, accounts.api_key_hash"),
        )

    @app.get("/api/v1/test/crash")
    async def crash() -> dict[str, object]:
        raise RuntimeError("boom")


def test_missing_or_wrong_token_is_rejected(
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    for headers in ({}, {"Authorization": "Bearer wrong"}, {"Authorization": "Basic abc"}):
        response = client.get("/api/health", headers=headers)
        assert response.status_code == 401
        assert response.json()["code"] == 10000

    assert client.get("/api/health", headers=auth_headers).status_code == 200


def test_validation_error_shape(
    app: FastAPI,
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    _add_test_routes(app)
    response = client.get("/api/v1/test/validate?q=abc", headers=auth_headers)
    assert response.status_code == 422
    body = response.json()
    assert body["code"] == 10001
    fields = body["data"]["fields"]
    assert fields and fields[0]["field"] == "query.q"


def test_domain_error_mapping(
    app: FastAPI,
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    _add_test_routes(app)
    response = client.get("/api/v1/test/domain", headers=auth_headers)
    assert response.status_code == 404
    assert response.json()["code"] == 11003


def test_integrity_error_duplicate_key_mapping(
    app: FastAPI,
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    _add_test_routes(app)
    response = client.get("/api/v1/test/integrity", headers=auth_headers)
    assert response.status_code == 409
    assert response.json()["code"] == 11002


def test_unexpected_error_returns_500_envelope(
    app: FastAPI,
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    _add_test_routes(app)
    response = client.get("/api/v1/test/crash", headers=auth_headers)
    assert response.status_code == 500
    body = response.json()
    assert body["code"] == 50000
    assert "Traceback" not in body["message"]


def test_unknown_route_and_method(
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    missing = client.get("/api/v1/not-found", headers=auth_headers)
    assert missing.status_code == 404
    assert missing.json()["code"] == 10002

    wrong_method = client.post("/api/health", headers=auth_headers)
    assert wrong_method.status_code == 405
    assert wrong_method.json()["code"] == 10004


def test_body_too_large_is_rejected(
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    response = client.post(
        "/api/v1/anything",
        content=b"x" * (MAX_BODY_BYTES + 1),
        headers=auth_headers,
    )
    assert response.status_code == 413
    assert response.json()["code"] == 10005


def test_maintenance_state_gating_allows_health_only(
    app: FastAPI,
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    _add_test_routes(app)
    container = app.state.container
    container.runtime.set(RuntimeState.REPAIR_REQUIRED)
    try:
        health = client.get("/api/health", headers=auth_headers)
        assert health.status_code == 200
        assert health.json()["data"]["status"] == "repair_required"

        blocked = client.get("/api/v1/test/validate?q=1", headers=auth_headers)
        assert blocked.status_code == 503
        assert blocked.json()["code"] == 13005

        no_auth = client.get("/api/v1/test/validate?q=1")
        assert no_auth.status_code == 401
    finally:
        container.runtime.set(RuntimeState.OK)
