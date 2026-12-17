"""Test-only programmable DeepSeek adapter used by integration smoke runs."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
from typing import Any

from app.adapters.base import (
    AdapterInfo,
    BalanceEntry,
    BalanceResult,
    DataMode,
    ErrorInfo,
    ErrorType,
    QuotaResult,
    QuotaWindowEntry,
    ValidateResult,
)
from app.adapters.deepseek import (
    DEEPSEEK_PLATFORM_ID,
    MSG_AUTH_INVALID,
    MSG_BAD_REQUEST,
    MSG_BALANCE_INSUFFICIENT_402,
    MSG_NETWORK,
    MSG_PERMISSION,
    MSG_RESPONSE,
)
from app.core.clock import Clock, SystemClock, format_utc

DEFAULT_BALANCES = [
    {
        "currency": "CNY",
        "total_balance": "100.00",
        "granted_balance": "10.00",
        "topped_up_balance": "90.00",
    },
    {
        "currency": "USD",
        "total_balance": "5.00",
        "granted_balance": "1.00",
        "topped_up_balance": "4.00",
    },
]
LOW_BALANCES = [
    {
        "currency": "CNY",
        "total_balance": "5.00",
        "granted_balance": "0.00",
        "topped_up_balance": "5.00",
    }
]


def _load_state() -> dict[str, Any]:
    path = os.environ.get("TQ_MOCK_STATE")
    if not path:
        return {}
    try:
        raw = Path(path).read_text(encoding="utf-8")
        parsed = json.loads(raw)
    except (OSError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _marker_outcome(api_key: str) -> dict[str, Any]:
    markers: tuple[tuple[str, str], ...] = (
        ("mock-unauth", "http_401"),
        ("mock-forbid", "http_403"),
        ("mock-limit", "http_429"),
        ("mock-402", "http_402"),
        ("mock-400", "http_400"),
        ("mock-500", "http_500"),
        ("mock-net", "network"),
        ("mock-bad", "bad_response"),
        ("mock-unavail", "unavailable"),
        ("mock-low", "low"),
        ("mock-nosub", "no_subscription"),
        ("mock-quota-low", "quota_low"),
    )
    for marker, kind in markers:
        if marker in api_key:
            return {"kind": kind}
    return {"kind": "ok"}


def _balances_from(outcome: dict[str, Any], kind: str) -> list[BalanceEntry]:
    if isinstance(outcome.get("balances"), list):
        raw_balances = outcome["balances"]
    elif kind == "low":
        raw_balances = LOW_BALANCES
    elif kind == "unavailable":
        raw_balances = [
            {
                "currency": "CNY",
                "total_balance": "3.20",
                "granted_balance": "0.00",
                "topped_up_balance": "3.20",
            }
        ]
    else:
        raw_balances = DEFAULT_BALANCES
    entries: list[BalanceEntry] = []
    for item in raw_balances:
        if not isinstance(item, dict):
            continue
        entries.append(
            BalanceEntry(
                currency=str(item.get("currency", "CNY")),
                total_balance=str(item.get("total_balance", "0.00")),
                granted_balance=str(item.get("granted_balance", "0.00")),
                topped_up_balance=str(item.get("topped_up_balance", "0.00")),
            )
        )
    return entries


class MockDeepSeekAdapter:
    """Deterministic adapter driven by API key markers or TQ_MOCK_STATE JSON."""

    platform_id = DEEPSEEK_PLATFORM_ID
    data_mode: DataMode = "balance"
    info = AdapterInfo(
        platform_id=DEEPSEEK_PLATFORM_ID,
        display_name="DeepSeek",
        data_mode="balance",
        mode_label="钱包余额",
        credential_label="API Key",
        credential_hint="测试用 DeepSeek 适配器",
    )

    def __init__(self, clock: Clock | None = None) -> None:
        self._clock = clock or SystemClock()
        self._scenario_id: str | None = None
        self._counters: dict[str, int] = {}

    def _ensure_scenario(self, state: dict[str, Any]) -> None:
        scenario_id = str(state.get("scenario_id", "default"))
        if scenario_id != self._scenario_id:
            self._scenario_id = scenario_id
            self._counters.clear()

    def _next_outcome(self, api_key: str) -> dict[str, Any]:
        state = _load_state()
        self._ensure_scenario(state)
        keys = state.get("keys")
        entry = keys.get(api_key) if isinstance(keys, dict) else None
        if not isinstance(entry, dict):
            return _marker_outcome(api_key)
        responses = entry.get("responses")
        if isinstance(responses, list) and responses:
            index = self._counters.get(api_key, 0)
            self._counters[api_key] = index + 1
            outcome = responses[min(index, len(responses) - 1)]
            return outcome if isinstance(outcome, dict) else {"kind": "ok"}
        response = entry.get("response")
        return response if isinstance(response, dict) else {"kind": "ok"}

    async def validate_credentials(self, api_key: str) -> ValidateResult:
        state = _load_state()
        self._ensure_scenario(state)
        keys = state.get("keys")
        entry = keys.get(api_key) if isinstance(keys, dict) else None
        if isinstance(entry, dict):
            validate_outcome = entry.get("validate")
            outcome = validate_outcome if isinstance(validate_outcome, dict) else {"kind": "ok"}
        else:
            outcome = _marker_outcome(api_key)
        kind = str(outcome.get("kind", "ok"))
        if kind in {"ok", "low", "unavailable", "http_402", "quota_low"}:
            return ValidateResult(True, None)
        error = self._error_info(kind, outcome)
        return ValidateResult(False, error)

    async def fetch_balance(self, account_id: str, api_key: str) -> BalanceResult:
        outcome = self._next_outcome(api_key)
        kind = str(outcome.get("kind", "ok"))
        delay_ms = outcome.get("delay_ms")
        if isinstance(delay_ms, (int, float)) and delay_ms > 0:
            await asyncio.sleep(min(float(delay_ms), 5000) / 1000)
        fetched_at = format_utc(self._clock.now())
        if kind in {"ok", "low", "unavailable"}:
            balances = _balances_from(outcome, kind)
            is_available = bool(outcome.get("is_available", kind != "unavailable"))
            if kind == "unavailable":
                is_available = False
            if not balances:
                balances = _balances_from({}, "ok")
            return BalanceResult(
                platform=self.platform_id,
                account_id=account_id,
                query_status="SUCCESS",
                fetched_at=fetched_at,
                is_available=is_available,
                balances=balances,
                error=None,
            )
        return BalanceResult(
            platform=self.platform_id,
            account_id=account_id,
            query_status="FAILED",
            fetched_at=fetched_at,
            is_available=None,
            balances=[],
            error=self._error_info(kind, outcome),
        )

    async def fetch_quota(self, account_id: str, api_key: str) -> QuotaResult:
        raise NotImplementedError("该 Mock 适配器不支持配额")

    @staticmethod
    def _error_info(kind: str, outcome: dict[str, Any]) -> ErrorInfo:
        custom_message = outcome.get("message") if isinstance(outcome, dict) else None
        message = str(custom_message) if isinstance(custom_message, str) and custom_message else None
        if kind == "http_401":
            return ErrorInfo(ErrorType.AUTH_INVALID, message or MSG_AUTH_INVALID, http_status=401)
        if kind in {"http_403", "http_429"}:
            status = 403 if kind == "http_403" else 429
            return ErrorInfo(
                ErrorType.PERMISSION_OR_RATE_LIMITED,
                message or MSG_PERMISSION,
                http_status=status,
            )
        if kind == "no_subscription":
            return ErrorInfo(
                ErrorType.RESPONSE_ERROR,
                message or "该 Key 未开通 M Plan 套餐",
                http_status=200,
            )
        if kind == "http_402":
            return ErrorInfo(
                ErrorType.RESPONSE_ERROR,
                message or MSG_BALANCE_INSUFFICIENT_402,
                http_status=402,
            )
        if kind == "http_400":
            return ErrorInfo(ErrorType.RESPONSE_ERROR, message or MSG_BAD_REQUEST, http_status=400)
        if kind == "http_500":
            return ErrorInfo(ErrorType.RESPONSE_ERROR, message or MSG_RESPONSE, http_status=500)
        if kind == "network":
            return ErrorInfo(ErrorType.NETWORK_ERROR, message or MSG_NETWORK)
        return ErrorInfo(ErrorType.RESPONSE_ERROR, message or MSG_RESPONSE, http_status=200)


def _balance_info(platform_id: str, display_name: str, mode_label: str) -> AdapterInfo:
    return AdapterInfo(
        platform_id=platform_id,
        display_name=display_name,
        data_mode="balance",
        mode_label=mode_label,
        credential_label="API Key",
        credential_hint="测试用 Mock 适配器",
    )


class MockMoonshotAdapter(MockDeepSeekAdapter):
    platform_id = "moonshot"
    info = _balance_info("moonshot", "月之暗面 Kimi", "钱包余额")


class MockStepFunAdapter(MockDeepSeekAdapter):
    platform_id = "stepfun"
    info = _balance_info("stepfun", "阶跃星辰", "钱包余额")


class MockMiniMaxBalanceAdapter(MockDeepSeekAdapter):
    platform_id = "minimax"
    info = _balance_info("minimax", "MiniMax", "按量钱包余额")


class MockMiniMaxPlanAdapter(MockDeepSeekAdapter):
    platform_id = "minimax"
    data_mode: DataMode = "quota"
    info = AdapterInfo(
        platform_id="minimax",
        display_name="MiniMax",
        data_mode="quota",
        mode_label="M Plan 套餐",
        credential_label="M Plan 订阅 Key",
        credential_hint="测试用 Mock 适配器",
    )

    async def fetch_balance(self, account_id: str, api_key: str) -> BalanceResult:
        raise NotImplementedError("Mock M Plan 适配器不支持余额查询")

    async def fetch_quota(self, account_id: str, api_key: str) -> QuotaResult:
        outcome = self._next_outcome(api_key)
        kind = str(outcome.get("kind", "ok"))
        delay_ms = outcome.get("delay_ms")
        if isinstance(delay_ms, (int, float)) and delay_ms > 0:
            await asyncio.sleep(min(float(delay_ms), 5000) / 1000)
        fetched_at = format_utc(self._clock.now())
        if kind in {"ok", "quota_low"}:
            low = kind == "quota_low" or "mock-quota-low" in api_key
            raw_windows = outcome.get("windows")
            windows: list[QuotaWindowEntry] = []
            if isinstance(raw_windows, list):
                for index, item in enumerate(raw_windows):
                    if not isinstance(item, dict):
                        continue
                    windows.append(
                        QuotaWindowEntry(
                            window_key=str(item.get("window_key", f"window_{index}")),
                            window_label=str(item.get("window_label", f"窗口 {index + 1}")),
                            unit=str(item.get("unit", "percent")),
                            limit_value=_optional_text(item.get("limit_value")),
                            used_value=_optional_text(item.get("used_value")),
                            remaining_value=_optional_text(item.get("remaining_value")),
                            used_percent=_optional_text(item.get("used_percent")),
                            status=str(item.get("status", "normal")),
                            reset_at=_optional_text(item.get("reset_at")),
                        )
                    )
            if not windows:
                windows = [
                    QuotaWindowEntry(
                        window_key="5h",
                        window_label="5 小时",
                        unit="percent",
                        used_percent="88.00" if low else "8.00",
                        status="normal",
                        reset_at="2026-12-15T13:00:00Z",
                    ),
                    QuotaWindowEntry(
                        window_key="weekly",
                        window_label="每周",
                        unit="percent",
                        used_percent="85.00" if low else "19.00",
                        status="normal",
                        reset_at="2026-12-22T08:00:00Z",
                    ),
                ]
            status = str(
                outcome.get(
                    "status",
                    "exhausted"
                    if any(window.status == "exhausted" for window in windows)
                    else "active",
                )
            )
            return QuotaResult(
                platform="minimax",
                account_id=account_id,
                query_status="SUCCESS",
                fetched_at=fetched_at,
                plan_name=str(outcome.get("plan_name", "MiniMax M Plan")),
                plan_level=_optional_text(outcome.get("plan_level", "pro")),
                status=status,
                windows=windows,
                error=None,
            )
        return QuotaResult(
            platform="minimax",
            account_id=account_id,
            query_status="FAILED",
            fetched_at=fetched_at,
            error=self._error_info(kind, outcome),
        )


def _optional_text(value: Any) -> str | None:
    if value is None or isinstance(value, bool):
        return None
    text = str(value).strip()
    return text or None


def register_mock_adapters(registry: Any) -> None:
    registry.register(MockDeepSeekAdapter())
    registry.register(MockMoonshotAdapter())
    registry.register(MockStepFunAdapter())
    registry.register(MockMiniMaxBalanceAdapter())
    registry.register(MockMiniMaxPlanAdapter())
