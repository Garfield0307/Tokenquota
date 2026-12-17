"""Subscription quota snapshot and window ORM models."""

from __future__ import annotations

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class QuotaSnapshot(Base):
    __tablename__ = "quota_snapshots"
    __table_args__ = (
        CheckConstraint(
            "trigger_source IN ('scheduled','startup','wake','manual_global','manual_single')",
            name="ck_quota_snapshots_trigger_source",
        ),
        Index("ix_quota_snapshots_fetched_at", "fetched_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    account_id: Mapped[str] = mapped_column(
        Text,
        ForeignKey("accounts.id", ondelete="CASCADE"),
        nullable=False,
    )
    fetched_at: Mapped[str] = mapped_column(Text, nullable=False)
    trigger_source: Mapped[str] = mapped_column(Text, nullable=False)
    plan_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    plan_level: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="active",
        server_default="active",
    )
    created_at: Mapped[str] = mapped_column(Text, nullable=False)


Index(
    "ix_quota_snapshots_account_fetched",
    QuotaSnapshot.account_id,
    QuotaSnapshot.fetched_at.desc(),
    QuotaSnapshot.id.desc(),
)


class QuotaWindow(Base):
    __tablename__ = "quota_windows"
    __table_args__ = (
        UniqueConstraint("snapshot_id", "window_key", name="uq_quota_windows_snapshot_key"),
        CheckConstraint("sort_order >= 0", name="ck_quota_windows_sort_order"),
        CheckConstraint("length(window_key) >= 1", name="ck_quota_windows_key_length"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    snapshot_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("quota_snapshots.id", ondelete="CASCADE"),
        nullable=False,
    )
    window_key: Mapped[str] = mapped_column(Text, nullable=False)
    window_label: Mapped[str] = mapped_column(Text, nullable=False)
    unit: Mapped[str] = mapped_column(Text, nullable=False)
    limit_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    used_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    remaining_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    used_percent: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="normal",
        server_default="normal",
    )
    reset_at: Mapped[str | None] = mapped_column(Text, nullable=True)
    sort_order: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
