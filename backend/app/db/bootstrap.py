"""Database startup bootstrap: create, verify, migrate, back up and recover."""

from __future__ import annotations

import logging
import sqlite3
import sys
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from alembic.util.exc import CommandError

from app.core.clock import Clock, format_utc
from app.core.config import AppConfig
from app.core.errors import (
    DataDirNotWritableError,
    MigrationError,
    StorageError,
)
from app.core.runtime import RuntimeState
from app.core.settings_defaults import encoded_default_settings
from app.db.backup import (
    backup_database,
    ensure_disk_space,
    find_latest_valid_backup,
    make_recovery_info,
    quick_check,
    rename_corrupt_database,
    restore_backup,
)
from app.db.engine import sqlite_url

_BUNDLE_DIR = getattr(sys, "_MEIPASS", None)
BACKEND_DIR = Path(_BUNDLE_DIR) if _BUNDLE_DIR else Path(__file__).resolve().parents[2]
ALEMBIC_DIR = BACKEND_DIR / "alembic"


@dataclass(frozen=True)
class BootstrapOutcome:
    state: RuntimeState
    recovery: dict[str, Any] | None = None
    message: str | None = None
    corrupt_file: str | None = None


def validate_data_dir(config: AppConfig) -> None:
    """Create the data directory and verify it is writable."""
    try:
        config.data_dir.mkdir(parents=True, exist_ok=True)
        probe = config.data_dir / f".write-test-{uuid.uuid4().hex}"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
    except OSError as exc:
        raise DataDirNotWritableError(f"数据目录不可写: {exc}") from exc


def alembic_config(db_path: Path) -> Config:
    config = Config()
    config.set_main_option("script_location", str(ALEMBIC_DIR))
    config.set_main_option("sqlalchemy.url", sqlite_url(db_path))
    return config


def get_head_revision() -> str:
    script = ScriptDirectory.from_config(alembic_config(Path("unused.db")))
    head = script.get_current_head()
    if head is None:
        raise MigrationError("未找到数据库迁移脚本")
    return str(head)


def is_known_revision(revision: str) -> bool:
    script = ScriptDirectory.from_config(alembic_config(Path("unused.db")))
    try:
        script.get_revision(revision)
    except CommandError:
        return False
    return True


def get_schema_version(db_path: Path) -> str | None:
    if not db_path.exists():
        return None
    connection: sqlite3.Connection | None = None
    try:
        connection = sqlite3.connect(str(db_path))
        table = connection.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='alembic_version'"
        ).fetchone()
        if table is None:
            return None
        row = connection.execute("SELECT version_num FROM alembic_version").fetchone()
        return str(row[0]) if row else None
    except sqlite3.Error:
        return None
    finally:
        if connection is not None:
            connection.close()


def run_migrations(db_path: Path) -> None:
    """Run Alembic migrations to head on the given database file."""
    config = alembic_config(db_path)
    command.upgrade(config, "head")


def seed_default_settings(db_path: Path, clock: Clock) -> None:
    """Insert missing default settings without overwriting user values."""
    connection: sqlite3.Connection | None = None
    try:
        connection = sqlite3.connect(str(db_path))
        timestamp = format_utc(clock.now())
        for key, value in encoded_default_settings().items():
            connection.execute(
                "INSERT OR IGNORE INTO app_settings(key, value, updated_at) VALUES (?, ?, ?)",
                (key, value, timestamp),
            )
        connection.commit()
    finally:
        if connection is not None:
            connection.close()


def _log_info(logger: logging.Logger, event: str, message: str) -> None:
    logger.info(message, extra={"event": event, "fields": {"result": "success"}})


def _log_error(logger: logging.Logger, event: str, message: str) -> None:
    logger.error(message, extra={"event": event, "fields": {"result": "failed"}})


def bootstrap_database(
    config: AppConfig,
    clock: Clock,
    logger: logging.Logger | None = None,
) -> BootstrapOutcome:
    """Prepare the database for serving, recovering from corrupt files if possible."""
    log = logger or logging.getLogger("tokenquota.db")
    validate_data_dir(config)
    db_path = config.db_path
    recovery: dict[str, Any] | None = None
    corrupt_file: str | None = None

    if db_path.exists():
        ok, detail = quick_check(db_path)
        if not ok:
            _log_error(log, "db_integrity_failed", f"数据库完整性检查失败: {detail}")
            corrupt_path = rename_corrupt_database(db_path, clock)
            corrupt_file = corrupt_path.name
            backup = find_latest_valid_backup(config.backup_dir)
            if backup is None:
                return BootstrapOutcome(
                    state=RuntimeState.REPAIR_REQUIRED,
                    message="数据库损坏且没有可用备份，请选择新建空库或退出",
                    corrupt_file=corrupt_file,
                )
            restore_backup(backup, db_path)
            recovery = make_recovery_info(backup, clock)
            _log_info(log, "db_restored", "已从最近有效备份恢复数据库")

    current = get_schema_version(db_path) if db_path.exists() else None
    head = get_head_revision()

    if current is not None and not is_known_revision(current):
        return BootstrapOutcome(
            state=RuntimeState.INCOMPATIBLE,
            message="数据库版本高于当前应用支持的版本，请升级 TokenQuota",
        )

    if current is None:
        try:
            db_path.parent.mkdir(parents=True, exist_ok=True)
            run_migrations(db_path)
            seed_default_settings(db_path, clock)
        except Exception as exc:  # noqa: BLE001 - wrap migration failure
            _log_error(log, "db_migration_failed", f"数据库初始化迁移失败: {exc}")
            raise MigrationError(f"数据库初始化迁移失败: {exc}") from exc
        _log_info(log, "db_created", "已创建并初始化数据库")
    elif current != head:
        db_size = db_path.stat().st_size if db_path.exists() else 0
        ensure_disk_space(config.data_dir, max(db_size * 2, 8 * 1024 * 1024))
        backup_path = backup_database(db_path, config.backup_dir, clock, logger=log)
        try:
            run_migrations(db_path)
        except Exception as exc:  # noqa: BLE001 - restore backup on any failure
            _log_error(log, "db_migration_failed", f"数据库迁移失败，准备恢复备份: {exc}")
            try:
                restore_backup(backup_path, db_path)
            except Exception as restore_exc:  # noqa: BLE001
                _log_error(log, "db_restore_failed", f"迁移失败后恢复备份失败: {restore_exc}")
                raise MigrationError("数据库迁移失败，且恢复备份失败") from restore_exc
            raise MigrationError(f"数据库迁移失败，已恢复迁移前备份: {exc}") from exc
        seed_default_settings(db_path, clock)
        _log_info(log, "db_migrated", "数据库迁移完成")
    else:
        seed_default_settings(db_path, clock)

    return BootstrapOutcome(
        state=RuntimeState.OK,
        recovery=recovery,
        corrupt_file=corrupt_file,
    )


def create_empty_database(config: AppConfig, clock: Clock) -> None:
    """Create a brand-new empty database for the repair flow.

    Existing corrupt databases must already have been renamed by the bootstrap
    process; this function refuses to overwrite a non-empty live database.
    """
    validate_data_dir(config)
    if config.db_path.exists() and config.db_path.stat().st_size > 0:
        raise StorageError("当前数据库文件仍存在，不能直接新建空库")
    try:
        run_migrations(config.db_path)
        seed_default_settings(config.db_path, clock)
    except Exception as exc:  # noqa: BLE001
        raise MigrationError(f"新建空数据库失败: {exc}") from exc
