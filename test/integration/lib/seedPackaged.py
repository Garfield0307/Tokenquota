"""Seed a temporary database for packaged-app smoke tests.

Only writes inside the explicit --data-dir path; never touches the real
%LOCALAPPDATA%\\TokenQuota directory. Uses a dummy API Key encrypted with the
current user's DPAPI, matching production credential storage.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", required=True)
    parser.add_argument("--account-id", default="acc_PKGSMOKE0001")
    parser.add_argument("--name", default="打包测试账号")
    parser.add_argument("--api-key", default="sk-packaged-smoke-dummy")
    args = parser.parse_args()

    from app.core.clock import SystemClock
    from app.core.config import AppConfig
    from app.core.dpapi import DpapiCryptoProvider, key_digest, key_last4
    from app.core.runtime import RuntimeState
    from app.db.bootstrap import bootstrap_database

    data_dir = Path(args.data_dir)
    config = AppConfig(
        env="test",
        session_token="seed-packaged",
        data_dir=data_dir,
        app_version="0.3.0",
    )
    outcome = bootstrap_database(config, SystemClock())
    if outcome.state != RuntimeState.OK:
        raise SystemExit(f"初始化临时数据库失败: {outcome.state}")

    now = datetime.now(UTC)
    iso_format = "%Y-%m-%dT%H:%M:%SZ"
    timestamp = now.strftime(iso_format)
    next_refresh = (now + timedelta(minutes=30)).strftime(iso_format)
    cipher = DpapiCryptoProvider().encrypt(args.api_key)

    connection = sqlite3.connect(data_dir / "tokenquota.db")
    connection.execute("PRAGMA foreign_keys = ON")
    try:
        connection.execute(
            """
            INSERT INTO accounts (
                id, platform, name, api_key_cipher, api_key_last4, api_key_hash,
                credential_status, enabled, created_at, updated_at, key_updated_at
            ) VALUES (?, 'deepseek', ?, ?, ?, ?, 'normal', 1, ?, ?, NULL)
            """,
            (
                args.account_id,
                args.name,
                cipher,
                key_last4(args.api_key),
                key_digest(args.api_key),
                timestamp,
                timestamp,
            ),
        )
        connection.execute(
            """
            INSERT INTO query_statuses (
                account_id, last_started_at, last_finished_at, last_success_at,
                next_refresh_at, last_query_status, last_error_type,
                last_error_message, consecutive_failures, last_trigger_source,
                updated_at
            ) VALUES (?, ?, ?, ?, ?, 'SUCCESS', NULL, NULL, 0, 'startup', ?)
            """,
            (args.account_id, timestamp, timestamp, timestamp, next_refresh, timestamp),
        )
        for index in range(8):
            fetched = (now - timedelta(hours=7 - index)).strftime(iso_format)
            cursor = connection.execute(
                """
                INSERT INTO balance_snapshots (
                    account_id, fetched_at, trigger_source, is_available, created_at
                ) VALUES (?, ?, 'scheduled', 1, ?)
                """,
                (args.account_id, fetched, fetched),
            )
            snapshot_id = cursor.lastrowid
            total = f"{80 + 10 * index:.2f}"
            connection.execute(
                """
                INSERT INTO balance_details (
                    snapshot_id, currency, total_balance, granted_balance,
                    topped_up_balance, sort_order
                ) VALUES (?, 'CNY', ?, '5.00', ?, 0)
                """,
                (snapshot_id, total, f"{max(80 + 10 * index - 5, 0):.2f}"),
            )
        connection.commit()
    finally:
        connection.close()

    print(json.dumps({"account_id": args.account_id, "snapshots": 8}, ensure_ascii=False))


if __name__ == "__main__":
    main()
