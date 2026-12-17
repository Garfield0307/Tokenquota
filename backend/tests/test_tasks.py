"""TaskManager tests."""

from __future__ import annotations

import asyncio

from app.core.tasks import TaskManager


async def test_task_manager_tracks_and_cancels_tasks() -> None:
    manager = TaskManager()
    started = asyncio.Event()
    finished = False

    async def worker() -> None:
        nonlocal finished
        started.set()
        await asyncio.sleep(30)
        finished = True

    task = manager.create_task(worker(), name="test-worker")
    await started.wait()
    assert manager.count == 1
    await manager.cancel_all(timeout=1)
    assert task.cancelled()
    assert finished is False
    assert manager.count == 0


async def test_task_manager_discards_completed_tasks() -> None:
    manager = TaskManager()

    async def quick() -> int:
        return 1

    task = manager.create_task(quick())
    assert await task == 1
    await asyncio.sleep(0)
    assert manager.count == 0
