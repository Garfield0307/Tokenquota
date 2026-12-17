"""Multi-platform account modes and quota snapshots.

Revision ID: 0002_multi_platform_quota
Revises: 0001_initial
Create Date: 2026-12-17
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_multi_platform_quota"
down_revision: str | Sequence[str] | None = "0001_initial"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("accounts", recreate="always") as batch:
        batch.add_column(
            sa.Column(
                "data_mode",
                sa.Text(),
                nullable=False,
                server_default="balance",
            )
        )
        batch.drop_constraint("uq_accounts_platform_key_hash", type_="unique")
        batch.create_unique_constraint(
            "uq_accounts_platform_mode_key_hash",
            ["platform", "data_mode", "api_key_hash"],
        )
        batch.create_check_constraint(
            "ck_accounts_data_mode",
            "data_mode IN ('balance','quota')",
        )

    op.create_table(
        "quota_snapshots",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("account_id", sa.Text(), nullable=False),
        sa.Column("fetched_at", sa.Text(), nullable=False),
        sa.Column("trigger_source", sa.Text(), nullable=False),
        sa.Column("plan_name", sa.Text(), nullable=True),
        sa.Column("plan_level", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), server_default="active", nullable=False),
        sa.Column("created_at", sa.Text(), nullable=False),
        sa.CheckConstraint(
            "trigger_source IN ('scheduled','startup','wake','manual_global','manual_single')",
            name="ck_quota_snapshots_trigger_source",
        ),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_quota_snapshots_fetched_at", "quota_snapshots", ["fetched_at"])
    op.create_index(
        "ix_quota_snapshots_account_fetched",
        "quota_snapshots",
        ["account_id", sa.text("fetched_at DESC"), sa.text("id DESC")],
    )

    op.create_table(
        "quota_windows",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("snapshot_id", sa.Integer(), nullable=False),
        sa.Column("window_key", sa.Text(), nullable=False),
        sa.Column("window_label", sa.Text(), nullable=False),
        sa.Column("unit", sa.Text(), nullable=False),
        sa.Column("limit_value", sa.Text(), nullable=True),
        sa.Column("used_value", sa.Text(), nullable=True),
        sa.Column("remaining_value", sa.Text(), nullable=True),
        sa.Column("used_percent", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), server_default="normal", nullable=False),
        sa.Column("reset_at", sa.Text(), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.CheckConstraint("sort_order >= 0", name="ck_quota_windows_sort_order"),
        sa.CheckConstraint("length(window_key) >= 1", name="ck_quota_windows_key_length"),
        sa.ForeignKeyConstraint(["snapshot_id"], ["quota_snapshots.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "snapshot_id",
            "window_key",
            name="uq_quota_windows_snapshot_key",
        ),
    )

    with op.batch_alter_table("notification_states", recreate="always") as batch:
        batch.drop_constraint("ck_notification_states_type", type_="check")
        batch.create_check_constraint(
            "ck_notification_states_type",
            "notification_type IN "
            "('low_balance','balance_unavailable','query_failure',"
            "'credential_error','quota_low')",
        )


def downgrade() -> None:
    with op.batch_alter_table("notification_states", recreate="always") as batch:
        batch.drop_constraint("ck_notification_states_type", type_="check")
        batch.create_check_constraint(
            "ck_notification_states_type",
            "notification_type IN "
            "('low_balance','balance_unavailable','query_failure','credential_error')",
        )

    op.drop_table("quota_windows")
    op.drop_index("ix_quota_snapshots_account_fetched", table_name="quota_snapshots")
    op.drop_index("ix_quota_snapshots_fetched_at", table_name="quota_snapshots")
    op.drop_table("quota_snapshots")

    with op.batch_alter_table("accounts", recreate="always") as batch:
        batch.drop_constraint("ck_accounts_data_mode", type_="check")
        batch.drop_constraint("uq_accounts_platform_mode_key_hash", type_="unique")
        batch.create_unique_constraint(
            "uq_accounts_platform_key_hash",
            ["platform", "api_key_hash"],
        )
        batch.drop_column("data_mode")
