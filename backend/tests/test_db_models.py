"""ORM models, PRAGMAs, constraints and repository tests."""

from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError

from app.core.clock import format_utc
from app.core.config import AppConfig
from app.db.bootstrap import bootstrap_database
from app.db.engine import Database
from app.models import (
    Account,
    AppSetting,
    BalanceDetail,
    BalanceSnapshot,
    NotificationState,
    QueryStatus,
)
from app.models import Base as ModelsBase
from app.repositories.accounts import AccountRepository, QueryStatusRepository
from app.repositories.notifications import NotificationStateRepository
from app.repositories.settings import SettingsRepository
from app.repositories.snapshots import SnapshotRepository
from tests.fakes import FakeClock


def _make_account(account_id: str = "acc_1", created_at: str = "2026-12-15T08:00:00Z") -> Account:
    suffix = account_id.replace("_", "")
    digest = (suffix * 64)[:64]
    return Account(
        id=account_id,
        platform="deepseek",
        name=f"账号 {account_id}",
        api_key_cipher="cipher",
        api_key_last4="1234",
        api_key_hash=digest,
        credential_status="normal",
        enabled=1,
        created_at=created_at,
        updated_at=created_at,
        key_updated_at=None,
    )


@pytest.fixture
def db(test_config: AppConfig, fake_clock: FakeClock) -> Database:
    outcome = bootstrap_database(test_config, fake_clock)
    assert outcome.state.value == "ok"
    database = Database(test_config.db_path)
    yield database
    database.dispose()


def test_schema_tables_and_pragmas(db: Database) -> None:
    with db.engine.connect() as connection:
        tables = {
            row[0]
            for row in connection.exec_driver_sql(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
        assert {
            "accounts",
            "query_statuses",
            "balance_snapshots",
            "balance_details",
            "app_settings",
            "notification_states",
            "alembic_version",
        }.issubset(tables)
        indexes = {
            row[0]
            for row in connection.exec_driver_sql(
                "SELECT name FROM sqlite_master WHERE type='index'"
            )
        }
        assert {
            "ix_accounts_created_at",
            "ix_accounts_enabled",
            "ix_query_statuses_next_refresh",
            "ix_snapshots_account_fetched",
            "ix_snapshots_fetched_at",
        }.issubset(indexes)
        assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
        assert str(connection.exec_driver_sql("PRAGMA journal_mode").scalar()).lower() == "wal"
        assert connection.exec_driver_sql("PRAGMA busy_timeout").scalar() == 5000


def test_unique_key_and_check_constraints(db: Database) -> None:
    with db.transaction() as session:
        session.add(_make_account("acc_1"))
    with pytest.raises(IntegrityError):
        with db.transaction() as session:
            session.add(_make_account("acc_2"))
            account = session.get(Account, "acc_2")
            assert account is not None
            account.api_key_hash = _make_account("acc_1").api_key_hash

    with pytest.raises(IntegrityError):
        with db.transaction() as session:
            session.add(_make_account("acc_bad"))
            account = session.get(Account, "acc_bad")
            assert account is not None
            account.enabled = 2


def test_cascade_delete(db: Database) -> None:
    with db.transaction() as session:
        session.add(_make_account("acc_cascade"))
        session.add(
            QueryStatus(
                account_id="acc_cascade",
                last_query_status="SUCCESS",
                consecutive_failures=0,
                updated_at="2026-12-15T08:00:00Z",
            )
        )
        snapshot = BalanceSnapshot(
            account_id="acc_cascade",
            fetched_at="2026-12-15T08:00:00Z",
            trigger_source="manual_single",
            is_available=1,
            created_at="2026-12-15T08:00:00Z",
        )
        session.add(snapshot)
        session.flush()
        session.add(
            BalanceDetail(
                snapshot_id=snapshot.id,
                currency="CNY",
                total_balance="10.00",
                granted_balance="1.00",
                topped_up_balance="9.00",
                sort_order=0,
            )
        )
        session.add(
            NotificationState(
                account_id="acc_cascade",
                notification_type="low_balance",
                scope="CNY",
                armed=0,
                updated_at="2026-12-15T08:00:00Z",
            )
        )

    with db.transaction() as session:
        session.execute(delete(Account).where(Account.id == "acc_cascade"))

    with db.session() as session:
        assert session.scalar(select(func.count()).select_from(Account)) == 0
        assert session.scalar(select(func.count()).select_from(QueryStatus)) == 0
        assert session.scalar(select(func.count()).select_from(BalanceSnapshot)) == 0
        assert session.scalar(select(func.count()).select_from(BalanceDetail)) == 0
        assert session.scalar(select(func.count()).select_from(NotificationState)) == 0


def test_repositories_roundtrip(db: Database) -> None:
    with db.transaction() as session:
        settings = SettingsRepository(session)
        settings.upsert("theme", '"system"', "2026-12-15T08:00:00Z")
        settings.upsert("refresh_interval_minutes", "30", "2026-12-15T08:00:00Z")
        assert settings.get("theme") == '"system"'
        assert settings.get_all()["refresh_interval_minutes"] == "30"

        accounts = AccountRepository(session)
        accounts.add(_make_account("acc_old", "2026-12-10T08:00:00Z"))
        accounts.add(_make_account("acc_new", "2026-12-15T08:00:00Z"))
        QueryStatusRepository(session).add(
            QueryStatus(
                account_id="acc_new",
                last_query_status="UNKNOWN",
                consecutive_failures=0,
                updated_at="2026-12-15T08:00:00Z",
            )
        )
        session.flush()
        assert accounts.count() == 2
        assert [a.id for a in accounts.list_all()] == ["acc_new", "acc_old"]
        assert accounts.get_by_id("acc_new") is not None
        assert QueryStatusRepository(session).get("acc_new") is not None

        snapshots = SnapshotRepository(session)
        first = BalanceSnapshot(
            account_id="acc_new",
            fetched_at="2026-12-15T07:00:00Z",
            trigger_source="scheduled",
            is_available=1,
            created_at="2026-12-15T07:00:00Z",
        )
        snapshots.add(first)
        session.flush()
        snapshots.add_detail(
            BalanceDetail(
                snapshot_id=first.id,
                currency="CNY",
                total_balance="10.00",
                granted_balance="1.00",
                topped_up_balance="9.00",
                sort_order=1,
            )
        )
        snapshots.add_detail(
            BalanceDetail(
                snapshot_id=first.id,
                currency="USD",
                total_balance="1.00",
                granted_balance="0.00",
                topped_up_balance="1.00",
                sort_order=0,
            )
        )
        second = BalanceSnapshot(
            account_id="acc_new",
            fetched_at="2026-12-15T08:00:00Z",
            trigger_source="manual_single",
            is_available=0,
            created_at="2026-12-15T08:00:00Z",
        )
        snapshots.add(second)
        session.flush()
        latest = snapshots.get_latest_with_details("acc_new")
        assert latest is not None
        snap, details = latest
        assert snap.id == second.id
        assert snap.is_available == 0

        first_details = snapshots.get_details(first.id)
        assert [d.currency for d in first_details] == ["USD", "CNY"]

        notifications = NotificationStateRepository(session)
        state = NotificationState(
            account_id="acc_new",
            notification_type="query_failure",
            scope="AUTH_INVALID",
            armed=0,
            updated_at="2026-12-15T08:00:00Z",
        )
        notifications.add(state)
        session.flush()
        loaded = notifications.get("acc_new", "query_failure", "AUTH_INVALID")
        assert loaded is not None and loaded.armed == 0
        assert notifications.list_for_account("acc_new")


def test_transaction_rolls_back_on_error(db: Database) -> None:
    with pytest.raises(RuntimeError):
        with db.transaction() as session:
            session.add(
                AppSetting(
                    key="rollback_test",
                    value='"dark"',
                    updated_at=format_utc(FakeClock().now()),
                )
            )
            raise RuntimeError("stop")

    with db.session() as session:
        assert session.get(AppSetting, "rollback_test") is None


def test_database_creates_parent_and_wal_switch(tmp_path: Path) -> None:
    database = Database(tmp_path / "tokenquota.db")
    try:
        ModelsBase.metadata.create_all(database.engine)
        with database.transaction() as session:
            session.add(
                AppSetting(key="k", value='"v"', updated_at="2026-12-15T08:00:00Z")
            )
        with database.session() as session:
            assert session.get(AppSetting, "k") is not None
    finally:
        database.dispose()
