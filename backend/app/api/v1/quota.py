"""Quota snapshot and trend endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_container, get_services
from app.api.responses import success
from app.core.container import AppContainer

router = APIRouter()


@router.get("/api/v1/accounts/{account_id}/quota/latest")
async def get_quota_latest(
    account_id: str,
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    snapshot = get_services(container).quota.get_latest(account_id)
    return success({"account_id": account_id, "snapshot": snapshot})


@router.get("/api/v1/accounts/{account_id}/quota/trend")
async def get_quota_trend(
    account_id: str,
    container: Annotated[AppContainer, Depends(get_container)],
    window: str = Query(...),
    range_key: str = Query("7d", alias="range"),
    tz_offset_minutes: int = Query(0),
) -> dict[str, object]:
    trend = get_services(container).quota.get_trend(
        account_id,
        window,
        range_key,
        tz_offset_minutes,
    )
    return success(trend)
