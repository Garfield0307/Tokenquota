"""Top-level balance summary service."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from app.core.clock import Clock
from app.core.money import format_money, parse_decimal, quantize_half_up
from app.db.engine import Database
from app.repositories.accounts import AccountRepository, QueryStatusRepository
from app.repositories.snapshots import SnapshotRepository


def _currency_sort_key(currency: str) -> tuple[int, str]:
    if currency == "CNY":
        return (0, currency)
    if currency == "USD":
        return (1, currency)
    return (2, currency)


class SummaryService:
    def __init__(self, database: Database, clock: Clock) -> None:
        self._database = database
        self._clock = clock

    def get_summary(self) -> dict[str, Any]:
        totals: dict[str, Decimal] = {}
        last_updated_at: str | None = None
        has_data = False
        with self._database.session() as session:
            accounts = AccountRepository(session).list_all()
            status_repo = QueryStatusRepository(session)
            snapshot_repo = SnapshotRepository(session)
            total_accounts = len(accounts)
            enabled_accounts = 0
            abnormal_accounts = 0
            for account in accounts:
                status = status_repo.get(account.id)
                if account.enabled:
                    enabled_accounts += 1
                    if account.credential_status == "decrypt_failed" or (
                        status is not None and status.last_query_status == "FAILED"
                    ):
                        abnormal_accounts += 1
                if not account.enabled or account.credential_status != "normal":
                    continue
                if account.data_mode == "quota":
                    continue
                latest = snapshot_repo.get_latest_with_details(account.id)
                if latest is None:
                    continue
                snapshot, details = latest
                has_data = True
                if last_updated_at is None or snapshot.fetched_at > last_updated_at:
                    last_updated_at = snapshot.fetched_at
                for detail in details:
                    amount = parse_decimal(detail.total_balance)
                    totals[detail.currency] = totals.get(detail.currency, Decimal("0")) + amount

        currencies: list[dict[str, str]] = []
        if has_data:
            for currency in sorted(totals, key=_currency_sort_key):
                rounded = quantize_half_up(totals[currency], 2)
                currencies.append(
                    {
                        "currency": currency,
                        "total_balance": format_money(rounded, thousands=False),
                    }
                )
        return {
            "has_data": has_data,
            "currencies": currencies,
            "stats": {
                "total_accounts": total_accounts,
                "enabled_accounts": enabled_accounts,
                "abnormal_accounts": abnormal_accounts,
            },
            "last_updated_at": last_updated_at,
        }
