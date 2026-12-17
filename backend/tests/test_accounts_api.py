"""Account API tests (P2-02 / P2-03)."""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.adapters.base import ErrorInfo, ErrorType, ValidateResult
from tests.fakes import FakeAdapter


def _post_account(
    client: TestClient,
    auth_headers: dict[str, str],
    key: str,
    name: str | None = None,
) -> Any:
    payload: dict[str, Any] = {"api_key": key}
    if name is not None:
        payload["name"] = name
    return client.post("/api/v1/accounts", json=payload, headers=auth_headers)


def test_create_and_list_account_contract(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
    fake_adapter: FakeAdapter,
    fake_clock: Any,
) -> None:
    response = _post_account(client, auth_headers, "sk-1234567890abcd", "工作账号")
    assert response.status_code == 201
    body = response.json()
    assert body["code"] == 0
    account = body["data"]
    assert account["name"] == "工作账号"
    assert account["platform"] == "deepseek"
    assert account["platform_name"] == "DeepSeek"
    assert account["api_key_masked"] == "sk-****abcd"
    assert account["enabled"] is True
    assert account["credential_status"] == "normal"
    assert account["status"] == "normal"
    assert account["status_label"] == "正常"
    assert account["latest_snapshot"] is None
    assert account["last_query_status"] == "UNKNOWN"
    assert fake_adapter.validate_calls == ["sk-1234567890abcd"]

    fake_clock.advance(1)
    second = _post_account(client, auth_headers, "sk-second-key-9999")
    assert second.status_code == 201
    assert second.json()["data"]["name"] == "DeepSeek 账号 2"

    listing = client.get("/api/v1/accounts", headers=auth_headers)
    assert listing.status_code == 200
    data = listing.json()["data"]
    assert data["total"] == 2
    assert [item["name"] for item in data["items"]] == ["DeepSeek 账号 2", "工作账号"]

    first_id = account["id"]
    detail = client.get(f"/api/v1/accounts/{first_id}", headers=auth_headers)
    assert detail.status_code == 200
    detail_data = detail.json()["data"]
    assert detail_data["currencies"] == []
    assert "last_started_at" in detail_data
    assert "last_trigger_source" in detail_data


def test_create_account_validation_and_credential_errors(
    client: TestClient,
    auth_headers: dict[str, str],
    fake_adapter: FakeAdapter,
) -> None:
    invalid = _post_account(client, auth_headers, "   ")
    assert invalid.status_code == 422
    assert invalid.json()["code"] == 10001
    assert invalid.json()["data"]["fields"][0]["field"] == "api_key"

    too_long_name = _post_account(client, auth_headers, "sk-valid-key", "x" * 31)
    assert too_long_name.status_code == 422
    assert too_long_name.json()["code"] == 10001

    fake_adapter.validate_handler = lambda _key: ValidateResult(
        False,
        ErrorInfo(ErrorType.AUTH_INVALID, "API Key 无效或已失效，请检查后重新填写", 401),
    )
    unauthorized = _post_account(client, auth_headers, "sk-invalid-key-1234")
    assert unauthorized.status_code == 422
    assert unauthorized.json()["code"] == 11001

    fake_adapter.validate_handler = lambda _key: ValidateResult(
        False,
        ErrorInfo(ErrorType.PERMISSION_OR_RATE_LIMITED, "无权限访问或请求过于频繁，请稍后重试", 403),
    )
    forbidden = _post_account(client, auth_headers, "sk-forbidden-key-1234")
    assert forbidden.status_code == 502
    assert forbidden.json()["code"] == 12002

    fake_adapter.validate_handler = lambda _key: ValidateResult(
        False,
        ErrorInfo(ErrorType.NETWORK_ERROR, "网络连接失败，请检查网络或代理设置"),
    )
    network = _post_account(client, auth_headers, "sk-network-key-1234")
    assert network.status_code == 502
    assert network.json()["code"] == 12001
    assert network.json()["data"]["error_type"] == "NETWORK_ERROR"

    listing = client.get("/api/v1/accounts", headers=auth_headers)
    assert listing.json()["data"]["total"] == 0


def test_create_account_402_passes_and_duplicate_is_rejected(
    client: TestClient,
    auth_headers: dict[str, str],
    fake_adapter: FakeAdapter,
) -> None:
    fake_adapter.validate_handler = lambda _key: ValidateResult(True, None)
    first = _post_account(client, auth_headers, "sk-duplicate-key-1234", "主账号")
    assert first.status_code == 201

    duplicate = _post_account(client, auth_headers, "  sk-duplicate-key-1234  ", "另一个")
    assert duplicate.status_code == 409
    assert duplicate.json()["code"] == 11002
    assert duplicate.json()["data"]["account_id"] == first.json()["data"]["id"]
    assert len(fake_adapter.validate_calls) == 1


def test_account_limit_20(
    client: TestClient,
    auth_headers: dict[str, str],
    fake_adapter: FakeAdapter,
) -> None:
    for index in range(20):
        response = _post_account(client, auth_headers, f"sk-limit-key-{index:04d}-1234")
        assert response.status_code == 201
    over = _post_account(client, auth_headers, "sk-limit-key-over-1234")
    assert over.status_code == 409
    assert over.json()["code"] == 11005
    assert len(fake_adapter.validate_calls) == 20


def test_patch_account_name_and_enabled(
    client: TestClient,
    auth_headers: dict[str, str],
) -> None:
    created = _post_account(client, auth_headers, "sk-patch-key-1234", "旧名字").json()["data"]
    account_id = created["id"]

    renamed = client.patch(
        f"/api/v1/accounts/{account_id}",
        json={"name": "新名字"},
        headers=auth_headers,
    )
    assert renamed.status_code == 200
    assert renamed.json()["data"]["name"] == "新名字"

    disabled = client.patch(
        f"/api/v1/accounts/{account_id}",
        json={"enabled": False},
        headers=auth_headers,
    )
    assert disabled.status_code == 200
    data = disabled.json()["data"]
    assert data["enabled"] is False
    assert data["status"] == "disabled"
    assert data["status_label"] == "已禁用"

    default_name = client.patch(
        f"/api/v1/accounts/{account_id}",
        json={"name": "   "},
        headers=auth_headers,
    )
    assert default_name.json()["data"]["name"] == "DeepSeek 账号 2"

    missing = client.patch(
        "/api/v1/accounts/acc_missing",
        json={"name": "x"},
        headers=auth_headers,
    )
    assert missing.status_code == 404
    assert missing.json()["code"] == 11003

    empty = client.patch(f"/api/v1/accounts/{account_id}", json={}, headers=auth_headers)
    assert empty.status_code == 422
    assert empty.json()["code"] == 10001


def test_update_key_failure_preserves_old_and_duplicate_check(
    client: TestClient,
    auth_headers: dict[str, str],
    fake_adapter: FakeAdapter,
    app: FastAPI,
) -> None:
    first = _post_account(client, auth_headers, "sk-first-key-1234").json()["data"]
    second = _post_account(client, auth_headers, "sk-second-key-5678").json()["data"]
    database = app.state.container.database
    with database.session() as session:
        from app.models.account import Account

        before = session.get(Account, first["id"])
        assert before is not None
        cipher_before = before.api_key_cipher
        hash_before = before.api_key_hash

    fake_adapter.validate_handler = lambda _key: ValidateResult(
        False,
        ErrorInfo(ErrorType.AUTH_INVALID, "API Key 无效或已失效，请检查后重新填写", 401),
    )
    failed = client.put(
        f"/api/v1/accounts/{first['id']}/key",
        json={"api_key": "sk-new-invalid-key-9999"},
        headers=auth_headers,
    )
    assert failed.status_code == 422
    assert failed.json()["code"] == 11001
    with database.session() as session:
        from app.models.account import Account

        after = session.get(Account, first["id"])
        assert after is not None
        assert after.api_key_cipher == cipher_before
        assert after.api_key_hash == hash_before

    fake_adapter.validate_handler = lambda _key: ValidateResult(True, None)
    duplicate = client.put(
        f"/api/v1/accounts/{first['id']}/key",
        json={"api_key": "sk-second-key-5678"},
        headers=auth_headers,
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["code"] == 11002

    updated = client.put(
        f"/api/v1/accounts/{first['id']}/key",
        json={"api_key": "sk-updated-key-4321"},
        headers=auth_headers,
    )
    assert updated.status_code == 200
    assert updated.json()["data"]["api_key_masked"] == "sk-****4321"
    assert second["id"] != first["id"]


def test_credential_error_detection_and_restore(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
    fake_adapter: FakeAdapter,
) -> None:
    created = _post_account(client, auth_headers, "sk-cred-key-1234").json()["data"]
    database = app.state.container.database
    with database.transaction() as session:
        from app.models.account import Account

        account = session.get(Account, created["id"])
        assert account is not None
        account.api_key_cipher = "invalid-cipher"

    listing = client.get("/api/v1/accounts", headers=auth_headers)
    assert listing.status_code == 200
    item = listing.json()["data"]["items"][0]
    assert item["credential_status"] == "decrypt_failed"
    assert item["status"] == "credential_error"

    restored = client.put(
        f"/api/v1/accounts/{created['id']}/key",
        json={"api_key": "sk-restored-key-9876"},
        headers=auth_headers,
    )
    assert restored.status_code == 200
    data = restored.json()["data"]
    assert data["credential_status"] == "normal"
    assert data["status"] == "normal"
    assert data["api_key_masked"] == "sk-****9876"


def test_delete_account_cascades_and_404(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    created = _post_account(client, auth_headers, "sk-delete-key-1234").json()["data"]
    account_id = created["id"]
    database = app.state.container.database
    from tests.helpers import seed_snapshot

    seed_snapshot(database, account_id, "2026-12-15T08:00:00Z", [("CNY", "10.00", "0", "10")])
    deleted = client.delete(f"/api/v1/accounts/{account_id}", headers=auth_headers)
    assert deleted.status_code == 200
    assert deleted.json()["data"] == {"deleted": True, "account_id": account_id}

    missing = client.delete(f"/api/v1/accounts/{account_id}", headers=auth_headers)
    assert missing.status_code == 404
    assert missing.json()["code"] == 11003

    from sqlalchemy import func, select

    from app.models.balance_snapshot import BalanceSnapshot

    with database.session() as session:
        assert session.scalar(select(func.count()).select_from(BalanceSnapshot)) == 0
