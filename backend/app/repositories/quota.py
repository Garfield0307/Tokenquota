"""Quota snapshot and window repositories."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.quota import QuotaSnapshot, QuotaWindow


class QuotaRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get_latest(self, account_id: str) -> QuotaSnapshot | None:
        statement = (
            select(QuotaSnapshot)
            .where(QuotaSnapshot.account_id == account_id)
            .order_by(QuotaSnapshot.fetched_at.desc(), QuotaSnapshot.id.desc())
            .limit(1)
        )
        return self._session.scalars(statement).first()

    def get_windows(self, snapshot_id: int) -> list[QuotaWindow]:
        statement = (
            select(QuotaWindow)
            .where(QuotaWindow.snapshot_id == snapshot_id)
            .order_by(QuotaWindow.sort_order.asc(), QuotaWindow.id.asc())
        )
        return list(self._session.scalars(statement).all())

    def get_latest_with_windows(
        self,
        account_id: str,
    ) -> tuple[QuotaSnapshot, list[QuotaWindow]] | None:
        snapshot = self.get_latest(account_id)
        if snapshot is None:
            return None
        return snapshot, self.get_windows(snapshot.id)

    def add(self, snapshot: QuotaSnapshot) -> None:
        self._session.add(snapshot)

    def add_window(self, window: QuotaWindow) -> None:
        self._session.add(window)
