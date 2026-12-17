"""StepFun account balance adapter."""

from __future__ import annotations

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
from app.adapters.common import MSG_NETWORK, MSG_RESPONSE, HttpAdapterBase, decimal_text
from app.core.clock import format_utc

STEPFUN_PLATFORM_ID = "stepfun"
STEPFUN_ACCOUNT_URL = "https://api.stepfun.com/v1/accounts"


class StepFunAdapter(HttpAdapterBase):
    platform_id = STEPFUN_PLATFORM_ID
    data_mode: DataMode = "balance"
    info = AdapterInfo(
        platform_id=STEPFUN_PLATFORM_ID,
        display_name="阶跃星辰",
        data_mode="balance",
        mode_label="钱包余额",
        credential_label="API Key",
        credential_hint="仅保存在本机，使用 Windows DPAPI 加密；保存前会先验证有效性。",
    )

    async def fetch_balance(self, account_id: str, api_key: str) -> BalanceResult:
        fetched_at = format_utc(self._clock.now())
        try:
            status_code, payload = await self._get_json(STEPFUN_ACCOUNT_URL, api_key)
        except (httpx.TimeoutException, httpx.TransportError):
            return self._failure(
                account_id,
                fetched_at,
                ErrorInfo(ErrorType.NETWORK_ERROR, MSG_NETWORK),
            )
        if status_code != 200:
            return self._failure(account_id, fetched_at, self._status_error(status_code))
        entry = self._parse_account(payload)
        if entry is None:
            return self._failure(
                account_id,
                fetched_at,
                ErrorInfo(ErrorType.RESPONSE_ERROR, MSG_RESPONSE, http_status=200),
            )
        return BalanceResult(
            platform=STEPFUN_PLATFORM_ID,
            account_id=account_id,
            query_status="SUCCESS",
            fetched_at=fetched_at,
            is_available=True,
            balances=[entry],
            error=None,
        )

    async def fetch_quota(self, account_id: str, api_key: str) -> QuotaResult:
        raise NotImplementedError("阶跃星辰暂不支持套餐配额查询")

    async def validate_credentials(self, api_key: str) -> ValidateResult:
        try:
            status_code, payload = await self._get_json(STEPFUN_ACCOUNT_URL, api_key)
        except (httpx.TimeoutException, httpx.TransportError):
            return ValidateResult(False, ErrorInfo(ErrorType.NETWORK_ERROR, MSG_NETWORK))
        if status_code == 200:
            if self._parse_account(payload) is None:
                return ValidateResult(
                    False,
                    ErrorInfo(ErrorType.RESPONSE_ERROR, MSG_RESPONSE, http_status=200),
                )
            return ValidateResult(True, None)
        return ValidateResult(False, self._status_error(status_code))

    @staticmethod
    def _parse_account(payload: Any) -> BalanceEntry | None:
        if not isinstance(payload, dict):
            return None
        data = payload.get("data")
        if not isinstance(data, dict):
            data = payload
        raw_balance = data.get("balance")
        if raw_balance is None:
            return None
        try:
            total = decimal_text(raw_balance)
            granted = decimal_text(data.get("total_voucher_balance", "0.00"))
            topped_up = decimal_text(data.get("total_cash_balance", "0.00"))
        except ValueError:
            return None
        return BalanceEntry(
            currency="CNY",
            total_balance=total,
            granted_balance=granted,
            topped_up_balance=topped_up,
        )

    @staticmethod
    def _failure(account_id: str, fetched_at: str, error: ErrorInfo) -> BalanceResult:
        return BalanceResult(
            platform=STEPFUN_PLATFORM_ID,
            account_id=account_id,
            query_status="FAILED",
            fetched_at=fetched_at,
            is_available=None,
            balances=[],
            error=error,
        )
