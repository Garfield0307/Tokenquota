"""Diagnostics and internal logging endpoints."""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Annotated, Any

from fastapi import APIRouter, Depends

from app.api.deps import get_container, get_services
from app.api.responses import success
from app.core.container import AppContainer
from app.core.errors import ValidationError, field_errors
from app.core.logging import ALLOWED_FIELDS, log_event
from app.schemas.system import DiagnosticsExportRequest, InternalLogRequest

router = APIRouter()

_MODULES = {"notification", "floating", "window", "system"}
_LEVELS = {
    "ERROR": logging.ERROR,
    "WARN": logging.WARNING,
    "INFO": logging.INFO,
    "DEBUG": logging.DEBUG,
}
_EVENT_RE = re.compile(r"^[a-z][a-z0-9_]{0,63}$")


@router.post("/api/v1/diagnostics/export")
async def export_diagnostics(
    payload: DiagnosticsExportRequest,
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    service = get_services(container).diagnostics
    result = await asyncio.to_thread(service.export, payload.path)
    return success(result)


@router.post("/api/v1/internal/logs")
async def internal_logs(
    payload: InternalLogRequest,
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    errors: list[tuple[str, str]] = []
    if payload.level not in _LEVELS:
        errors.append(("level", "级别必须是 ERROR / WARN / INFO / DEBUG"))
    if payload.module not in _MODULES:
        errors.append(("module", "模块必须是 notification / floating / window / system"))
    if not _EVENT_RE.match(payload.event):
        errors.append(("event", "事件名必须是 1–64 位 snake_case"))
    if not 1 <= len(payload.message) <= 500:
        errors.append(("message", "消息长度需为 1–500 个字符"))
    fields: dict[str, Any] = {}
    for key, value in (payload.fields or {}).items():
        if key not in ALLOWED_FIELDS:
            errors.append((f"fields.{key}", "不允许的附加字段"))
            continue
        if isinstance(value, str) and len(value) > 200:
            errors.append((f"fields.{key}", "字段长度不能超过 200 个字符"))
            continue
        fields[key] = value
    if errors:
        raise ValidationError(data=field_errors(errors))

    logger = container.logging_runtime.get_logger("internal")
    log_event(logger, _LEVELS[payload.level], payload.event, payload.message, **fields)
    return success({"accepted": True})
