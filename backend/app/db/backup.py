"""SQLite integrity checks, online backups, recovery and corrupt-file handling."""

from __future__ import annotations

import logging
import os
import re
import shutil
import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.core.clock import Clock, format_utc
from app.core.errors import BackupError, StorageError

BACKUP_NAME_RE = re.compile(r"^tokenquota-(\d{8})-(\d{6})(?:-(\d+))?\.db$")
CORRUPT_SUFFIX_RE = re.compile(r"^tokenquota\.corrupt-(\d{8})-(\d{6})(?:-(\d+))?\.db$")


def quick_check(db_path: Path) -> tuple[bool, str]:
    """Run SQLite quick_check; return (ok, detail)."""
    if not db_path.exists():
        return False, "文件不存在"
    connection: sqlite3.Connection | None = None
    try:
        connection = sqlite3.connect(str(db_path))
        row = connection.execute("PRAGMA quick_check").fetchone()
        detail = str(row[0]) if row else "无结果"
    except sqlite3.Error as exc:
        return False, str(exc)
    finally:
        if connection is not None:
            connection.close()
    return detail == "ok", detail


def _backup_sort_key(path: Path) -> tuple[str, int]:
    match = BACKUP_NAME_RE.match(path.name)
    if not match:
        return ("", 0)
    date_part, time_part, suffix = match.groups()
    return (f"{date_part}{time_part}", int(suffix or "0"))


def list_backups(backup_dir: Path) -> list[Path]:
    """Return backup files newest first."""
    if not backup_dir.exists():
        return []
    files = [p for p in backup_dir.iterdir() if p.is_file() and BACKUP_NAME_RE.match(p.name)]
    return sorted(files, key=_backup_sort_key, reverse=True)


def prune_backups(backup_dir: Path, keep: int = 3) -> None:
    """Keep only the newest `keep` backups."""
    for old in list_backups(backup_dir)[keep:]:
        try:
            old.unlink()
        except OSError:
            pass


def next_backup_path(backup_dir: Path, clock: Clock) -> Path:
    """Allocate a backup filename without overwriting an existing one."""
    stamp = clock.now().astimezone(UTC).strftime("%Y%m%d-%H%M%S")
    candidate = backup_dir / f"tokenquota-{stamp}.db"
    index = 1
    while candidate.exists():
        candidate = backup_dir / f"tokenquota-{stamp}-{index}.db"
        index += 1
    return candidate


def backup_database(
    db_path: Path,
    backup_dir: Path,
    clock: Clock,
    *,
    keep: int = 3,
    logger: logging.Logger | None = None,
) -> Path:
    """Create a consistent online backup using the SQLite backup API."""
    if not db_path.exists():
        raise BackupError("数据库文件不存在，无法备份")
    backup_dir.mkdir(parents=True, exist_ok=True)
    target = next_backup_path(backup_dir, clock)
    temp = target.with_name(f"{target.name}.tmp")
    source_conn: sqlite3.Connection | None = None
    dest_conn: sqlite3.Connection | None = None
    try:
        source_conn = sqlite3.connect(str(db_path))
        dest_conn = sqlite3.connect(str(temp))
        source_conn.backup(dest_conn)
        dest_conn.commit()
        dest_conn.close()
        dest_conn = None
        ok, detail = quick_check(temp)
        if not ok:
            raise BackupError(f"备份完整性检查失败: {detail}")
        os.replace(temp, target)
    except (sqlite3.Error, OSError) as exc:
        raise BackupError(f"数据库备份失败: {exc}") from exc
    finally:
        if dest_conn is not None:
            dest_conn.close()
        if source_conn is not None:
            source_conn.close()
        if temp.exists():
            try:
                temp.unlink()
            except OSError:
                pass
    prune_backups(backup_dir, keep=keep)
    if logger is not None:
        logger.info(
            "数据库备份完成",
            extra={"event": "db_backup", "fields": {"result": "success"}},
        )
    return target


def restore_backup(backup_path: Path, db_path: Path) -> None:
    """Restore a backup atomically into the live database path."""
    ok, detail = quick_check(backup_path)
    if not ok:
        raise StorageError(f"备份文件无效: {detail}")
    db_path.parent.mkdir(parents=True, exist_ok=True)
    temp = db_path.with_name(f"{db_path.name}.restore-tmp")
    source_conn: sqlite3.Connection | None = None
    dest_conn: sqlite3.Connection | None = None
    try:
        source_conn = sqlite3.connect(str(backup_path))
        dest_conn = sqlite3.connect(str(temp))
        source_conn.backup(dest_conn)
        dest_conn.commit()
        dest_conn.close()
        dest_conn = None
        source_conn.close()
        source_conn = None
        for suffix in ("-wal", "-shm"):
            sidecar = db_path.with_name(db_path.name + suffix)
            if sidecar.exists():
                sidecar.unlink()
        os.replace(temp, db_path)
    except (sqlite3.Error, OSError) as exc:
        raise StorageError(f"从备份恢复数据库失败: {exc}") from exc
    finally:
        if dest_conn is not None:
            dest_conn.close()
        if source_conn is not None:
            source_conn.close()
        if temp.exists():
            try:
                temp.unlink()
            except OSError:
                pass


def find_latest_valid_backup(backup_dir: Path) -> Path | None:
    """Return the newest backup that passes quick_check, if any."""
    for candidate in list_backups(backup_dir):
        ok, _ = quick_check(candidate)
        if ok:
            return candidate
    return None


def rename_corrupt_database(db_path: Path, clock: Clock) -> Path:
    """Rename a corrupt database (and its WAL sidecars) without deleting it."""
    stamp = clock.now().astimezone(UTC).strftime("%Y%m%d-%H%M%S")
    target = db_path.with_name(f"tokenquota.corrupt-{stamp}.db")
    index = 1
    while target.exists():
        target = db_path.with_name(f"tokenquota.corrupt-{stamp}-{index}.db")
        index += 1
    try:
        os.replace(db_path, target)
        for suffix in ("-wal", "-shm"):
            sidecar = db_path.with_name(db_path.name + suffix)
            if sidecar.exists():
                os.replace(sidecar, target.with_name(target.name + suffix))
    except OSError as exc:
        raise StorageError(f"保留损坏数据库文件失败: {exc}") from exc
    return target


def make_recovery_info(backup_path: Path, clock: Clock) -> dict[str, Any]:
    """Build the recovery notice returned by system/info after a restore."""
    try:
        backup_created_at = datetime.fromtimestamp(backup_path.stat().st_mtime, UTC)
    except OSError:
        backup_created_at = clock.now().astimezone(UTC)
    created_text = format_utc(backup_created_at)
    return {
        "type": "restored_from_backup",
        "backup_file": backup_path.name,
        "backup_created_at": created_text,
        "data_gap_possible": True,
        "message": f"已从 {created_text} 的备份恢复，备份之后的数据可能缺失",
    }


def ensure_disk_space(path: Path, required_bytes: int) -> None:
    """Raise if the filesystem hosting path has less free space than required."""
    usage = shutil.disk_usage(path)
    if usage.free < required_bytes:
        raise StorageError("磁盘空间不足，无法完成备份或迁移", code=13006, http_status=507)
