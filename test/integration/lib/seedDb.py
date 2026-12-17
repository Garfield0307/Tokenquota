"""Temporary integration-database helper.

Only operates on the data directory passed via --data-dir (never the real
%LOCALAPPDATA%\\TokenQuota directory).
"""

from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path


def _connect(data_dir: Path) -> sqlite3.Connection:
    data_dir.mkdir(parents=True, exist_ok=True)
    db_path = data_dir / "tokenquota.db"
    connection = sqlite3.connect(db_path)
    connection.execute("PRAGMA busy_timeout = 5000")
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def _snapshots(args: argparse.Namespace) -> None:
    connection = _connect(Path(args.data_dir))
    now = datetime.now(UTC)
    try:
        account = connection.execute(
            "SELECT id, created_at FROM accounts WHERE id = ?",
            (args.account_id,),
        ).fetchone()
        if account is not None:
            connection.execute("DELETE FROM balance_snapshots WHERE account_id = ?", (args.account_id,))
        currencies = args.currencies.split(",")
        for index in range(args.count):
            fetched = (now - timedelta(hours=(args.count - 1 - index) * args.hours_step)).strftime(
                "%Y-%m-%dT%H:%M:%SZ"
            )
            cursor = connection.execute(
                "INSERT INTO balance_snapshots (account_id, fetched_at, trigger_source, is_available, created_at) VALUES (?,?,?,?,?)",
                (args.account_id, fetched, "scheduled", 1, fetched),
            )
            snapshot_id = cursor.lastrowid
            for order, currency in enumerate(currencies):
                base = args.base + args.step_cny * index
                total = f"{base:.2f}"
                granted = "5.00"
                topped = f"{max(base - 5.0, 0):.2f}"
                connection.execute(
                    "INSERT INTO balance_details (snapshot_id, currency, total_balance, granted_balance, topped_up_balance, sort_order) VALUES (?,?,?,?,?,?)",
                    (snapshot_id, currency, total, granted, topped, order),
                )
        if account is not None:
            connection.execute(
                "UPDATE query_statuses SET last_query_status = 'SUCCESS', last_error_type = NULL, last_error_message = NULL WHERE account_id = ?",
                (args.account_id,),
            )
        connection.commit()
    finally:
        connection.close()
    print(json.dumps({"seeded": args.count}))


def _set_status(args: argparse.Namespace) -> None:
    connection = _connect(Path(args.data_dir))
    try:
        if args.next_refresh_at:
            connection.execute(
                "UPDATE query_statuses SET next_refresh_at = ? WHERE account_id = ?",
                (args.next_refresh_at, args.account_id),
            )
        if args.credential_status:
            connection.execute(
                "UPDATE accounts SET credential_status = ? WHERE id = ?",
                (args.credential_status, args.account_id),
            )
        if args.cipher_invalid:
            connection.execute(
                "UPDATE accounts SET api_key_cipher = ? WHERE id = ?",
                ("not-valid-base64-cipher", args.account_id),
            )
        connection.commit()
    finally:
        connection.close()
    print(json.dumps({"updated": args.account_id}))


def _backup_db(data_dir: Path) -> Path:
    backup_dir = data_dir / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    target = backup_dir / f"tokenquota-{datetime.now(UTC).strftime('%Y%m%d-%H%M%S')}.db"
    source = sqlite3.connect(data_dir / "tokenquota.db")
    destination = sqlite3.connect(target)
    try:
        source.backup(destination)
    finally:
        destination.close()
        source.close()
    return target


def _corrupt(args: argparse.Namespace) -> None:
    data_dir = Path(args.data_dir)
    if args.with_backup:
        backup = _backup_db(data_dir)
        print(json.dumps({"backup": backup.name}))
    else:
        print(json.dumps({"backup": None}))
    for suffix in ("-wal", "-shm"):
        path = data_dir / f"tokenquota.db{suffix}"
        if path.exists():
            path.unlink()
    (data_dir / "tokenquota.db").write_bytes(b"corrupt integration database bytes")


def _future(args: argparse.Namespace) -> None:
    connection = _connect(Path(args.data_dir))
    try:
        connection.execute("DELETE FROM alembic_version")
        connection.execute("INSERT INTO alembic_version (version_num) VALUES ('9999_future')")
        connection.commit()
    finally:
        connection.close()
    print(json.dumps({"schema": "9999_future"}))


def _counts(args: argparse.Namespace) -> None:
    connection = _connect(Path(args.data_dir))
    try:
        tables = [
            "accounts",
            "query_statuses",
            "balance_snapshots",
            "balance_details",
            "notification_states",
        ]
        counts: dict[str, int | None] = {}
        for table in tables:
            try:
                counts[table] = connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            except sqlite3.Error:
                counts[table] = None
        print(json.dumps(counts))
    finally:
        connection.close()


def _copy_file(args: argparse.Namespace) -> None:
    shutil.copyfile(args.source, args.target)
    print(json.dumps({"copied": True}))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", required=True)
    subparsers = parser.add_subparsers(dest="command", required=True)

    snapshots = subparsers.add_parser("snapshots")
    snapshots.add_argument("--account-id", required=True)
    snapshots.add_argument("--count", type=int, default=8)
    snapshots.add_argument("--hours-step", type=float, default=3)
    snapshots.add_argument("--currencies", default="CNY,USD")
    snapshots.add_argument("--base", type=float, default=80)
    snapshots.add_argument("--step-cny", type=float, default=10)
    snapshots.set_defaults(func=_snapshots)

    status = subparsers.add_parser("status")
    status.add_argument("--account-id", required=True)
    status.add_argument("--next-refresh-at")
    status.add_argument("--credential-status")
    status.add_argument("--cipher-invalid", action="store_true")
    status.set_defaults(func=_set_status)

    corrupt = subparsers.add_parser("corrupt")
    corrupt.add_argument("--with-backup", action="store_true")
    corrupt.set_defaults(func=_corrupt)

    future = subparsers.add_parser("future")
    future.set_defaults(func=_future)

    counts = subparsers.add_parser("counts")
    counts.set_defaults(func=_counts)

    copy = subparsers.add_parser("copy")
    copy.add_argument("--source", required=True)
    copy.add_argument("--target", required=True)
    copy.set_defaults(func=_copy_file)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
