"""Notification arming/cooldown state ORM model."""

from __future__ import annotations

from sqlalchemy import CheckConstraint, ForeignKey, Integer, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class NotificationState(Base):
    __tablename__ = "notification_states"
    __table_args__ = (
        UniqueConstraint(
            "account_id",
            "notification_type",
            "scope",
            name="uq_notification_states_account_type_scope",
        ),
        CheckConstraint(
            "notification_type IN "
            "('low_balance','balance_unavailable','query_failure','credential_error','quota_low')",
            name="ck_notification_states_type",
        ),
        CheckConstraint("armed IN (0,1)", name="ck_notification_states_armed"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    account_id: Mapped[str] = mapped_column(
        Text,
        ForeignKey("accounts.id", ondelete="CASCADE"),
        nullable=False,
    )
    notification_type: Mapped[str] = mapped_column(Text, nullable=False)
    scope: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    armed: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    last_notified_at: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_evaluated_at: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_at: Mapped[str] = mapped_column(Text, nullable=False)
