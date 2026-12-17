"""Test doubles for backend tests."""

from __future__ import annotations

import base64
import inspect
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta

from app.adapters.base import (
    AdapterInfo,
    BalanceEntry,
    BalanceResult,
    DataMode,
    ErrorInfo,
    ErrorType,
    QuotaResult,
    ValidateResult,
)
from app.adapters.registry import PlatformRegistry
from app.core.clock import Clock, SystemClock, format_utc
from app.core.dpapi import CryptoError


class FakeClock:
    def __init__(self, now: datetime | None = None) -> None:
        self._now = now or datetime(2026, 12, 15, 8, 0, 0, tzinfo=UTC)
        self._monotonic = 1000.0

    def now(self) -> datetime:
        return self._now

    def monotonic(self) -> float:
        return self._monotonic

    def advance(self, seconds: float) -> None:
        self._now = self._now + timedelta(seconds=seconds)
        self._monotonic += seconds

    def set(self, value: datetime) -> None:
        self._now = value


class FakeCryptoProvider:
    PREFIX = "fake:"

    def encrypt(self, plaintext: str) -> str:
        return base64.b64encode((self.PREFIX + plaintext).encode("utf-8")).decode("ascii")

    def decrypt(self, ciphertext: str) -> str:
        try:
            raw = base64.b64decode(ciphertext, validate=True).decode("utf-8")
        except Exception as exc:  # noqa: BLE001
            raise CryptoError("fake ciphertext invalid") from exc
        if not raw.startswith(self.PREFIX):
            raise CryptoError("fake ciphertext prefix missing")
        return raw[len(self.PREFIX) :]


ValidateHandler = Callable[[str], ValidateResult | Awaitable[ValidateResult]]
FetchHandler = Callable[[str, str], BalanceResult | Awaitable[BalanceResult]]


class FakeAdapter:
    """Programmable platform adapter used in API and scheduler tests."""

    platform_id = "deepseek"
    data_mode: DataMode = "balance"
    info = AdapterInfo(
        platform_id="deepseek",
        display_name="DeepSeek",
        data_mode="balance",
        mode_label="钱包余额",
        credential_label="API Key",
        credential_hint="测试用 DeepSeek 适配器",
    )

    def __init__(
        self,
        clock: Clock | None = None,
        *,
        validate_handler: ValidateHandler | None = None,
        fetch_handler: FetchHandler | None = None,
    ) -> None:
        self.clock: Clock = clock or SystemClock()
        self.validate_handler = validate_handler
        self.fetch_handler = fetch_handler
        self.validate_calls: list[str] = []
        self.fetch_calls: list[tuple[str, str]] = []

    async def validate_credentials(self, api_key: str) -> ValidateResult:
        self.validate_calls.append(api_key)
        if self.validate_handler is None:
            return ValidateResult(True, None)
        result = self.validate_handler(api_key)
        if inspect.isawaitable(result):
            return await result
        return result

    async def fetch_balance(self, account_id: str, api_key: str) -> BalanceResult:
        self.fetch_calls.append((account_id, api_key))
        if self.fetch_handler is None:
            return BalanceResult(
                platform="deepseek",
                account_id=account_id,
                query_status="SUCCESS",
                fetched_at=format_utc(self.clock.now()),
                is_available=True,
                balances=[
                    BalanceEntry(
                        currency="CNY",
                        total_balance="100.00",
                        granted_balance="0.00",
                        topped_up_balance="100.00",
                    )
                ],
                error=None,
            )
        result = self.fetch_handler(account_id, api_key)
        if inspect.isawaitable(result):
            return await result
        return result

    async def fetch_quota(self, account_id: str, api_key: str) -> QuotaResult:
        raise NotImplementedError("FakeAdapter 不支持配额")


def make_registry(adapter: FakeAdapter) -> PlatformRegistry:
    registry = PlatformRegistry()
    registry.register(adapter)
    registry.register(FakeQuotaAdapter(clock=adapter.clock))
    return registry


def failure_result(
    account_id: str,
    fetched_at: str,
    error_type: ErrorType = ErrorType.NETWORK_ERROR,
    message: str = "网络连接失败，请检查网络或代理设置",
    http_status: int | None = None,
) -> BalanceResult:
    return BalanceResult(
        platform="deepseek",
        account_id=account_id,
        query_status="FAILED",
        fetched_at=fetched_at,
        is_available=None,
        balances=[],
        error=ErrorInfo(
            type=error_type,
            message=message,
            http_status=http_status,
        ),
    )


class FakeQuotaAdapter:
    platform_id = "minimax"
    data_mode: DataMode = "quota"
    info = AdapterInfo(
        platform_id="minimax",
        display_name="MiniMax",
        data_mode="quota",
        mode_label="M Plan 套餐",
        credential_label="M Plan 订阅 Key",
        credential_hint="测试用配额适配器",
    )

    def __init__(self, clock: Clock | None = None) -> None:
        self.clock: Clock = clock or SystemClock()
        self.validate_calls: list[str] = []
        self.quota_calls: list[tuple[str, str]] = []
        self.used_percent = ("88.00", "19.00")

    async def validate_credentials(self, api_key: str) -> ValidateResult:
        self.validate_calls.append(api_key)
        if "invalid" in api_key:
            return ValidateResult(
                False,
                ErrorInfo(ErrorType.AUTH_INVALID, "订阅 Key 无效或已失效", 401),
            )
        return ValidateResult(True, None)

    async def fetch_balance(self, account_id: str, api_key: str) -> BalanceResult:
        raise NotImplementedError("FakeQuotaAdapter 不支持余额")

    async def fetch_quota(self, account_id: str, api_key: str) -> QuotaResult:
        from app.adapters.base import QuotaWindowEntry

        self.quota_calls.append((account_id, api_key))
        return QuotaResult(
            platform="minimax",
            account_id=account_id,
            query_status="SUCCESS",
            fetched_at=format_utc(self.clock.now()),
            plan_name="MiniMax M Plan",
            plan_level="pro",
            status="active",
            windows=[
                QuotaWindowEntry(
                    window_key="5h",
                    window_label="5 小时",
                    unit="percent",
                    used_percent=self.used_percent[0],
                    status="normal",
                    reset_at="2026-12-15T13:00:00Z",
                ),
                QuotaWindowEntry(
                    window_key="weekly",
                    window_label="每周",
                    unit="percent",
                    used_percent=self.used_percent[1],
                    status="normal",
                    reset_at="2026-12-22T08:00:00Z",
                ),
            ],
            error=None,
        )
