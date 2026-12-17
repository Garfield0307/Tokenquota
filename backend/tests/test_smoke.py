"""Smoke tests for the backend shell and lifecycle."""

from fastapi.testclient import TestClient


def test_health_requires_token(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 401
    body = response.json()
    assert body["code"] == 10000
    assert body["data"] is None


def test_health_with_token(client: TestClient, auth_headers: dict[str, str]) -> None:
    response = client.get("/api/health", headers=auth_headers)
    assert response.status_code == 200
    body = response.json()
    assert body["code"] == 0
    assert body["message"] == "ok"
    assert body["data"]["status"] == "ok"
    assert body["data"]["app_version"] == "0.1.0-test"
