"""Shared HTTP and parsing helpers for platform adapters."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

import httpx

from app.adapters.base import AdapterInfo, DataMode, ErrorInfo, ErrorType, QuotaResult
from app.core.clock import Clock, SystemClock
from app.core.proxy import proxy_for_url, system_proxies

DEFAULT_TIMEOUT_SECONDS = 10.0

MSG_AUTH_INVALID = "API Key 无效或已失效，请检查后重新填写"
MSG_PERMISSION = "无权限访问或请求过于频繁，请稍后重试"
MSG_NETWORK = "网络连接失败，请检查网络或代理设置"
MSG_RESPONSE = "平台接口返回异常"
MSG_BAD_REQUEST = "请求无效或参数错误"


def decimal_text(value: Any, *, places: int | None = None) -> str:
    """Normalize a JSON number/string into a decimal string."""
    if isinstance(value, bool) or value is None:
        raise ValueError("invalid decimal")
    if isinstance(value, str):
        text = value.strip()
        if not text:
            raise ValueError("invalid decimal")
        if not _is_decimal_text(text):
            raise ValueError("invalid decimal")
    elif isinstance(value, (int, float, Decimal)):
        text = str(value)
    else:
        raise ValueError("invalid decimal")
    try:
        number = Decimal(text)
    except InvalidOperation as exc:
        raise ValueError("invalid decimal") from exc
    if not number.is_finite():
        raise ValueError("invalid decimal")
    if places is not None:
        number = number.quantize(Decimal(1).scaleb(-places))
    rendered = format(number, "f")
    if rendered.startswith("-") and Decimal(rendered) == 0:
        rendered = rendered[1:]
    return rendered


def percent_text(value: Any) -> str:
    """Parse values such as '8%' or 8 into a normalized percentage string."""
    if isinstance(value, bool) or value is None:
        raise ValueError("invalid percent")
    if isinstance(value, str):
        text = value.strip()
        if text.endswith("%"):
            text = text[:-1].strip()
        if not text:
            raise ValueError("invalid percent")
        value = text
    return decimal_text(value, places=2)


def _is_decimal_text(text: str) -> bool:
    unsigned = text[1:] if text.startswith(("+", "-")) else text
    if not unsigned:
        return False
    whole, dot, fraction = unsigned.partition(".")
    if not whole.isdigit() or (dot and not fraction.isdigit()):
        return False
    return True


def timestamp_ms_to_iso(value: Any) -> str | None:
    """Convert a Unix millisecond timestamp into UTC ISO 8601 text."""
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        number = float(value)
    except ValueError:
        return None
    if number <= 0:
        return None
    try:
        moment = datetime.fromtimestamp(number / 1000, tz=UTC)
    except (OverflowError, OSError, ValueError):
        return None
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


class HttpAdapterBase:
    """Small shared HTTP adapter base for JSON balance/quota providers."""

    platform_id: str = ""
    data_mode: DataMode = "balance"
    info: AdapterInfo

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

    async def _get_json(self, url: str, api_key: str) -> tuple[int, Any]:
        proxy = proxy_for_url(url, self._proxy_provider)
        client_kwargs: dict[str, Any] = {
            "timeout": self._timeout,
            "follow_redirects": False,
        }
        if proxy:
            client_kwargs["proxy"] = proxy
        if self._transport is not None:
            client_kwargs["transport"] = self._transport
        async with httpx.AsyncClient(**client_kwargs) as client:
            response = await client.get(
                url,
                headers={"Authorization": f"Bearer {api_key}"},
            )
        try:
            payload = response.json()
        except Exception:  # noqa: BLE001 - malformed JSON handled by callers
            payload = None
        return response.status_code, payload

    @staticmethod
    def _status_error(status_code: int) -> ErrorInfo:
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
                "账户余额不足或请求被拒绝",
                http_status=402,
            )
        if 400 <= status_code < 500:
            return ErrorInfo(ErrorType.RESPONSE_ERROR, MSG_BAD_REQUEST, http_status=status_code)
        return ErrorInfo(ErrorType.RESPONSE_ERROR, MSG_RESPONSE, http_status=status_code)

    def _quota_failure(self, account_id: str, fetched_at: str, error: ErrorInfo) -> QuotaResult:
        return QuotaResult(
            platform=self.platform_id,
            account_id=account_id,
            query_status="FAILED",
            fetched_at=fetched_at,
            error=error,
        )

    @staticmethod
    def _unwrap_data(payload: Any) -> Any:
        if isinstance(payload, dict) and isinstance(payload.get("data"), dict):
            return payload["data"]
        return payload
