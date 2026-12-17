"""Database bootstrap, migration, backup and recovery tests."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from app.core.config import AppConfig
from app.core.errors import BackupError, MigrationError, StorageError
from app.core.runtime import RuntimeState
from app.db import bootstrap as bootstrap_module
from app.db.backup import (
    backup_database,
    ensure_disk_space,
    find_latest_valid_backup,
    list_backups,
    quick_check,
    restore_backup,
)
from app.db.bootstrap import (
    bootstrap_database,
    create_empty_database,
    get_head_revision,
    get_schema_version,
)
from tests.fakes import FakeClock


def _config(tmp_path: Path, name: str = "data") -> AppConfig:
    return AppConfig(env="test", session_token="token", data_dir=tmp_path / name)


def test_new_database_is_migrated(tmp_path: Path) -> None:
    config = _config(tmp_path)
    clock = FakeClock()

    outcome = bootstrap_database(config, clock)

    assert outcome.state == RuntimeState.OK
    assert config.db_path.exists()
    assert get_schema_version(config.db_path) == get_head_revision()
    ok, detail = quick_check(config.db_path)
    assert ok and detail == "ok"
    connection = sqlite3.connect(str(config.db_path))
    try:
        count = connection.execute("SELECT COUNT(*) FROM app_settings").fetchone()[0]
        theme = connection.execute("SELECT value FROM app_settings WHERE key='theme'").fetchone()[0]
    finally:
        connection.close()
    assert count == 20
    assert theme == '"system"'


def test_unknown_newer_schema_is_incompatible(tmp_path: Path) -> None:
    config = _config(tmp_path)
    config.data_dir.mkdir(parents=True)
    connection = sqlite3.connect(str(config.db_path))
    try:
        connection.execute("CREATE TABLE alembic_version (version_num VARCHAR(32) PRIMARY KEY)")
        connection.execute("INSERT INTO alembic_version VALUES ('9999_future')")
        connection.commit()
    finally:
        connection.close()

    outcome = bootstrap_database(config, FakeClock())

    assert outcome.state == RuntimeState.INCOMPATIBLE
    assert get_schema_version(config.db_path) == "9999_future"


def test_corrupt_database_restores_latest_valid_backup(tmp_path: Path) -> None:
    config = _config(tmp_path)
    clock = FakeClock()
    assert bootstrap_database(config, clock).state == RuntimeState.OK
    backup = backup_database(config.db_path, config.backup_dir, clock)

    for suffix in ("-wal", "-shm"):
        sidecar = config.db_path.with_name(config.db_path.name + suffix)
        if sidecar.exists():
            sidecar.unlink()
    config.db_path.write_bytes(b"this is not a sqlite database")

    clock.advance(60)
    outcome = bootstrap_database(config, clock)

    assert outcome.state == RuntimeState.OK
    assert outcome.recovery is not None
    assert outcome.recovery["type"] == "restored_from_backup"
    assert outcome.recovery["backup_file"] == backup.name
    assert outcome.recovery["data_gap_possible"] is True
    assert get_schema_version(config.db_path) == get_head_revision()
    assert quick_check(config.db_path)[0] is True
    corrupt_files = list(config.data_dir.glob("tokenquota.corrupt-*.db"))
    assert len(corrupt_files) == 1


def test_corrupt_database_without_backup_requires_repair(tmp_path: Path) -> None:
    config = _config(tmp_path)
    config.data_dir.mkdir(parents=True)
    config.db_path.write_bytes(b"corrupt database bytes")

    outcome = bootstrap_database(config, FakeClock())

    assert outcome.state == RuntimeState.REPAIR_REQUIRED
    assert not config.db_path.exists()
    assert list(config.data_dir.glob("tokenquota.corrupt-*.db"))

    create_empty_database(config, FakeClock())

    assert config.db_path.exists()
    assert get_schema_version(config.db_path) == get_head_revision()


def test_create_empty_database_refuses_existing_data(tmp_path: Path) -> None:
    config = _config(tmp_path)
    bootstrap_database(config, FakeClock())

    with pytest.raises(StorageError):
        create_empty_database(config, FakeClock())


def test_backup_retention_keeps_three_newest(tmp_path: Path) -> None:
    config = _config(tmp_path)
    clock = FakeClock()
    bootstrap_database(config, clock)

    for _ in range(4):
        backup_database(config.db_path, config.backup_dir, clock)
        clock.advance(1)

    backups = list_backups(config.backup_dir)
    assert len(backups) == 3
    assert backups[0].name > backups[-1].name
    assert all(quick_check(path)[0] for path in backups)
    assert find_latest_valid_backup(config.backup_dir) == backups[0]


def test_backup_and_restore_errors(tmp_path: Path) -> None:
    config = _config(tmp_path)
    clock = FakeClock()

    with pytest.raises(BackupError):
        backup_database(config.db_path, config.backup_dir, clock)

    invalid_backup = config.backup_dir / "tokenquota-20261215-080000.db"
    invalid_backup.parent.mkdir(parents=True, exist_ok=True)
    invalid_backup.write_bytes(b"not a database")
    with pytest.raises(StorageError):
        restore_backup(invalid_backup, config.db_path)


def test_ensure_disk_space_raises_when_insufficient(tmp_path: Path) -> None:
    with pytest.raises(StorageError) as exc_info:
        ensure_disk_space(tmp_path, 10**18)
    assert exc_info.value.code == 13006
    assert exc_info.value.http_status == 507


def test_migration_failure_restores_backup(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    config = _config(tmp_path)
    clock = FakeClock()
    bootstrap_database(config, clock)
    original_version = get_schema_version(config.db_path)

    def broken_upgrade(db_path: Path) -> None:
        raise RuntimeError("migration boom")

    monkeypatch.setattr(bootstrap_module, "get_head_revision", lambda: "0002_future")
    monkeypatch.setattr(bootstrap_module, "run_migrations", broken_upgrade)

    with pytest.raises(MigrationError):
        bootstrap_database(config, clock)

    assert get_schema_version(config.db_path) == original_version
    assert quick_check(config.db_path)[0] is True
    assert len(list_backups(config.backup_dir)) == 1
