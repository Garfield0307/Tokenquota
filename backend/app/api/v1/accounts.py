"""Account endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, status

from app.api.deps import get_container, get_services
from app.api.responses import success
from app.core.container import AppContainer
from app.schemas.account import AccountCreateRequest, AccountKeyRequest, AccountUpdateRequest

router = APIRouter()


@router.get("/api/v1/accounts")
async def list_accounts(
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    items = await get_services(container).accounts.list_accounts()
    return success({"items": items, "total": len(items)})


@router.post("/api/v1/accounts", status_code=status.HTTP_201_CREATED)
async def create_account(
    payload: AccountCreateRequest,
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    view = await get_services(container).accounts.create_account(
        payload.api_key,
        payload.name,
        payload.platform,
        payload.data_mode,
    )
    return success(view)


@router.get("/api/v1/accounts/{account_id}")
async def get_account(
    account_id: str,
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    view = await get_services(container).accounts.get_account(account_id)
    return success(view)


@router.patch("/api/v1/accounts/{account_id}")
async def update_account(
    account_id: str,
    payload: AccountUpdateRequest,
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    patch = payload.model_dump(exclude_unset=True)
    view = await get_services(container).accounts.update_account(account_id, patch)
    return success(view)


@router.put("/api/v1/accounts/{account_id}/key")
async def update_account_key(
    account_id: str,
    payload: AccountKeyRequest,
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    view = await get_services(container).accounts.update_key(account_id, payload.api_key)
    return success(view)


@router.delete("/api/v1/accounts/{account_id}")
async def delete_account(
    account_id: str,
    container: Annotated[AppContainer, Depends(get_container)],
) -> dict[str, object]:
    result = await get_services(container).accounts.delete_account(account_id)
    return success(result)
