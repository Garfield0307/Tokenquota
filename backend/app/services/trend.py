"""Balance trend query with local-time downsampling."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.clock import Clock, format_utc
from app.core.errors import AccountNotFoundError, ValidationError, field_errors
from app.db.engine import Database
from app.models.account import Account
from app.models.balance_detail import BalanceDetail
from app.models.balance_snapshot import BalanceSnapshot
from app.services.settings import SettingsService

RANGE_DAYS = {"7d": 7, "30d": 30, "90d": 90}
RANGE_CAPS = {"7d": 2000, "30d": 720, "90d": 90}


class TrendService:
    def __init__(self, database: Database, clock: Clock, settings_service: SettingsService) -> None:
        self._database = database
        self._clock = clock
        self._settings_service = settings_service

    def _validate(
        self,
        currency: str,
        range_key: str,
        tz_offset_minutes: int,
    ) -> str:
        errors: list[tuple[str, str]] = []
        if not isinstance(currency, str) or not currency.strip() or len(currency.strip()) > 10:
            errors.append(("currency", "币种代码长度需为 1–10 个字符"))
        if range_key not in RANGE_DAYS:
            errors.append(("range", "时间范围必须是 7d / 30d / 90d"))
        if isinstance(tz_offset_minutes, bool) or not isinstance(tz_offset_minutes, int) or not -720 <= tz_offset_minutes <= 840:
            errors.append(("tz_offset_minutes", "时区偏移必须在 -720 到 840 之间"))
        if errors:
            raise ValidationError(data=field_errors(errors))
        return currency.strip()

    @staticmethod
    def _row_to_point(row: Any) -> dict[str, Any]:
        return {
            "fetched_at": str(row.fetched_at),
            "total_balance": str(row.total_balance),
            "granted_balance": str(row.granted_balance),
            "topped_up_balance": str(row.topped_up_balance),
            "is_available": bool(row.is_available),
        }

    def _raw_query(
        self,
        session: Session,
        account_id: str,
        currency: str,
        start_text: str,
        end_text: str,
    ) -> list[Any]:
        statement = (
            select(
                BalanceSnapshot.fetched_at.label("fetched_at"),
                BalanceDetail.total_balance.label("total_balance"),
                BalanceDetail.granted_balance.label("granted_balance"),
                BalanceDetail.topped_up_balance.label("topped_up_balance"),
                BalanceSnapshot.is_available.label("is_available"),
                BalanceSnapshot.id.label("snapshot_id"),
            )
            .join(BalanceDetail, BalanceDetail.snapshot_id == BalanceSnapshot.id)
            .where(
                BalanceSnapshot.account_id == account_id,
                BalanceDetail.currency == currency,
                BalanceSnapshot.fetched_at >= start_text,
                BalanceSnapshot.fetched_at <= end_text,
            )
            .order_by(BalanceSnapshot.fetched_at.asc(), BalanceSnapshot.id.asc())
        )
        return list(session.execute(statement).all())

    def _raw_count(
        self,
        session: Session,
        account_id: str,
        currency: str,
        start_text: str,
        end_text: str,
    ) -> int:
        statement = (
            select(func.count())
            .select_from(BalanceSnapshot)
            .join(BalanceDetail, BalanceDetail.snapshot_id == BalanceSnapshot.id)
            .where(
                BalanceSnapshot.account_id == account_id,
                BalanceDetail.currency == currency,
                BalanceSnapshot.fetched_at >= start_text,
                BalanceSnapshot.fetched_at <= end_text,
            )
        )
        return int(session.scalar(statement) or 0)

    def _bucket_query(
        self,
        session: Session,
        account_id: str,
        currency: str,
        start_text: str,
        end_text: str,
        tz_offset_minutes: int,
        grain: str,
        limit: int,
    ) -> list[Any]:
        modifier = f"{tz_offset_minutes:+d} minutes"
        local_time = func.datetime(
            func.replace(BalanceSnapshot.fetched_at, "Z", ""),
            modifier,
        )
        bucket_format = "%Y-%m-%d %H" if grain == "hour" else "%Y-%m-%d"
        bucket = func.strftime(bucket_format, local_time).label("bucket")
        order_desc = (
            BalanceSnapshot.fetched_at.desc(),
            BalanceSnapshot.id.desc(),
        )
        row_number = (
            func.row_number()
            .over(partition_by=bucket, order_by=order_desc)
            .label("rn")
        )
        inner = (
            select(
                BalanceSnapshot.fetched_at.label("fetched_at"),
                BalanceDetail.total_balance.label("total_balance"),
                BalanceDetail.granted_balance.label("granted_balance"),
                BalanceDetail.topped_up_balance.label("topped_up_balance"),
                BalanceSnapshot.is_available.label("is_available"),
                BalanceSnapshot.id.label("snapshot_id"),
                bucket,
                row_number,
            )
            .join(BalanceDetail, BalanceDetail.snapshot_id == BalanceSnapshot.id)
            .where(
                BalanceSnapshot.account_id == account_id,
                BalanceDetail.currency == currency,
                BalanceSnapshot.fetched_at >= start_text,
                BalanceSnapshot.fetched_at <= end_text,
            )
            .subquery()
        )
        statement = (
            select(
                inner.c.fetched_at,
                inner.c.total_balance,
                inner.c.granted_balance,
                inner.c.topped_up_balance,
                inner.c.is_available,
                inner.c.snapshot_id,
                inner.c.bucket,
            )
            .where(inner.c.rn == 1)
            .order_by(inner.c.bucket.desc())
            .limit(limit)
        )
        rows = list(session.execute(statement).all())
        rows.reverse()
        return rows

    def get_trend(
        self,
        account_id: str,
        currency: str,
        range_key: str,
        tz_offset_minutes: int,
    ) -> dict[str, Any]:
        clean_currency = self._validate(currency, range_key, tz_offset_minutes)
        now = self._clock.now()
        days = RANGE_DAYS[range_key]
        start_text = format_utc(now - timedelta(days=days))
        end_text = format_utc(now)
        with self._database.session() as session:
            account = session.get(Account, account_id)
            if account is None:
                raise AccountNotFoundError()
            if account.data_mode == "quota":
                raise ValidationError(
                    data=field_errors([("account_id", "套餐配额账号请使用配额趋势接口")])
                )

            if range_key == "7d":
                raw_count = self._raw_count(
                    session, account_id, clean_currency, start_text, end_text
                )
                if raw_count <= RANGE_CAPS["7d"]:
                    rows = self._raw_query(
                        session, account_id, clean_currency, start_text, end_text
                    )
                    granularity = "raw"
                    gap_seconds = 2 * self._settings_service.get_refresh_interval_minutes() * 60
                else:
                    rows = self._bucket_query(
                        session,
                        account_id,
                        clean_currency,
                        start_text,
                        end_text,
                        tz_offset_minutes,
                        "hour",
                        168,
                    )
                    granularity = "hour"
                    gap_seconds = 7200
            elif range_key == "30d":
                rows = self._bucket_query(
                    session,
                    account_id,
                    clean_currency,
                    start_text,
                    end_text,
                    tz_offset_minutes,
                    "hour",
                    RANGE_CAPS["30d"],
                )
                granularity = "hour"
                gap_seconds = 7200
            else:
                rows = self._bucket_query(
                    session,
                    account_id,
                    clean_currency,
                    start_text,
                    end_text,
                    tz_offset_minutes,
                    "day",
                    RANGE_CAPS["90d"],
                )
                granularity = "day"
                gap_seconds = 172800

        return {
            "account_id": account_id,
            "currency": clean_currency,
            "range": range_key,
            "granularity": granularity,
            "gap_seconds": gap_seconds,
            "points": [self._row_to_point(row) for row in rows],
        }
