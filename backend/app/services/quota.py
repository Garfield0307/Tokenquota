"""Quota latest and history query service."""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import Clock, format_utc
from app.core.errors import AccountNotFoundError, ValidationError, field_errors
from app.core.money import quantize_half_up
from app.db.engine import Database
from app.models.account import Account
from app.models.quota import QuotaSnapshot, QuotaWindow
from app.services.account_views import serialize_quota_snapshot
from app.services.settings import SettingsService

RANGE_DAYS = {"7d": 7, "30d": 30, "90d": 90}
RANGE_CAPS = {"7d": 2000, "30d": 720, "90d": 90}


def remaining_percent(used_percent: str | None) -> str | None:
    if not used_percent:
        return None
    try:
        used = Decimal(used_percent)
    except InvalidOperation:
        return None
    remaining = Decimal("100") - used
    if remaining < 0:
        remaining = Decimal("0")
    if remaining > 100:
        remaining = Decimal("100")
    return f"{quantize_half_up(remaining, 2):.2f}"


class QuotaService:
    def __init__(
        self,
        database: Database,
        clock: Clock,
        settings_service: SettingsService,
    ) -> None:
        self._database = database
        self._clock = clock
        self._settings_service = settings_service

    @staticmethod
    def _require_quota_account(session: Session, account_id: str) -> Account:
        account = session.get(Account, account_id)
        if account is None:
            raise AccountNotFoundError()
        if account.data_mode != "quota":
            raise ValidationError(
                data=field_errors([("account_id", "该账号不是套餐配额类型")])
            )
        return account

    def get_latest(self, account_id: str) -> dict[str, Any] | None:
        from app.repositories.quota import QuotaRepository

        with self._database.session() as session:
            self._require_quota_account(session, account_id)
            latest = QuotaRepository(session).get_latest_with_windows(account_id)
            if latest is None:
                return None
            return serialize_quota_snapshot(latest[0], latest[1])

    @staticmethod
    def _validate_trend_args(
        window_key: str,
        range_key: str,
        tz_offset_minutes: int,
    ) -> str:
        errors: list[tuple[str, str]] = []
        if not isinstance(window_key, str) or not window_key.strip() or len(window_key.strip()) > 30:
            errors.append(("window", "窗口标识长度需为 1–30 个字符"))
        if range_key not in RANGE_DAYS:
            errors.append(("range", "时间范围必须是 7d / 30d / 90d"))
        if (
            isinstance(tz_offset_minutes, bool)
            or not isinstance(tz_offset_minutes, int)
            or not -720 <= tz_offset_minutes <= 840
        ):
            errors.append(("tz_offset_minutes", "时区偏移必须在 -720 到 840 之间"))
        if errors:
            raise ValidationError(data=field_errors(errors))
        return window_key.strip()

    @staticmethod
    def _downsample(rows: list[Any], cap: int) -> list[Any]:
        if len(rows) <= cap:
            return rows
        if cap <= 1:
            return [rows[-1]]
        step = (len(rows) - 1) / (cap - 1)
        indexes = sorted({round(index * step) for index in range(cap)})
        return [rows[index] for index in indexes]

    def get_trend(
        self,
        account_id: str,
        window_key: str,
        range_key: str,
        tz_offset_minutes: int,
    ) -> dict[str, Any]:
        clean_window = self._validate_trend_args(window_key, range_key, tz_offset_minutes)
        now = self._clock.now()
        days = RANGE_DAYS[range_key]
        start_text = format_utc(now - timedelta(days=days))
        end_text = format_utc(now)
        with self._database.session() as session:
            self._require_quota_account(session, account_id)
            statement = (
                select(
                    QuotaSnapshot.fetched_at.label("fetched_at"),
                    QuotaWindow.used_percent.label("used_percent"),
                    QuotaWindow.remaining_value.label("remaining_value"),
                    QuotaWindow.reset_at.label("reset_at"),
                    QuotaWindow.status.label("status"),
                    QuotaWindow.unit.label("unit"),
                )
                .join(QuotaWindow, QuotaWindow.snapshot_id == QuotaSnapshot.id)
                .where(
                    QuotaSnapshot.account_id == account_id,
                    QuotaWindow.window_key == clean_window,
                    QuotaSnapshot.fetched_at >= start_text,
                    QuotaSnapshot.fetched_at <= end_text,
                )
                .order_by(QuotaSnapshot.fetched_at.asc(), QuotaSnapshot.id.asc())
            )
            rows = list(session.execute(statement).all())

        rows = self._downsample(rows, RANGE_CAPS[range_key])
        if range_key == "7d":
            granularity = "raw"
            gap_seconds = 2 * self._settings_service.get_refresh_interval_minutes() * 60
        elif range_key == "30d":
            granularity = "hour"
            gap_seconds = 7200
        else:
            granularity = "day"
            gap_seconds = 172800
        points: list[dict[str, Any]] = []
        for row in rows:
            points.append(
                {
                    "fetched_at": str(row.fetched_at),
                    "used_percent": row.used_percent,
                    "remaining_percent": remaining_percent(row.used_percent),
                    "remaining_value": row.remaining_value,
                    "reset_at": row.reset_at,
                    "status": row.status,
                    "unit": row.unit,
                }
            )
        return {
            "account_id": account_id,
            "window_key": clean_window,
            "range": range_key,
            "granularity": granularity,
            "gap_seconds": gap_seconds,
            "points": points,
        }
