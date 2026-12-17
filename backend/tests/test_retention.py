"""90-day snapshot cleanup tests."""

from __future__ import annotations

from pathlib import Path

from sqlalchemy import func, select

from app.core.config import AppConfig
from app.db.bootstrap import bootstrap_database
from app.db.engine import Database
from app.models.balance_detail import BalanceDetail
from app.models.balance_snapshot import BalanceSnapshot
from app.services.retention import RetentionService
from tests.fakes import FakeClock
from tests.helpers import seed_account, seed_snapshot


def test_cleanup_deletes_expired_but_keeps_latest_per_account(tmp_path: Path) -> None:
    clock = FakeClock()
    config = AppConfig(env="test", session_token="token", data_dir=tmp_path / "data")
    bootstrap_database(config, clock)
    database = Database(config.db_path)
    try:
        seed_account(database, "acc_ret")
        seed_account(database, "acc_old_only")
        seed_snapshot(database, "acc_ret", "2026-09-01T08:00:00Z", [("CNY", "1.00", "0", "1")])
        seed_snapshot(database, "acc_ret", "2026-09-02T08:00:00Z", [("CNY", "2.00", "0", "2")])
        recent_id = seed_snapshot(
            database, "acc_ret", "2026-12-01T08:00:00Z", [("CNY", "3.00", "0", "3")]
        )
        old_only_id = seed_snapshot(
            database, "acc_old_only", "2026-01-01T08:00:00Z", [("CNY", "4.00", "0", "4")]
        )

        service = RetentionService(database, clock, batch_size=1)
        deleted = service.cleanup_expired_snapshots()
        assert deleted == 2

        with database.session() as session:
            remaining_ids = set(session.scalars(select(BalanceSnapshot.id)).all())
            assert remaining_ids == {recent_id, old_only_id}
            assert session.scalar(select(func.count()).select_from(BalanceDetail)) == 2
    finally:
        database.dispose()
