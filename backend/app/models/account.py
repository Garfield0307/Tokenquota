"""Account ORM model."""

from __future__ import annotations

from sqlalchemy import CheckConstraint, Index, Integer, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Account(Base):
    __tablename__ = "accounts"
    __table_args__ = (
        UniqueConstraint(
            "platform",
            "data_mode",
            "api_key_hash",
            name="uq_accounts_platform_mode_key_hash",
        ),
        CheckConstraint("length(platform) >= 1", name="ck_accounts_platform_length"),
        CheckConstraint("data_mode IN ('balance','quota')", name="ck_accounts_data_mode"),
        CheckConstraint("length(name) BETWEEN 1 AND 30", name="ck_accounts_name_length"),
        CheckConstraint("length(api_key_cipher) > 0", name="ck_accounts_cipher_length"),
        CheckConstraint("length(api_key_last4) <= 4", name="ck_accounts_last4_length"),
        CheckConstraint("length(api_key_hash) = 64", name="ck_accounts_hash_length"),
        CheckConstraint(
            "credential_status IN ('normal','decrypt_failed')",
            name="ck_accounts_credential_status",
        ),
        CheckConstraint("enabled IN (0,1)", name="ck_accounts_enabled"),
        Index("ix_accounts_enabled", "enabled"),
    )

    id: Mapped[str] = mapped_column(Text, primary_key=True)
    platform: Mapped[str] = mapped_column(Text, nullable=False)
    data_mode: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="balance",
        server_default="balance",
    )
    name: Mapped[str] = mapped_column(Text, nullable=False)
    api_key_cipher: Mapped[str] = mapped_column(Text, nullable=False)
    api_key_last4: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    api_key_hash: Mapped[str] = mapped_column(Text, nullable=False)
    credential_status: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="normal",
        server_default="normal",
    )
    enabled: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    created_at: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[str] = mapped_column(Text, nullable=False)
    key_updated_at: Mapped[str | None] = mapped_column(Text, nullable=True)


Index("ix_accounts_created_at", Account.created_at.desc())
