"""Settings endpoints."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends

from app.api.deps import get_container, get_services
from app.api.responses import success
from app.core.container import AppContainer

router = APIRouter()


@router.get("/api/v1/settings")
async def get_settings(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    settings = get_services(container).settings.get_all()
    return success(settings)


@router.patch("/api/v1/settings")
async def patch_settings(
    patch: Annotated[dict[str, Any], Body()],
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    settings, _changed = await get_services(container).settings.update(patch)
    return success(settings)


@router.post("/api/v1/settings/reset")
async def reset_settings(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    settings, _changed = await get_services(container).settings.reset()
    return success(settings)
