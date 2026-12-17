"""Initial TokenQuota schema.

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-15
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0001_initial"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "accounts",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("platform", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("api_key_cipher", sa.Text(), nullable=False),
        sa.Column("api_key_last4", sa.Text(), server_default="", nullable=False),
        sa.Column("api_key_hash", sa.Text(), nullable=False),
        sa.Column("credential_status", sa.Text(), server_default="normal", nullable=False),
        sa.Column("enabled", sa.Integer(), server_default="1", nullable=False),
        sa.Column("created_at", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.Text(), nullable=False),
        sa.Column("key_updated_at", sa.Text(), nullable=True),
        sa.CheckConstraint("length(platform) >= 1", name="ck_accounts_platform_length"),
        sa.CheckConstraint("length(name) BETWEEN 1 AND 30", name="ck_accounts_name_length"),
        sa.CheckConstraint("length(api_key_cipher) > 0", name="ck_accounts_cipher_length"),
        sa.CheckConstraint("length(api_key_last4) <= 4", name="ck_accounts_last4_length"),
        sa.CheckConstraint("length(api_key_hash) = 64", name="ck_accounts_hash_length"),
        sa.CheckConstraint(
            "credential_status IN ('normal','decrypt_failed')",
            name="ck_accounts_credential_status",
        ),
        sa.CheckConstraint("enabled IN (0,1)", name="ck_accounts_enabled"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("platform", "api_key_hash", name="uq_accounts_platform_key_hash"),
    )
    op.create_index("ix_accounts_created_at", "accounts", [sa.text("created_at DESC")])
    op.create_index("ix_accounts_enabled", "accounts", ["enabled"])

    op.create_table(
        "query_statuses",
        sa.Column("account_id", sa.Text(), nullable=False),
        sa.Column("last_started_at", sa.Text(), nullable=True),
        sa.Column("last_finished_at", sa.Text(), nullable=True),
        sa.Column("last_success_at", sa.Text(), nullable=True),
        sa.Column("next_refresh_at", sa.Text(), nullable=True),
        sa.Column("last_query_status", sa.Text(), server_default="UNKNOWN", nullable=False),
        sa.Column("last_error_type", sa.Text(), nullable=True),
        sa.Column("last_error_message", sa.Text(), nullable=True),
        sa.Column("consecutive_failures", sa.Integer(), server_default="0", nullable=False),
        sa.Column("last_trigger_source", sa.Text(), nullable=True),
        sa.Column("updated_at", sa.Text(), nullable=False),
        sa.CheckConstraint(
            "last_query_status IN ('UNKNOWN','SUCCESS','FAILED')",
            name="ck_query_statuses_last_query_status",
        ),
        sa.CheckConstraint("consecutive_failures >= 0", name="ck_query_statuses_failures"),
        sa.CheckConstraint(
            "last_trigger_source IS NULL OR last_trigger_source IN "
            "('scheduled','startup','wake','manual_global','manual_single')",
            name="ck_query_statuses_trigger_source",
        ),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("account_id"),
    )
    op.create_index("ix_query_statuses_next_refresh", "query_statuses", ["next_refresh_at"])

    op.create_table(
        "balance_snapshots",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("account_id", sa.Text(), nullable=False),
        sa.Column("fetched_at", sa.Text(), nullable=False),
        sa.Column("trigger_source", sa.Text(), nullable=False),
        sa.Column("is_available", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.Text(), nullable=False),
        sa.CheckConstraint(
            "trigger_source IN ('scheduled','startup','wake','manual_global','manual_single')",
            name="ck_snapshots_trigger_source",
        ),
        sa.CheckConstraint("is_available IN (0,1)", name="ck_snapshots_is_available"),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_snapshots_account_fetched",
        "balance_snapshots",
        ["account_id", sa.text("fetched_at DESC"), sa.text("id DESC")],
    )
    op.create_index("ix_snapshots_fetched_at", "balance_snapshots", ["fetched_at"])

    op.create_table(
        "balance_details",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("snapshot_id", sa.Integer(), nullable=False),
        sa.Column("currency", sa.Text(), nullable=False),
        sa.Column("total_balance", sa.Text(), nullable=False),
        sa.Column("granted_balance", sa.Text(), nullable=False),
        sa.Column("topped_up_balance", sa.Text(), nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.CheckConstraint("length(currency) >= 1", name="ck_balance_details_currency_length"),
        sa.CheckConstraint("sort_order >= 0", name="ck_balance_details_sort_order"),
        sa.ForeignKeyConstraint(["snapshot_id"], ["balance_snapshots.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "snapshot_id",
            "currency",
            name="uq_balance_details_snapshot_currency",
        ),
    )

    op.create_table(
        "app_settings",
        sa.Column("key", sa.Text(), nullable=False),
        sa.Column("value", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.Text(), nullable=False),
        sa.PrimaryKeyConstraint("key"),
    )

    op.create_table(
        "notification_states",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("account_id", sa.Text(), nullable=False),
        sa.Column("notification_type", sa.Text(), nullable=False),
        sa.Column("scope", sa.Text(), server_default="", nullable=False),
        sa.Column("armed", sa.Integer(), server_default="1", nullable=False),
        sa.Column("last_notified_at", sa.Text(), nullable=True),
        sa.Column("last_evaluated_at", sa.Text(), nullable=True),
        sa.Column("updated_at", sa.Text(), nullable=False),
        sa.CheckConstraint(
            "notification_type IN "
            "('low_balance','balance_unavailable','query_failure','credential_error')",
            name="ck_notification_states_type",
        ),
        sa.CheckConstraint("armed IN (0,1)", name="ck_notification_states_armed"),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "account_id",
            "notification_type",
            "scope",
            name="uq_notification_states_account_type_scope",
        ),
    )


def downgrade() -> None:
    op.drop_table("notification_states")
    op.drop_table("app_settings")
    op.drop_table("balance_details")
    op.drop_index("ix_snapshots_fetched_at", table_name="balance_snapshots")
    op.drop_index("ix_snapshots_account_fetched", table_name="balance_snapshots")
    op.drop_table("balance_snapshots")
    op.drop_index("ix_query_statuses_next_refresh", table_name="query_statuses")
    op.drop_table("query_statuses")
    op.drop_index("ix_accounts_enabled", table_name="accounts")
    op.drop_index("ix_accounts_created_at", table_name="accounts")
    op.drop_table("accounts")
