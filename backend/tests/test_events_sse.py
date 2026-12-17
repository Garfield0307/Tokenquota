"""EventPublisher and SSE endpoint tests."""

from __future__ import annotations

import asyncio
import types
from typing import Any

import pytest
from fastapi.testclient import TestClient

import app.api.v1.events as events_module
from app.core.events import CLOSED_SENTINEL, EventPublisher
from tests.fakes import FakeClock


async def test_event_publisher_fanout_envelope() -> None:
    clock = FakeClock()
    publisher = EventPublisher(clock)
    subscription = publisher.subscribe()
    assert publisher.subscriber_count == 1

    await publisher.publish_refresh_progress({"round_id": "r1"})
    await publisher.publish_refresh_result({"round_id": "r1"})
    await publisher.publish_account_updated({"action": "created"})
    await publisher.publish_notification({"notification_id": "n1"})
    await publisher.publish_settings_updated({"changed_keys": ["theme"]})
    await publisher.publish_floating_updated({"reason": "snapshot_changed"})

    received = []
    for _ in range(6):
        envelope = subscription.queue.get_nowait()
        assert isinstance(envelope, dict)
        assert envelope["ts"] == "2026-12-15T08:00:00Z"
        received.append(envelope["event"])
    assert received == [
        "refresh_progress",
        "refresh_result",
        "account_updated",
        "notification",
        "settings_updated",
        "floating_updated",
    ]

    publisher.unsubscribe(subscription)
    assert subscription.closed
    assert publisher.subscriber_count == 0


async def test_event_publisher_overflow_closes_slow_subscriber() -> None:
    publisher = EventPublisher(FakeClock(), queue_size=2)
    subscription = publisher.subscribe()

    await publisher.publish("a", {})
    await publisher.publish("b", {})
    await publisher.publish("c", {})

    assert subscription.overflowed is True
    assert subscription.closed is True
    assert publisher.subscriber_count == 0
    item = subscription.queue.get_nowait()
    assert item is CLOSED_SENTINEL


def test_sse_endpoint_requires_token(client: TestClient) -> None:
    response = client.get("/api/v1/events")
    assert response.status_code == 401
    assert response.json()["code"] == 10000


def _container_stub(publisher: EventPublisher) -> Any:
    return types.SimpleNamespace(event_publisher=publisher)


async def test_sse_stream_delivers_event() -> None:
    publisher = EventPublisher(FakeClock())
    response = await events_module.events(_container_stub(publisher))  # type: ignore[arg-type]
    iterator = response.body_iterator
    next_chunk = asyncio.create_task(anext(iterator))

    for _ in range(100):
        if publisher.subscriber_count:
            break
        await asyncio.sleep(0.01)
    assert publisher.subscriber_count == 1
    await publisher.publish("refresh_progress", {"round_id": "r1"})

    chunk = await asyncio.wait_for(next_chunk, timeout=2)
    text = chunk.decode("utf-8") if isinstance(chunk, bytes) else str(chunk)
    assert "event: refresh_progress" in text
    assert '"round_id":"r1"' in text
    await iterator.aclose()  # type: ignore[attr-defined]
    for _ in range(100):
        if publisher.subscriber_count == 0:
            break
        await asyncio.sleep(0.01)
    assert publisher.subscriber_count == 0


async def test_sse_heartbeat(monkeypatch: pytest.MonkeyPatch) -> None:
    publisher = EventPublisher(FakeClock())
    monkeypatch.setattr(events_module, "HEARTBEAT_SECONDS", 0.01)
    response = await events_module.events(_container_stub(publisher))  # type: ignore[arg-type]
    iterator = response.body_iterator
    chunk = await asyncio.wait_for(anext(iterator), timeout=2)
    text = chunk.decode("utf-8") if isinstance(chunk, bytes) else str(chunk)
    assert text == ": ping\n\n"
    await iterator.aclose()  # type: ignore[attr-defined]
