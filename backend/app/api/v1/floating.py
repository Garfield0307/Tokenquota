"""Floating window backend endpoint."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import get_container, get_services
from app.api.responses import success
from app.core.container import AppContainer

router = APIRouter()


@router.get("/api/v1/floating")
async def get_floating(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    view = await get_services(container).floating.get_view()
    return success(view)
