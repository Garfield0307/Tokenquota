"""Database seeding helpers for API/service tests."""

from __future__ import annotations

from typing import Any

from app.core.clock import format_utc
from app.core.dpapi import key_digest, key_last4
from app.db.engine import Database
from app.models.account import Account
from app.models.balance_detail import BalanceDetail
from app.models.balance_snapshot import BalanceSnapshot
from app.models.query_status import QueryStatus
from tests.fakes import FakeClock, FakeCryptoProvider


def seed_account(
    database: Database,
    account_id: str = "acc_test0001",
    *,
    name: str = "测试账号",
    api_key: str | None = None,
    enabled: int = 1,
    credential_status: str = "normal",
    created_at: str = "2026-12-10T08:00:00Z",
    cipher_override: str | None = None,
    platform: str = "deepseek",
    data_mode: str = "balance",
) -> str:
    crypto = FakeCryptoProvider()
    api_key = api_key or f"sk-test-{account_id}-1234"
    cipher = cipher_override or crypto.encrypt(api_key)
    now = format_utc(FakeClock().now())
    with database.transaction() as session:
        if session.get(Account, account_id) is None:
            session.add(
                Account(
                    id=account_id,
                    platform=platform,
                    data_mode=data_mode,
                    name=name,
                    api_key_cipher=cipher,
                    api_key_last4=key_last4(api_key) if len(api_key) >= 8 else "",
                    api_key_hash=key_digest(api_key),
                    credential_status=credential_status,
                    enabled=enabled,
                    created_at=created_at,
                    updated_at=created_at,
                    key_updated_at=created_at,
                )
            )
            if session.get(QueryStatus, account_id) is None:
                session.add(
                    QueryStatus(
                        account_id=account_id,
                        last_query_status="UNKNOWN",
                        consecutive_failures=0,
                        next_refresh_at="2026-12-16T00:00:00Z",
                        updated_at=now,
                    )
                )
    return account_id


def seed_snapshot(
    database: Database,
    account_id: str,
    fetched_at: str,
    balances: list[tuple[str, str, str, str]],
    *,
    is_available: int = 1,
    trigger_source: str = "scheduled",
) -> int:
    with database.transaction() as session:
        snapshot = BalanceSnapshot(
            account_id=account_id,
            fetched_at=fetched_at,
            trigger_source=trigger_source,
            is_available=is_available,
            created_at=fetched_at,
        )
        session.add(snapshot)
        session.flush()
        for index, (currency, total, granted, topped_up) in enumerate(balances):
            session.add(
                BalanceDetail(
                    snapshot_id=snapshot.id,
                    currency=currency,
                    total_balance=total,
                    granted_balance=granted,
                    topped_up_balance=topped_up,
                    sort_order=index,
                )
            )
        snapshot_id = snapshot.id
    return snapshot_id


def seed_quota_snapshot(
    database: Database,
    account_id: str,
    fetched_at: str,
    windows: list[tuple[str, str, str, str | None]],
    *,
    plan_name: str = "MiniMax M Plan",
    plan_level: str | None = "pro",
    status: str = "active",
    trigger_source: str = "scheduled",
) -> int:
    """Seed a quota snapshot. windows items: (key, label, used_percent, reset_at)."""
    from app.models.quota import QuotaSnapshot, QuotaWindow

    with database.transaction() as session:
        snapshot = QuotaSnapshot(
            account_id=account_id,
            fetched_at=fetched_at,
            trigger_source=trigger_source,
            plan_name=plan_name,
            plan_level=plan_level,
            status=status,
            created_at=fetched_at,
        )
        session.add(snapshot)
        session.flush()
        for index, (key, label, used_percent, reset_at) in enumerate(windows):
            session.add(
                QuotaWindow(
                    snapshot_id=snapshot.id,
                    window_key=key,
                    window_label=label,
                    unit="percent",
                    used_percent=used_percent,
                    status="normal",
                    reset_at=reset_at,
                    sort_order=index,
                )
            )
        snapshot_id = snapshot.id
    return snapshot_id


def update_query_status(database: Database, account_id: str, **fields: Any) -> None:
    with database.transaction() as session:
        status = session.get(QueryStatus, account_id)
        if status is None:
            raise AssertionError("query status not found")
        for key, value in fields.items():
            setattr(status, key, value)
