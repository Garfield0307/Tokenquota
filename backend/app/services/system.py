"""System, lifecycle, repair and clear-data service."""

from __future__ import annotations

import asyncio
import platform
import shutil
import sys
from collections.abc import Callable
from typing import Any

from app.core.clock import Clock
from app.core.config import AppConfig
from app.core.errors import (
    ConflictError,
    DomainError,
    MaintenanceError,
    SystemError,
    ValidationError,
    field_errors,
)
from app.core.logging import LoggingRuntime
from app.core.runtime import RuntimeState, RuntimeStatus
from app.core.tasks import TaskManager
from app.db.bootstrap import create_empty_database, get_schema_version
from app.db.engine import Database
from app.services.refresh import SchedulerService


class SystemService:
    def __init__(
        self,
        database: Database | None,
        config: AppConfig,
        clock: Clock,
        runtime: RuntimeStatus,
        logging_runtime: LoggingRuntime,
        scheduler: SchedulerService | None,
        task_manager: TaskManager,
        *,
        started_at: str,
        recovery: dict[str, Any] | None = None,
        corrupt_file: str | None = None,
    ) -> None:
        self._database = database
        self._config = config
        self._clock = clock
        self._runtime = runtime
        self._logging_runtime = logging_runtime
        self._scheduler = scheduler
        self._task_manager = task_manager
        self._started_at = started_at
        self._recovery = recovery
        self._corrupt_file = corrupt_file
        self._shutdown_callback: Callable[[], None] | None = None

    def set_shutdown_callback(self, callback: Callable[[], None] | None) -> None:
        self._shutdown_callback = callback

    def _schedule_shutdown(self) -> None:
        if self._shutdown_callback is None:
            return
        try:
            loop = asyncio.get_running_loop()
            loop.call_later(0.2, self._shutdown_callback)
        except RuntimeError:
            return

    def get_system_info(self) -> dict[str, Any]:
        schema_version = (
            get_schema_version(self._config.db_path)
            if self._config.db_path.exists()
            else None
        )
        return {
            "app_name": "TokenQuota",
            "app_version": self._config.app_version,
            "db_schema_version": schema_version,
            "data_dir": str(self._config.data_dir),
            "db_path": str(self._config.db_path),
            "log_dir": str(self._config.log_dir),
            "backup_dir": str(self._config.backup_dir),
            "language": "zh-CN",
            "os_version": platform.platform(),
            "os_arch": platform.machine(),
            "started_at": self._started_at,
            "recovery": self._recovery,
        }

    def get_repair_info(self) -> dict[str, Any]:
        state = self._runtime.get()
        if state == RuntimeState.OK:
            return {
                "state": "ok",
                "message": "ok",
                "corrupt_file": None,
                "can_create_empty": False,
            }
        if state == RuntimeState.REPAIR_REQUIRED:
            return {
                "state": "needs_create_empty",
                "message": "数据库损坏且没有可用备份，请选择新建空库或退出",
                "corrupt_file": self._corrupt_file,
                "can_create_empty": True,
            }
        if state == RuntimeState.INCOMPATIBLE:
            return {
                "state": "incompatible",
                "message": "数据库版本高于当前应用支持的版本，请升级 TokenQuota",
                "corrupt_file": None,
                "can_create_empty": False,
            }
        return {
            "state": state.value,
            "message": "当前状态不允许恢复操作",
            "corrupt_file": None,
            "can_create_empty": False,
        }

    async def create_empty_database(self, action: str, confirm: bool) -> dict[str, Any]:
        errors: list[tuple[str, str]] = []
        if action != "create_empty":
            errors.append(("action", "仅支持 create_empty"))
        if confirm is not True:
            errors.append(("confirm", "必须二次确认"))
        if errors:
            raise ValidationError(data=field_errors(errors))
        if self._runtime.get() != RuntimeState.REPAIR_REQUIRED:
            raise ConflictError("当前状态不允许新建空库")
        try:
            create_empty_database(self._config, self._clock)
        except DomainError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise SystemError(
                "新建空库失败",
                code=16005,
                http_status=500,
            ) from exc
        self._runtime.set(RuntimeState.RESTART_PENDING)
        self._schedule_shutdown()
        return {"created": True, "restart_required": True}

    async def wake(self) -> dict[str, Any]:
        if self._scheduler is None:
            raise MaintenanceError("调度器不可用")
        started, round_obj = await self._scheduler.create_wake_round()
        if not started or round_obj is None:
            return {"started": False, "reason": "none_due", "round": None}
        return {
            "started": True,
            "round": self._scheduler.round_snapshot(round_obj),
        }

    async def shutdown(self) -> dict[str, Any]:
        if self._runtime.get() in (
            RuntimeState.SHUTTING_DOWN,
            RuntimeState.RESTART_PENDING,
        ):
            return {"closing": True}
        self._runtime.set(RuntimeState.SHUTTING_DOWN)
        if self._scheduler is not None:
            await self._scheduler.stop()
        await self._task_manager.cancel_all(timeout=3.0)
        self._schedule_shutdown()
        return {"closing": True}

    async def clear_data(self, confirm: bool) -> dict[str, Any]:
        if confirm is not True:
            raise ValidationError(data=field_errors([("confirm", "必须二次确认")]))
        state = self._runtime.get()
        if state not in (RuntimeState.OK, RuntimeState.CLEAR_FAILED):
            raise MaintenanceError("系统正在清理或关闭中")
        self._runtime.set(RuntimeState.CLEARING)
        stage = "stop_services"
        try:
            if self._scheduler is not None:
                await self._scheduler.stop()
            await self._task_manager.cancel_all(timeout=3.0)

            stage = "stop_logging"
            self._logging_runtime.stop_for_clear()

            stage = "delete_database"
            if self._database is not None:
                self._database.dispose()
            for suffix in ("", "-wal", "-shm"):
                path = self._config.data_dir / f"tokenquota.db{suffix}"
                if path.exists():
                    path.unlink()

            stage = "delete_backups"
            if self._config.backup_dir.exists():
                shutil.rmtree(self._config.backup_dir)

            stage = "delete_logs"
            if self._config.log_dir.exists():
                shutil.rmtree(self._config.log_dir)
        except Exception as exc:  # noqa: BLE001 - staged failure is reported to UI
            self._runtime.set(RuntimeState.CLEAR_FAILED)
            raise SystemError(
                "清除本地数据失败",
                code=16003,
                http_status=500,
                data={"stage": stage},
            ) from exc
        self._runtime.set(RuntimeState.RESTART_PENDING)
        self._schedule_shutdown()
        return {"cleared": True, "restart_required": True}

    def platform_description(self) -> str:
        return f"{platform.system()} {platform.release()} ({sys.platform})"
