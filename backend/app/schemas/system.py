"""System, data, diagnostics and internal log request schemas."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel


class RepairRequest(BaseModel):
    action: str
    confirm: bool


class ClearDataRequest(BaseModel):
    confirm: bool


class DiagnosticsExportRequest(BaseModel):
    path: str


class InternalLogRequest(BaseModel):
    level: str
    module: str
    event: str
    message: str
    fields: dict[str, Any] | None = None
