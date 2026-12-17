"""Diagnostic package export service."""

from __future__ import annotations

import ctypes
import json
import locale
import os
import platform
import sys
import uuid
import zipfile
from pathlib import Path
from typing import Any

from app.core.clock import Clock, format_utc
from app.core.config import AppConfig
from app.core.errors import DiagnosticsExportError, DiagnosticsPathError
from app.core.logging import LoggingRuntime
from app.db.bootstrap import get_schema_version


def _display_scale() -> float | None:
    if sys.platform != "win32":
        return None
    try:
        user32: Any = ctypes.WinDLL("user32", use_last_error=True)
        dpi = int(user32.GetDpiForSystem())
        return round(dpi / 96.0, 2) if dpi > 0 else None
    except Exception:  # noqa: BLE001
        return None


def _system_language() -> str:
    try:
        language, _encoding = locale.getlocale()
    except Exception:  # noqa: BLE001
        language = None
    return language or "zh-CN"


class DiagnosticsService:
    def __init__(
        self,
        config: AppConfig,
        clock: Clock,
        logging_runtime: LoggingRuntime,
    ) -> None:
        self._config = config
        self._clock = clock
        self._logging_runtime = logging_runtime

    def _validate_path(self, raw_path: str) -> Path:
        if not isinstance(raw_path, str) or not raw_path.strip():
            raise DiagnosticsPathError("导出路径不能为空")
        path = Path(raw_path)
        if not path.is_absolute():
            raise DiagnosticsPathError("导出路径必须是绝对路径")
        if path.suffix.lower() != ".zip":
            raise DiagnosticsPathError("导出文件必须以 .zip 结尾")
        parent = path.parent
        if not parent.exists() or not parent.is_dir():
            raise DiagnosticsPathError("导出目录不存在")
        if path.exists() and path.is_dir():
            raise DiagnosticsPathError("导出路径不能是目录")
        probe = parent / f".tq-write-{uuid.uuid4().hex}"
        try:
            probe.write_text("ok", encoding="utf-8")
            probe.unlink()
        except OSError as exc:
            raise DiagnosticsPathError("导出目录不可写") from exc
        return path

    def _environment_info(self) -> dict[str, Any]:
        schema_version = (
            get_schema_version(self._config.db_path)
            if self._config.db_path.exists()
            else None
        )
        return {
            "app_name": "TokenQuota",
            "app_version": self._config.app_version,
            "os_version": platform.platform(),
            "os_arch": platform.machine(),
            "db_schema_version": schema_version,
            "system_language": _system_language(),
            "app_language": "zh-CN",
            "display_scale": _display_scale(),
            "exported_at": format_utc(self._clock.now()),
        }

    def export(self, raw_path: str) -> dict[str, Any]:
        target = self._validate_path(raw_path)
        temp = target.parent / f".{target.name}.{uuid.uuid4().hex}.tmp"
        try:
            with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                log_dir = self._config.log_dir
                if log_dir.exists():
                    for path in sorted(log_dir.iterdir()):
                        if path.is_file():
                            archive.write(path, arcname=f"logs/{path.name}")
                environment = self._environment_info()
                archive.writestr(
                    "environment.json",
                    json.dumps(environment, ensure_ascii=False, indent=2),
                )
            os.replace(temp, target)
        except Exception as exc:  # noqa: BLE001
            if temp.exists():
                try:
                    temp.unlink()
                except OSError:
                    pass
            raise DiagnosticsExportError(f"诊断包导出失败: {exc}") from exc
        size_bytes = target.stat().st_size
        return {
            "path": str(target),
            "file_name": target.name,
            "size_bytes": size_bytes,
            "exported_at": format_utc(self._clock.now()),
        }
