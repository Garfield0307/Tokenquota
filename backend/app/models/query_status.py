"""Per-account latest query status ORM model."""

from __future__ import annotations

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class QueryStatus(Base):
    __tablename__ = "query_statuses"
    __table_args__ = (
        CheckConstraint(
            "last_query_status IN ('UNKNOWN','SUCCESS','FAILED')",
            name="ck_query_statuses_last_query_status",
        ),
        CheckConstraint("consecutive_failures >= 0", name="ck_query_statuses_failures"),
        CheckConstraint(
            "last_trigger_source IS NULL OR last_trigger_source IN "
            "('scheduled','startup','wake','manual_global','manual_single')",
            name="ck_query_statuses_trigger_source",
        ),
        Index("ix_query_statuses_next_refresh", "next_refresh_at"),
    )

    account_id: Mapped[str] = mapped_column(
        Text,
        ForeignKey("accounts.id", ondelete="CASCADE"),
        primary_key=True,
    )
    last_started_at: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_finished_at: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_success_at: Mapped[str | None] = mapped_column(Text, nullable=True)
    next_refresh_at: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_query_status: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="UNKNOWN",
        server_default="UNKNOWN",
    )
    last_error_type: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    consecutive_failures: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    last_trigger_source: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_at: Mapped[str] = mapped_column(Text, nullable=False)
