"""Platform adapter contracts and unified result models."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Literal, Protocol

DataMode = Literal["balance", "quota"]


class ErrorType(StrEnum):
    AUTH_INVALID = "AUTH_INVALID"
    PERMISSION_OR_RATE_LIMITED = "PERMISSION_OR_RATE_LIMITED"
    NETWORK_ERROR = "NETWORK_ERROR"
    RESPONSE_ERROR = "RESPONSE_ERROR"


@dataclass(frozen=True)
class BalanceEntry:
    currency: str
    total_balance: str
    granted_balance: str
    topped_up_balance: str


@dataclass(frozen=True)
class ErrorInfo:
    type: ErrorType
    message: str
    http_status: int | None = None
    platform_code: str | None = None
    raw_message: str | None = None


@dataclass(frozen=True)
class BalanceResult:
    platform: str
    account_id: str
    query_status: Literal["SUCCESS", "FAILED"]
    fetched_at: str
    is_available: bool | None = None
    balances: list[BalanceEntry] = field(default_factory=list)
    error: ErrorInfo | None = None

    @property
    def success(self) -> bool:
        return self.query_status == "SUCCESS"


@dataclass(frozen=True)
class QuotaWindowEntry:
    window_key: str
    window_label: str
    unit: str
    limit_value: str | None = None
    used_value: str | None = None
    remaining_value: str | None = None
    used_percent: str | None = None
    status: str = "normal"
    reset_at: str | None = None


@dataclass(frozen=True)
class QuotaResult:
    platform: str
    account_id: str
    query_status: Literal["SUCCESS", "FAILED"]
    fetched_at: str
    plan_name: str | None = None
    plan_level: str | None = None
    status: str = "active"
    windows: list[QuotaWindowEntry] = field(default_factory=list)
    error: ErrorInfo | None = None

    @property
    def success(self) -> bool:
        return self.query_status == "SUCCESS"


@dataclass(frozen=True)
class AdapterInfo:
    platform_id: str
    display_name: str
    data_mode: DataMode
    mode_label: str
    credential_label: str
    credential_hint: str
    credential_placeholder: str = "sk-..."
    warning: str | None = None


@dataclass(frozen=True)
class ValidateResult:
    valid: bool
    error: ErrorInfo | None = None


class PlatformAdapter(Protocol):
    platform_id: str
    data_mode: DataMode
    info: AdapterInfo

    async def fetch_balance(self, account_id: str, api_key: str) -> BalanceResult:
        """Query an account balance and normalize the result."""
        ...

    async def fetch_quota(self, account_id: str, api_key: str) -> QuotaResult:
        """Query subscription quota windows and normalize the result."""
        ...

    async def validate_credentials(self, api_key: str) -> ValidateResult:
        """Check whether an API key is usable for this platform."""
        ...
