"""Refresh endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import get_container, get_services
from app.api.responses import success
from app.core.container import AppContainer

router = APIRouter()


@router.post("/api/v1/refresh")
async def refresh_all(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    scheduler = get_services(container).scheduler
    round_obj = await scheduler.create_manual_global()
    return success(scheduler.round_snapshot(round_obj))


@router.post("/api/v1/accounts/{account_id}/refresh")
async def refresh_account(
    account_id: str,
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    scheduler = get_services(container).scheduler
    round_obj = await scheduler.create_manual_single(account_id)
    return success(scheduler.round_snapshot(round_obj))


@router.get("/api/v1/refresh/status")
async def refresh_status(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    scheduler = get_services(container).scheduler
    return success(scheduler.get_status())


@router.get("/api/v1/refresh/last")
async def refresh_last(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    scheduler = get_services(container).scheduler
    return success(scheduler.get_last_result())
