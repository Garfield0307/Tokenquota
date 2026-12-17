"""Platform capability listing endpoint."""

from __future__ import annotations

from dataclasses import asdict
from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import get_container
from app.api.responses import success
from app.core.container import AppContainer

router = APIRouter()


@router.get("/api/v1/platforms")
async def list_platforms(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    registry = container.platform_registry
    items = [asdict(info) for info in registry.infos()] if registry is not None else []
    return success({"items": items, "total": len(items)})
