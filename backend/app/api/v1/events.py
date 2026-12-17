"""SSE event stream endpoint."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse

from app.api.deps import get_container
from app.core.container import AppContainer
from app.core.events import CLOSED_SENTINEL

router = APIRouter()

HEARTBEAT_SECONDS = 15.0


@router.get("/api/v1/events")
async def events(
    container: Annotated[AppContainer, Depends(get_container)],
) -> StreamingResponse:
    async def stream() -> AsyncIterator[str]:
        subscription = container.event_publisher.subscribe()
        try:
            while not subscription.closed:
                try:
                    item = await asyncio.wait_for(
                        subscription.queue.get(),
                        timeout=HEARTBEAT_SECONDS,
                    )
                except TimeoutError:
                    yield ": ping\n\n"
                    continue
                if item is CLOSED_SENTINEL or not isinstance(item, dict):
                    break
                event_name = str(item.get("event", "message"))
                payload = json.dumps(item, ensure_ascii=False, separators=(",", ":"))
                yield f"event: {event_name}\ndata: {payload}\n\n"
        except asyncio.CancelledError:
            raise
        finally:
            container.event_publisher.unsubscribe(subscription)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
        },
    )
