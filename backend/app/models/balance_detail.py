"""Balance detail per currency ORM model."""

from __future__ import annotations

from sqlalchemy import CheckConstraint, ForeignKey, Integer, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class BalanceDetail(Base):
    __tablename__ = "balance_details"
    __table_args__ = (
        UniqueConstraint(
            "snapshot_id",
            "currency",
            name="uq_balance_details_snapshot_currency",
        ),
        CheckConstraint("length(currency) >= 1", name="ck_balance_details_currency_length"),
        CheckConstraint("sort_order >= 0", name="ck_balance_details_sort_order"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    snapshot_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("balance_snapshots.id", ondelete="CASCADE"),
        nullable=False,
    )
    currency: Mapped[str] = mapped_column(Text, nullable=False)
    total_balance: Mapped[str] = mapped_column(Text, nullable=False)
    granted_balance: Mapped[str] = mapped_column(Text, nullable=False)
    topped_up_balance: Mapped[str] = mapped_column(Text, nullable=False)
    sort_order: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
