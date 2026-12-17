"""DeepSeek adapter tests using httpx MockTransport."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from app.adapters.base import ErrorType
from app.adapters.deepseek import (
    DEEPSEEK_BALANCE_URL,
    MSG_AUTH_INVALID,
    MSG_BALANCE_INSUFFICIENT_402,
    MSG_NETWORK,
    DeepSeekAdapter,
)
from app.core.proxy import proxy_for_url
from tests.fakes import FakeClock

BALANCE_BODY = {
    "is_available": True,
    "balance_infos": [
        {
            "currency": "CNY",
            "total_balance": "110.00",
            "granted_balance": "10.00",
            "topped_up_balance": "100.00",
        },
        {
            "currency": "EUR",
            "total_balance": "5.50",
            "granted_balance": "0.00",
            "topped_up_balance": "5.50",
        },
    ],
}


def _adapter(
    handler: Any,
    *,
    clock: FakeClock | None = None,
) -> tuple[DeepSeekAdapter, FakeClock]:
    fake_clock = clock or FakeClock()
    return (
        DeepSeekAdapter(
            clock=fake_clock,
            proxy_provider=lambda: {},
            transport=httpx.MockTransport(handler),
        ),
        fake_clock,
    )


async def test_fetch_balance_success_maps_fields_and_unknown_currency() -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json=BALANCE_BODY)

    adapter, _clock = _adapter(handler)
    result = await adapter.fetch_balance("acc_1", "sk-test-secret-key")

    assert result.success is True
    assert result.platform == "deepseek"
    assert result.account_id == "acc_1"
    assert result.is_available is True
    assert result.fetched_at == "2026-12-15T08:00:00Z"
    assert [b.currency for b in result.balances] == ["CNY", "EUR"]
    assert result.balances[0].total_balance == "110.00"
    assert len(requests) == 1
    assert requests[0].method == "GET"
    assert str(requests[0].url) == DEEPSEEK_BALANCE_URL
    assert requests[0].headers["authorization"] == "Bearer sk-test-secret-key"


async def test_fetch_balance_402_is_response_error_and_not_retried() -> None:
    calls = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(402, json={"error": "insufficient"})

    adapter, _clock = _adapter(handler)
    result = await adapter.fetch_balance("acc_1", "sk-test")

    assert result.success is False
    assert result.error is not None
    assert result.error.type == ErrorType.RESPONSE_ERROR
    assert result.error.http_status == 402
    assert result.error.message == MSG_BALANCE_INSUFFICIENT_402
    assert calls == 1


async def test_validate_credentials_402_passes_and_401_fails() -> None:
    statuses = iter([402, 401, 200])

    def handler(_request: httpx.Request) -> httpx.Response:
        status = next(statuses)
        if status == 402:
            return httpx.Response(402, json={})
        if status == 401:
            return httpx.Response(401, json={})
        return httpx.Response(200, json=BALANCE_BODY)

    adapter, _clock = _adapter(handler)
    assert (await adapter.validate_credentials("sk-1")).valid is True
    invalid = await adapter.validate_credentials("sk-2")
    assert invalid.valid is False and invalid.error is not None
    assert invalid.error.type == ErrorType.AUTH_INVALID
    assert invalid.error.message == MSG_AUTH_INVALID
    assert (await adapter.validate_credentials("sk-3")).valid is True


@pytest.mark.parametrize(
    ("status", "expected"),
    [
        (403, ErrorType.PERMISSION_OR_RATE_LIMITED),
        (429, ErrorType.PERMISSION_OR_RATE_LIMITED),
        (500, ErrorType.RESPONSE_ERROR),
        (503, ErrorType.RESPONSE_ERROR),
        (400, ErrorType.RESPONSE_ERROR),
        (404, ErrorType.RESPONSE_ERROR),
        (422, ErrorType.RESPONSE_ERROR),
        (302, ErrorType.RESPONSE_ERROR),
    ],
)
async def test_status_error_normalization(status: int, expected: ErrorType) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        if status == 302:
            return httpx.Response(302, headers={"Location": "https://evil.example/"})
        return httpx.Response(status, json={})

    adapter, _clock = _adapter(handler)
    result = await adapter.fetch_balance("acc_1", "sk-test")
    assert result.success is False
    assert result.error is not None
    assert result.error.type == expected
    assert result.error.http_status == status


@pytest.mark.parametrize(
    "payload",
    [
        {"is_available": True, "balance_infos": []},
        {"is_available": "yes", "balance_infos": BALANCE_BODY["balance_infos"]},
        {"is_available": True, "balance_infos": [{"currency": "CNY", "total_balance": "1.00"}]},
        {
            "is_available": True,
            "balance_infos": [
                {
                    "currency": "CNY",
                    "total_balance": "1e3",
                    "granted_balance": "0",
                    "topped_up_balance": "1",
                }
            ],
        },
        {"is_available": True, "balance_infos": [{"currency": "", "total_balance": "1"}]},
    ],
)
async def test_invalid_response_payload_is_response_error(payload: dict[str, Any]) -> None:
    adapter, _clock = _adapter(lambda _r: httpx.Response(200, json=payload))
    result = await adapter.fetch_balance("acc_1", "sk-test")
    assert result.success is False
    assert result.error is not None
    assert result.error.type == ErrorType.RESPONSE_ERROR


async def test_non_json_response_is_response_error() -> None:
    adapter, _clock = _adapter(lambda _r: httpx.Response(200, content=b"not-json"))
    result = await adapter.fetch_balance("acc_1", "sk-test")
    assert result.success is False
    assert result.error is not None
    assert result.error.type == ErrorType.RESPONSE_ERROR


async def test_network_timeout_and_connection_error_are_network_error() -> None:
    def timeout(_request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timeout")

    def connect_error(_request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused")

    adapter, _clock = _adapter(timeout)
    result = await adapter.fetch_balance("acc_1", "sk-test")
    assert result.success is False
    assert result.error is not None
    assert result.error.type == ErrorType.NETWORK_ERROR
    assert result.error.message == MSG_NETWORK

    adapter2, _clock2 = _adapter(connect_error)
    result2 = await adapter2.fetch_balance("acc_1", "sk-test")
    assert result2.error is not None
    assert result2.error.type == ErrorType.NETWORK_ERROR
    assert (await adapter2.validate_credentials("sk-test")).error is not None


async def test_adapter_does_not_log_key_or_body(
    caplog: pytest.LogCaptureFixture,
) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            500,
            content=json.dumps({"secret": "sk-response-secret"}).encode(),
        )

    adapter, _clock = _adapter(handler)
    with caplog.at_level("DEBUG"):
        result = await adapter.fetch_balance("acc_1", "sk-log-secret-1234")
    assert result.error is not None
    assert "sk-log-secret-1234" not in caplog.text
    assert "sk-response-secret" not in caplog.text
    assert "sk-log-secret-1234" not in result.error.message


def test_proxy_for_url_selection() -> None:
    def providers() -> dict[str, str]:
        return {"http": "http://proxy-http:8080", "https": "https://proxy-https:8443"}

    assert proxy_for_url("https://api.deepseek.com/user/balance", providers) == "https://proxy-https:8443"
    assert proxy_for_url("http://example.com", providers) == "http://proxy-http:8080"
    assert proxy_for_url("https://api.deepseek.com", lambda: {}) is None
