"""Snapshot retention cleanup (90 days, keep newest per account)."""

from __future__ import annotations

import logging
from datetime import timedelta

from sqlalchemy import delete, select

from app.core.clock import Clock, format_utc
from app.db.engine import Database
from app.models.account import Account
from app.models.balance_snapshot import BalanceSnapshot
from app.models.quota import QuotaSnapshot
from app.repositories.quota import QuotaRepository
from app.repositories.snapshots import SnapshotRepository

logger = logging.getLogger("tokenquota.retention")

RETENTION_DAYS = 90
BATCH_SIZE = 500


class RetentionService:
    def __init__(self, database: Database, clock: Clock, *, batch_size: int = BATCH_SIZE) -> None:
        self._database = database
        self._clock = clock
        self._batch_size = batch_size

    def cleanup_expired_snapshots(self) -> int:
        cutoff = format_utc(self._clock.now() - timedelta(days=RETENTION_DAYS))
        deleted_total = 0
        quota_deleted = 0
        with self._database.session() as session:
            account_ids = list(session.scalars(select(Account.id)).all())
            keep_ids: set[int] = set()
            quota_keep_ids: set[int] = set()
            snapshot_repo = SnapshotRepository(session)
            quota_repo = QuotaRepository(session)
            for account_id in account_ids:
                latest = snapshot_repo.get_latest(account_id)
                if latest is not None:
                    keep_ids.add(latest.id)
                latest_quota = quota_repo.get_latest(account_id)
                if latest_quota is not None:
                    quota_keep_ids.add(latest_quota.id)
        while True:
            with self._database.transaction() as session:
                statement = (
                    select(BalanceSnapshot.id)
                    .where(BalanceSnapshot.fetched_at < cutoff)
                    .order_by(BalanceSnapshot.fetched_at.asc(), BalanceSnapshot.id.asc())
                    .limit(self._batch_size)
                )
                if keep_ids:
                    statement = statement.where(BalanceSnapshot.id.not_in(keep_ids))
                expired_ids = list(session.scalars(statement).all())
                if not expired_ids:
                    break
                session.execute(
                    delete(BalanceSnapshot).where(BalanceSnapshot.id.in_(expired_ids))
                )
                deleted_total += len(expired_ids)
        while True:
            with self._database.transaction() as session:
                statement = (
                    select(QuotaSnapshot.id)
                    .where(QuotaSnapshot.fetched_at < cutoff)
                    .order_by(QuotaSnapshot.fetched_at.asc(), QuotaSnapshot.id.asc())
                    .limit(self._batch_size)
                )
                if quota_keep_ids:
                    statement = statement.where(QuotaSnapshot.id.not_in(quota_keep_ids))
                expired_quota_ids = list(session.scalars(statement).all())
                if not expired_quota_ids:
                    break
                session.execute(
                    delete(QuotaSnapshot).where(QuotaSnapshot.id.in_(expired_quota_ids))
                )
                quota_deleted += len(expired_quota_ids)
        deleted_total += quota_deleted
        if deleted_total:
            logger.info(
                "过期余额快照清理完成",
                extra={
                    "event": "snapshot_cleanup",
                    "fields": {"result": "success"},
                },
            )
        return deleted_total
