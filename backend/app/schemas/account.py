"""Account API request schemas."""

from __future__ import annotations

from pydantic import BaseModel


class AccountCreateRequest(BaseModel):
    api_key: str
    name: str | None = None
    platform: str = "deepseek"
    data_mode: str = "balance"


class AccountUpdateRequest(BaseModel):
    name: str | None = None
    enabled: bool | None = None


class AccountKeyRequest(BaseModel):
    api_key: str
