"""Health endpoint (Phase 1 placeholder, full contract completed in P2-09)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import get_container
from app.api.responses import success
from app.core.container import AppContainer
from app.core.runtime import RuntimeState

router = APIRouter()


def _health_status(state: RuntimeState) -> str:
    if state == RuntimeState.OK:
        return "ok"
    if state == RuntimeState.REPAIR_REQUIRED:
        return "repair_required"
    if state == RuntimeState.INCOMPATIBLE:
        return "incompatible"
    return state.value


@router.get("/api/health")
async def health(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    return success(
        {
            "status": _health_status(container.runtime.get()),
            "app_version": container.app_version,
            "started_at": container.started_at,
        }
    )
