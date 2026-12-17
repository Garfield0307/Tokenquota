"""MiniMax adapters: pay-as-you-go wallet and M Plan quota."""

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
    QuotaWindowEntry,
    ValidateResult,
)
from app.adapters.common import (
    MSG_NETWORK,
    MSG_RESPONSE,
    HttpAdapterBase,
    decimal_text,
    percent_text,
    timestamp_ms_to_iso,
)
from app.core.clock import format_utc

MINIMAX_PLATFORM_ID = "minimax"
MINIMAX_BALANCE_URL = "https://api.minimax.cn/v1/admin/balance"
MINIMAX_PLAN_URL = "https://api.minimax.cn/backend/account/token_plan/remains_percent"

MINIMAX_PLAN_NAME = "MiniMax M Plan"
MSG_PLAN_NOT_SUBSCRIBED = "该 Key 未开通 M Plan 套餐"
MSG_PLAN_NO_PERMISSION = "该 Key 无权限或空间不匹配，请检查 M Plan 订阅 Key"


class MiniMaxBalanceAdapter(HttpAdapterBase):
    platform_id = MINIMAX_PLATFORM_ID
    data_mode: DataMode = "balance"
    info = AdapterInfo(
        platform_id=MINIMAX_PLATFORM_ID,
        display_name="MiniMax",
        data_mode="balance",
        mode_label="按量钱包余额",
        credential_label="Admin API Key",
        credential_hint="需要 Admin API Key（与推理 Key 不同）；仅查询按量付费钱包余额。",
        credential_placeholder="MiniMax Admin Key",
        warning="MiniMax Admin API 目前为邀请制 Beta，余额不包含 M Plan 套餐和积分包。",
    )

    async def fetch_balance(self, account_id: str, api_key: str) -> BalanceResult:
        fetched_at = format_utc(self._clock.now())
        try:
            status_code, payload = await self._get_json(MINIMAX_BALANCE_URL, api_key)
        except (httpx.TimeoutException, httpx.TransportError):
            return self._failure(
                account_id,
                fetched_at,
                ErrorInfo(ErrorType.NETWORK_ERROR, MSG_NETWORK),
            )
        if status_code != 200:
            return self._failure(account_id, fetched_at, self._status_error(status_code))
        entry = self._parse_balance(payload)
        if entry is None:
            return self._failure(
                account_id,
                fetched_at,
                ErrorInfo(ErrorType.RESPONSE_ERROR, MSG_RESPONSE, http_status=200),
            )
        return BalanceResult(
            platform=MINIMAX_PLATFORM_ID,
            account_id=account_id,
            query_status="SUCCESS",
            fetched_at=fetched_at,
            is_available=True,
            balances=[entry],
            error=None,
        )

    async def fetch_quota(self, account_id: str, api_key: str) -> QuotaResult:
        raise NotImplementedError("MiniMax 按量余额账号不支持套餐配额查询")

    async def validate_credentials(self, api_key: str) -> ValidateResult:
        try:
            status_code, payload = await self._get_json(MINIMAX_BALANCE_URL, api_key)
        except (httpx.TimeoutException, httpx.TransportError):
            return ValidateResult(False, ErrorInfo(ErrorType.NETWORK_ERROR, MSG_NETWORK))
        if status_code == 200:
            if self._parse_balance(payload) is None:
                return ValidateResult(
                    False,
                    ErrorInfo(ErrorType.RESPONSE_ERROR, MSG_RESPONSE, http_status=200),
                )
            return ValidateResult(True, None)
        return ValidateResult(False, self._status_error(status_code))

    @staticmethod
    def _first(data: dict[str, Any], keys: tuple[str, ...]) -> Any:
        for key in keys:
            if key in data and data[key] is not None:
                return data[key]
        return None

    @classmethod
    def _parse_balance(cls, payload: Any) -> BalanceEntry | None:
        if not isinstance(payload, dict):
            return None
        data = payload.get("data")
        if not isinstance(data, dict):
            data = payload
        available = cls._first(
            data,
            ("available_amount", "available_balance", "available", "total_available", "balance"),
        )
        if available is None:
            return None
        cash = cls._first(data, ("cash_balance", "cash_amount", "cash")) or "0.00"
        voucher = cls._first(
            data,
            ("voucher_balance", "voucher_amount", "general_voucher_balance", "voucher"),
        ) or "0.00"
        try:
            return BalanceEntry(
                currency="CNY",
                total_balance=decimal_text(available),
                granted_balance=decimal_text(voucher),
                topped_up_balance=decimal_text(cash),
            )
        except ValueError:
            return None

    @staticmethod
    def _failure(account_id: str, fetched_at: str, error: ErrorInfo) -> BalanceResult:
        return BalanceResult(
            platform=MINIMAX_PLATFORM_ID,
            account_id=account_id,
            query_status="FAILED",
            fetched_at=fetched_at,
            is_available=None,
            balances=[],
            error=error,
        )


class MiniMaxPlanAdapter(HttpAdapterBase):
    platform_id = MINIMAX_PLATFORM_ID
    data_mode: DataMode = "quota"
    info = AdapterInfo(
        platform_id=MINIMAX_PLATFORM_ID,
        display_name="MiniMax",
        data_mode="quota",
        mode_label="M Plan 套餐",
        credential_label="M Plan 订阅 Key",
        credential_hint="需填写 M Plan 订阅 Key（通常以 sk-cp- 开头），与按量推理 Key 不同。",
        credential_placeholder="sk-cp-...",
        warning="M Plan 查询接口返回窗口已用百分比与重置时间，可能不包含具体剩余积分。",
    )

    async def fetch_balance(self, account_id: str, api_key: str) -> BalanceResult:
        raise NotImplementedError("MiniMax M Plan 账号不支持钱包余额查询")

    async def fetch_quota(self, account_id: str, api_key: str) -> QuotaResult:
        fetched_at = format_utc(self._clock.now())
        try:
            status_code, payload = await self._get_json(MINIMAX_PLAN_URL, api_key)
        except (httpx.TimeoutException, httpx.TransportError):
            return self._quota_failure(
                account_id,
                fetched_at,
                ErrorInfo(ErrorType.NETWORK_ERROR, MSG_NETWORK),
            )
        if status_code != 200:
            return self._quota_failure(account_id, fetched_at, self._status_error(status_code))
        error = self._business_error(payload)
        if error is not None:
            return self._quota_failure(account_id, fetched_at, error)
        parsed = self._parse_quota(payload)
        if parsed is None:
            return self._quota_failure(
                account_id,
                fetched_at,
                ErrorInfo(ErrorType.RESPONSE_ERROR, MSG_RESPONSE, http_status=200),
            )
        plan_level, windows = parsed
        overall = (
            "exhausted"
            if any(window.status == "exhausted" for window in windows)
            else "active"
        )
        return QuotaResult(
            platform=MINIMAX_PLATFORM_ID,
            account_id=account_id,
            query_status="SUCCESS",
            fetched_at=fetched_at,
            plan_name=MINIMAX_PLAN_NAME,
            plan_level=plan_level,
            status=overall,
            windows=windows,
            error=None,
        )

    async def validate_credentials(self, api_key: str) -> ValidateResult:
        try:
            status_code, payload = await self._get_json(MINIMAX_PLAN_URL, api_key)
        except (httpx.TimeoutException, httpx.TransportError):
            return ValidateResult(False, ErrorInfo(ErrorType.NETWORK_ERROR, MSG_NETWORK))
        if status_code != 200:
            return ValidateResult(False, self._status_error(status_code))
        error = self._business_error(payload)
        if error is not None:
            return ValidateResult(False, error)
        if self._parse_quota(payload) is None:
            return ValidateResult(
                False,
                ErrorInfo(ErrorType.RESPONSE_ERROR, MSG_RESPONSE, http_status=200),
            )
        return ValidateResult(True, None)

    @staticmethod
    def _business_error(payload: Any) -> ErrorInfo | None:
        if not isinstance(payload, dict):
            return ErrorInfo(ErrorType.RESPONSE_ERROR, MSG_RESPONSE, http_status=200)
        base_resp = payload.get("base_resp")
        if not isinstance(base_resp, dict):
            return None
        raw_code = base_resp.get("status_code")
        if raw_code in (None, 0, "0"):
            return None
        try:
            code = int(raw_code)
        except (TypeError, ValueError):
            code = -1
        if code == 1016:
            return ErrorInfo(
                ErrorType.AUTH_INVALID,
                "订阅 Key 无效或已失效，请检查后重新填写",
                http_status=401,
                platform_code="1016",
            )
        if code == 1003:
            return ErrorInfo(
                ErrorType.PERMISSION_OR_RATE_LIMITED,
                MSG_PLAN_NO_PERMISSION,
                http_status=403,
                platform_code="1003",
            )
        if code == 2062:
            return ErrorInfo(
                ErrorType.RESPONSE_ERROR,
                MSG_PLAN_NOT_SUBSCRIBED,
                http_status=200,
                platform_code="2062",
            )
        return ErrorInfo(
            ErrorType.RESPONSE_ERROR,
            MSG_RESPONSE,
            http_status=200,
            platform_code=str(code),
        )

    @staticmethod
    def _window_status(raw: Any) -> str:
        try:
            code = int(raw)
        except (TypeError, ValueError):
            return "unknown"
        if code == 1:
            return "normal"
        if code == 2:
            return "exhausted"
        if code == 3:
            return "no_limit"
        return "unknown"

    @classmethod
    def _parse_quota(
        cls,
        payload: Any,
    ) -> tuple[str | None, list[QuotaWindowEntry]] | None:
        if not isinstance(payload, dict):
            return None
        raw_remains = payload.get("model_remains")
        if not isinstance(raw_remains, list) or not raw_remains:
            return None
        item = next(
            (
                entry
                for entry in raw_remains
                if isinstance(entry, dict) and entry.get("model_name") == "general"
            ),
            None,
        )
        if item is None:
            item = next((entry for entry in raw_remains if isinstance(entry, dict)), None)
        if item is None:
            return None
        windows: list[QuotaWindowEntry] = []
        interval_raw = item.get("current_interval_used_percent")
        interval_status = item.get("current_interval_status")
        if interval_raw is not None or interval_status is not None:
            percent = cls._parse_percent(interval_raw)
            if percent is not None:
                windows.append(
                    QuotaWindowEntry(
                        window_key="5h",
                        window_label="5 小时",
                        unit="percent",
                        used_percent=percent,
                        status=cls._window_status(interval_status),
                        reset_at=timestamp_ms_to_iso(item.get("end_time")),
                    )
                )
        weekly_raw = item.get("current_weekly_used_percent")
        weekly_status = item.get("current_weekly_status")
        if weekly_raw is not None or weekly_status is not None:
            percent = cls._parse_percent(weekly_raw)
            if percent is not None:
                windows.append(
                    QuotaWindowEntry(
                        window_key="weekly",
                        window_label="每周",
                        unit="percent",
                        used_percent=percent,
                        status=cls._window_status(weekly_status),
                        reset_at=timestamp_ms_to_iso(item.get("weekly_end_time")),
                    )
                )
        if not windows:
            return None
        raw_level = item.get("plan_level") or item.get("level") or payload.get("plan_level")
        level = str(raw_level).strip() if isinstance(raw_level, str) and raw_level.strip() else None
        return level, windows

    @staticmethod
    def _parse_percent(raw: Any) -> str | None:
        if raw is None:
            return None
        try:
            return percent_text(raw)
        except ValueError:
            return None
