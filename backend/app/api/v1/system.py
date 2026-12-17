"""System, repair and data-management endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import get_container, get_system_service
from app.api.responses import success
from app.core.container import AppContainer
from app.schemas.system import ClearDataRequest, RepairRequest

router = APIRouter()


@router.get("/api/v1/system/info")
async def system_info(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    return success(get_system_service(container).get_system_info())


@router.post("/api/v1/system/wake")
async def system_wake(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    return success(await get_system_service(container).wake())


@router.post("/api/v1/system/shutdown")
async def system_shutdown(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    return success(await get_system_service(container).shutdown())


@router.get("/api/v1/system/repair")
async def system_repair_info(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    return success(get_system_service(container).get_repair_info())


@router.post("/api/v1/system/repair")
async def system_repair(
    payload: RepairRequest,
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    result = await get_system_service(container).create_empty_database(
        payload.action,
        payload.confirm,
    )
    return success(result)


@router.post("/api/v1/data/clear")
async def data_clear(
    payload: ClearDataRequest,
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    result = await get_system_service(container).clear_data(payload.confirm)
    return success(result)
