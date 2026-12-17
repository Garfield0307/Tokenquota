"""Application dependency container."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.core.clock import Clock
from app.core.config import AppConfig
from app.core.dpapi import CryptoProvider
from app.core.events import EventPublisher
from app.core.logging import LoggingRuntime
from app.core.runtime import RuntimeStatus
from app.core.tasks import TaskManager
from app.db.engine import Database


@dataclass
class AppContainer:
    config: AppConfig
    clock: Clock
    crypto: CryptoProvider
    logging_runtime: LoggingRuntime
    runtime: RuntimeStatus
    event_publisher: EventPublisher
    task_manager: TaskManager
    started_at: str
    database: Database | None = None
    recovery: dict[str, Any] | None = None
    platform_registry: Any = None
    services: Any = None
    system_service: Any = None
    shutdown_callback: Any = None
    corrupt_file: str | None = None

    @property
    def app_version(self) -> str:
        return self.config.app_version
