"""Summary and trend endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_container, get_services
from app.api.responses import success
from app.core.container import AppContainer

router = APIRouter()


@router.get("/api/v1/summary")
async def get_summary(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    summary = get_services(container).summary.get_summary()
    return success(summary)


@router.get("/api/v1/accounts/{account_id}/trend")
async def get_trend(
    account_id: str,
    container: Annotated[AppContainer, Depends(get_container)],
    currency: str = Query(...),
    range_key: str = Query("7d", alias="range"),
    tz_offset_minutes: int = Query(0),
) -> dict[str, object]:
    trend = get_services(container).trend.get_trend(
        account_id,
        currency,
        range_key,
        tz_offset_minutes,
    )
    return success(trend)
