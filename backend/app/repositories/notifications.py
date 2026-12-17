"""Notification state repository."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.notification_state import NotificationState


class NotificationStateRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get(self, account_id: str, notification_type: str, scope: str) -> NotificationState | None:
        statement = select(NotificationState).where(
            NotificationState.account_id == account_id,
            NotificationState.notification_type == notification_type,
            NotificationState.scope == scope,
        )
        return self._session.scalars(statement).first()

    def list_for_account(self, account_id: str) -> list[NotificationState]:
        statement = (
            select(NotificationState)
            .where(NotificationState.account_id == account_id)
            .order_by(NotificationState.notification_type, NotificationState.scope)
        )
        return list(self._session.scalars(statement).all())

    def add(self, state: NotificationState) -> None:
        self._session.add(state)
