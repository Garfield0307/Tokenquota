"""FastAPI dependency helpers."""

from __future__ import annotations

from fastapi import Request

from app.core.container import AppContainer
from app.core.errors import StorageError
from app.services.app_services import AppServices
from app.services.system import SystemService


def get_container(request: Request) -> AppContainer:
    container: AppContainer | None = getattr(request.app.state, "container", None)
    if container is None:
        raise StorageError("后端服务尚未初始化")
    return container


def get_services(container: AppContainer) -> AppServices:
    services: AppServices | None = container.services
    if services is None:
        raise StorageError("后端服务尚未就绪")
    return services


def get_system_service(container: AppContainer) -> SystemService:
    service: SystemService | None = container.system_service
    if service is None:
        raise StorageError("系统服务尚未就绪")
    return service
