"""In-process event publisher used by SSE subscribers."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any, Final

from app.core.clock import Clock, format_utc

CLOSED_SENTINEL: Final[object] = object()
DEFAULT_QUEUE_SIZE = 256

EVENT_REFRESH_PROGRESS = "refresh_progress"
EVENT_REFRESH_RESULT = "refresh_result"
EVENT_ACCOUNT_UPDATED = "account_updated"
EVENT_NOTIFICATION = "notification"
EVENT_SETTINGS_UPDATED = "settings_updated"
EVENT_FLOATING_UPDATED = "floating_updated"


@dataclass(eq=False)
class Subscription:
    queue: asyncio.Queue[dict[str, Any] | object]
    closed: bool = False
    overflowed: bool = False


class EventPublisher:
    """Fan-out async event publisher with bounded per-subscriber queues."""

    def __init__(self, clock: Clock, queue_size: int = DEFAULT_QUEUE_SIZE) -> None:
        self._clock = clock
        self._queue_size = queue_size
        self._subscribers: set[Subscription] = set()

    @property
    def subscriber_count(self) -> int:
        return len(self._subscribers)

    def subscribe(self) -> Subscription:
        subscription = Subscription(queue=asyncio.Queue(maxsize=self._queue_size))
        self._subscribers.add(subscription)
        return subscription

    def unsubscribe(self, subscription: Subscription) -> None:
        subscription.closed = True
        self._subscribers.discard(subscription)

    def _close_slow_subscriber(self, subscription: Subscription) -> None:
        subscription.closed = True
        subscription.overflowed = True
        while True:
            try:
                subscription.queue.get_nowait()
            except asyncio.QueueEmpty:
                break
        try:
            subscription.queue.put_nowait(CLOSED_SENTINEL)
        except asyncio.QueueFull:
            pass
        self._subscribers.discard(subscription)

    async def publish(self, event: str, data: dict[str, Any]) -> None:
        envelope: dict[str, Any] = {
            "event": event,
            "data": data,
            "ts": format_utc(self._clock.now()),
        }
        for subscription in list(self._subscribers):
            if subscription.closed:
                continue
            try:
                subscription.queue.put_nowait(envelope)
            except asyncio.QueueFull:
                self._close_slow_subscriber(subscription)

    async def publish_refresh_progress(self, data: dict[str, Any]) -> None:
        await self.publish(EVENT_REFRESH_PROGRESS, data)

    async def publish_refresh_result(self, data: dict[str, Any]) -> None:
        await self.publish(EVENT_REFRESH_RESULT, data)

    async def publish_account_updated(self, data: dict[str, Any]) -> None:
        await self.publish(EVENT_ACCOUNT_UPDATED, data)

    async def publish_notification(self, data: dict[str, Any]) -> None:
        await self.publish(EVENT_NOTIFICATION, data)

    async def publish_settings_updated(self, data: dict[str, Any]) -> None:
        await self.publish(EVENT_SETTINGS_UPDATED, data)

    async def publish_floating_updated(self, data: dict[str, Any]) -> None:
        await self.publish(EVENT_FLOATING_UPDATED, data)

    def close_all(self) -> None:
        for subscription in list(self._subscribers):
            self._close_slow_subscriber(subscription)
        self._subscribers.clear()
