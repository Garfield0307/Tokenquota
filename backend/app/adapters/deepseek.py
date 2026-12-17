"""DeepSeek balance adapter (V1 platform)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import httpx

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
from app.core.clock import Clock, SystemClock, format_utc
from app.core.money import is_valid_decimal
from app.core.proxy import proxy_for_url, system_proxies

DEEPSEEK_PLATFORM_ID = "deepseek"
DEEPSEEK_BALANCE_URL = "https://api.deepseek.com/user/balance"
DEFAULT_TIMEOUT_SECONDS = 10.0

MSG_AUTH_INVALID = "API Key 无效或已失效，请检查后重新填写"
MSG_PERMISSION = "无权限访问或请求过于频繁，请稍后重试"
MSG_NETWORK = "网络连接失败，请检查网络或代理设置"
MSG_RESPONSE = "平台接口返回异常"
MSG_BAD_REQUEST = "请求无效或参数错误"
MSG_BALANCE_INSUFFICIENT_402 = "账户余额不足或请求被拒绝"


class DeepSeekAdapter:
    platform_id = DEEPSEEK_PLATFORM_ID
    data_mode: DataMode = "balance"
    info = AdapterInfo(
        platform_id=DEEPSEEK_PLATFORM_ID,
        display_name="DeepSeek",
        data_mode="balance",
        mode_label="钱包余额",
        credential_label="API Key",
        credential_hint="仅保存在本机，使用 Windows DPAPI 加密；保存前会先验证有效性。",
    )

    def __init__(
        self,
        clock: Clock | None = None,
        *,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        proxy_provider: Callable[[], dict[str, str]] = system_proxies,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._clock = clock or SystemClock()
        self._timeout = timeout
        self._proxy_provider = proxy_provider
        self._transport = transport

    async def fetch_balance(self, account_id: str, api_key: str) -> BalanceResult:
        fetched_at = format_utc(self._clock.now())
        try:
            response = await self._request(api_key)
        except httpx.TimeoutException:
            return self._failure(
                account_id,
                fetched_at,
                ErrorInfo(ErrorType.NETWORK_ERROR, MSG_NETWORK),
            )
        except httpx.TransportError:
            return self._failure(
                account_id,
                fetched_at,
                ErrorInfo(ErrorType.NETWORK_ERROR, MSG_NETWORK),
            )

        if response.status_code != 200:
            return self._failure(
                account_id,
                fetched_at,
                self._status_error(response.status_code),
            )

        parsed = self._parse_response(response)
        if parsed is None:
            return self._failure(
                account_id,
                fetched_at,
                ErrorInfo(ErrorType.RESPONSE_ERROR, MSG_RESPONSE, http_status=200),
            )
        is_available, balances = parsed
        return BalanceResult(
            platform=DEEPSEEK_PLATFORM_ID,
            account_id=account_id,
            query_status="SUCCESS",
            fetched_at=fetched_at,
            is_available=is_available,
            balances=balances,
            error=None,
        )

    async def fetch_quota(self, account_id: str, api_key: str) -> QuotaResult:
        raise NotImplementedError("DeepSeek 暂不支持套餐配额查询")

    async def validate_credentials(self, api_key: str) -> ValidateResult:
        try:
            response = await self._request(api_key)
        except httpx.TimeoutException:
            return ValidateResult(
                False,
                ErrorInfo(ErrorType.NETWORK_ERROR, MSG_NETWORK),
            )
        except httpx.TransportError:
            return ValidateResult(
                False,
                ErrorInfo(ErrorType.NETWORK_ERROR, MSG_NETWORK),
            )

        if response.status_code == 200:
            if self._parse_response(response) is None:
                return ValidateResult(
                    False,
                    ErrorInfo(ErrorType.RESPONSE_ERROR, MSG_RESPONSE, http_status=200),
                )
            return ValidateResult(True, None)
        if response.status_code == 402:
            # Key is valid but the account has insufficient balance.
            return ValidateResult(True, None)
        return ValidateResult(False, self._status_error(response.status_code))

    async def _request(self, api_key: str) -> httpx.Response:
        proxy = proxy_for_url(DEEPSEEK_BALANCE_URL, self._proxy_provider)
        client_kwargs: dict[str, Any] = {
            "timeout": self._timeout,
            "follow_redirects": False,
        }
        if proxy:
            client_kwargs["proxy"] = proxy
        if self._transport is not None:
            client_kwargs["transport"] = self._transport
        async with httpx.AsyncClient(**client_kwargs) as client:
            return await client.get(
                DEEPSEEK_BALANCE_URL,
                headers={"Authorization": f"Bearer {api_key}"},
            )

    def _status_error(self, status_code: int) -> ErrorInfo:
        if status_code == 401:
            return ErrorInfo(ErrorType.AUTH_INVALID, MSG_AUTH_INVALID, http_status=401)
        if status_code in (403, 429):
            return ErrorInfo(
                ErrorType.PERMISSION_OR_RATE_LIMITED,
                MSG_PERMISSION,
                http_status=status_code,
            )
        if status_code == 402:
            return ErrorInfo(
                ErrorType.RESPONSE_ERROR,
                MSG_BALANCE_INSUFFICIENT_402,
                http_status=402,
            )
        if 400 <= status_code < 500:
            return ErrorInfo(
                ErrorType.RESPONSE_ERROR,
                MSG_BAD_REQUEST,
                http_status=status_code,
            )
        return ErrorInfo(
            ErrorType.RESPONSE_ERROR,
            MSG_RESPONSE,
            http_status=status_code,
        )

    def _parse_response(self, response: httpx.Response) -> tuple[bool, list[BalanceEntry]] | None:
        try:
            data = response.json()
        except Exception:  # noqa: BLE001 - malformed JSON is a response error
            return None
        if not isinstance(data, dict):
            return None
        raw_available = data.get("is_available")
        if not isinstance(raw_available, bool):
            return None
        raw_infos = data.get("balance_infos")
        if not isinstance(raw_infos, list) or not raw_infos:
            return None
        balances: list[BalanceEntry] = []
        for item in raw_infos:
            if not isinstance(item, dict):
                return None
            currency = item.get("currency")
            total = item.get("total_balance")
            granted = item.get("granted_balance")
            topped_up = item.get("topped_up_balance")
            if not isinstance(currency, str) or not currency.strip():
                return None
            if not all(isinstance(value, str) and is_valid_decimal(value) for value in (total, granted, topped_up)):
                return None
            if not isinstance(total, str) or not isinstance(granted, str) or not isinstance(topped_up, str):
                return None
            balances.append(
                BalanceEntry(
                    currency=currency,
                    total_balance=total,
                    granted_balance=granted,
                    topped_up_balance=topped_up,
                )
            )
        return raw_available, balances

    def _failure(self, account_id: str, fetched_at: str, error: ErrorInfo) -> BalanceResult:
        return BalanceResult(
            platform=DEEPSEEK_PLATFORM_ID,
            account_id=account_id,
            query_status="FAILED",
            fetched_at=fetched_at,
            is_available=None,
            balances=[],
            error=error,
        )
