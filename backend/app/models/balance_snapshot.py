"""Balance snapshot header ORM model."""

from __future__ import annotations

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class BalanceSnapshot(Base):
    __tablename__ = "balance_snapshots"
    __table_args__ = (
        CheckConstraint(
            "trigger_source IN ('scheduled','startup','wake','manual_global','manual_single')",
            name="ck_snapshots_trigger_source",
        ),
        CheckConstraint("is_available IN (0,1)", name="ck_snapshots_is_available"),
        Index("ix_snapshots_fetched_at", "fetched_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    account_id: Mapped[str] = mapped_column(
        Text,
        ForeignKey("accounts.id", ondelete="CASCADE"),
        nullable=False,
    )
    fetched_at: Mapped[str] = mapped_column(Text, nullable=False)
    trigger_source: Mapped[str] = mapped_column(Text, nullable=False)
    is_available: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[str] = mapped_column(Text, nullable=False)


Index(
    "ix_snapshots_account_fetched",
    BalanceSnapshot.account_id,
    BalanceSnapshot.fetched_at.desc(),
    BalanceSnapshot.id.desc(),
)
