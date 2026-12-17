"""Balance snapshot repositories."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.balance_detail import BalanceDetail
from app.models.balance_snapshot import BalanceSnapshot


class SnapshotRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get_latest(self, account_id: str) -> BalanceSnapshot | None:
        statement = (
            select(BalanceSnapshot)
            .where(BalanceSnapshot.account_id == account_id)
            .order_by(BalanceSnapshot.fetched_at.desc(), BalanceSnapshot.id.desc())
            .limit(1)
        )
        return self._session.scalars(statement).first()

    def get_details(self, snapshot_id: int) -> list[BalanceDetail]:
        statement = (
            select(BalanceDetail)
            .where(BalanceDetail.snapshot_id == snapshot_id)
            .order_by(BalanceDetail.sort_order.asc(), BalanceDetail.id.asc())
        )
        return list(self._session.scalars(statement).all())

    def get_latest_with_details(
        self, account_id: str
    ) -> tuple[BalanceSnapshot, list[BalanceDetail]] | None:
        snapshot = self.get_latest(account_id)
        if snapshot is None:
            return None
        return snapshot, self.get_details(snapshot.id)

    def add(self, snapshot: BalanceSnapshot) -> None:
        self._session.add(snapshot)

    def add_detail(self, detail: BalanceDetail) -> None:
        self._session.add(detail)
