"""Floating window view resolution service (M9 backend)."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

from app.core.clock import Clock
from app.core.events import EventPublisher
from app.core.money import format_money, quantize_half_up
from app.db.engine import Database
from app.models.account import Account
from app.models.balance_detail import BalanceDetail
from app.models.balance_snapshot import BalanceSnapshot
from app.models.quota import QuotaSnapshot, QuotaWindow
from app.repositories.accounts import AccountRepository
from app.repositories.quota import QuotaRepository
from app.repositories.snapshots import SnapshotRepository
from app.services.account_views import serialize_balances
from app.services.settings import SettingsService


@dataclass
class _AccountSnapshot:
    account: Account
    snapshot: BalanceSnapshot | None
    details: list[BalanceDetail]
    quota_snapshot: QuotaSnapshot | None = None
    quota_windows: list[QuotaWindow] | None = None


def _remaining_percent(used_percent: str | None) -> str | None:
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
    return format_money(quantize_half_up(remaining, 2))


def _serialize_quota_windows(windows: list[QuotaWindow]) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for window in sorted(windows, key=lambda item: (item.sort_order, item.id)):
        if window.status == "no_limit":
            continue
        result.append(
            {
                "window_key": window.window_key,
                "window_label": window.window_label,
                "used_percent": window.used_percent,
                "remaining_percent": _remaining_percent(window.used_percent),
                "remaining_value": window.remaining_value,
                "status": window.status,
                "reset_at": window.reset_at,
            }
        )
    return result


class FloatingService:
    def __init__(
        self,
        database: Database,
        clock: Clock,
        settings_service: SettingsService,
        event_publisher: EventPublisher,
    ) -> None:
        self._database = database
        self._clock = clock
        self._settings_service = settings_service
        self._event_publisher = event_publisher

    def _load_account_snapshots(self) -> list[_AccountSnapshot]:
        with self._database.session() as session:
            accounts = AccountRepository(session).list_all()
            # FloatingWindow auto-selection uses creation time ascending.
            accounts.sort(key=lambda item: (item.created_at, item.id))
            snapshot_repo = SnapshotRepository(session)
            quota_repo = QuotaRepository(session)
            result: list[_AccountSnapshot] = []
            for account in accounts:
                if account.data_mode == "quota":
                    latest_quota = quota_repo.get_latest_with_windows(account.id)
                    result.append(
                        _AccountSnapshot(
                            account,
                            None,
                            [],
                            latest_quota[0] if latest_quota is not None else None,
                            latest_quota[1] if latest_quota is not None else [],
                        )
                    )
                else:
                    latest = snapshot_repo.get_latest_with_details(account.id)
                    result.append(
                        _AccountSnapshot(
                            account,
                            latest[0] if latest is not None else None,
                            latest[1] if latest is not None else [],
                        )
                    )
            return result

    @staticmethod
    def _available(entry: _AccountSnapshot) -> bool:
        return bool(entry.account.enabled) and entry.account.credential_status == "normal"

    @staticmethod
    def _has_data(entry: _AccountSnapshot) -> bool:
        if entry.account.data_mode == "quota":
            return entry.quota_snapshot is not None
        return entry.snapshot is not None

    @staticmethod
    def _view(
        *,
        visible: bool,
        account_mode: str,
        resolved_account_id: str | None,
        placeholder: str | None,
        balances: list[dict[str, str]],
        updated_at: str | None,
        data_mode: str | None = None,
        plan: dict[str, Any] | None = None,
        windows: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        return {
            "visible": visible,
            "account_mode": account_mode,
            "resolved_account_id": resolved_account_id,
            "placeholder": placeholder,
            "data_mode": data_mode,
            "balances": balances,
            "plan": plan,
            "windows": windows or [],
            "updated_at": updated_at,
        }

    def _data_view(
        self,
        entry: _AccountSnapshot,
        *,
        visible: bool,
        account_mode: str,
    ) -> dict[str, Any]:
        if entry.account.data_mode == "quota":
            quota_snapshot = entry.quota_snapshot
            if quota_snapshot is None:
                return self._view(
                    visible=visible,
                    account_mode=account_mode,
                    resolved_account_id=entry.account.id,
                    placeholder="no_data",
                    balances=[],
                    updated_at=None,
                    data_mode="quota",
                )
            return self._view(
                visible=visible,
                account_mode=account_mode,
                resolved_account_id=entry.account.id,
                placeholder=None,
                balances=[],
                updated_at=quota_snapshot.fetched_at,
                data_mode="quota",
                plan={
                    "name": quota_snapshot.plan_name,
                    "level": quota_snapshot.plan_level,
                    "status": quota_snapshot.status,
                },
                windows=_serialize_quota_windows(entry.quota_windows or []),
            )
        snapshot = entry.snapshot
        if snapshot is None:
            return self._view(
                visible=visible,
                account_mode=account_mode,
                resolved_account_id=entry.account.id,
                placeholder="no_data",
                balances=[],
                updated_at=None,
                data_mode="balance",
            )
        return self._view(
            visible=visible,
            account_mode=account_mode,
            resolved_account_id=entry.account.id,
            placeholder=None,
            balances=serialize_balances(entry.details),
            updated_at=snapshot.fetched_at,
            data_mode="balance",
        )

    def _auto_view(
        self,
        entries: list[_AccountSnapshot],
        *,
        visible: bool,
        account_mode: str,
    ) -> dict[str, Any]:
        if not entries:
            return self._view(
                visible=visible,
                account_mode=account_mode,
                resolved_account_id=None,
                placeholder="no_accounts",
                balances=[],
                updated_at=None,
            )
        available = [entry for entry in entries if self._available(entry)]
        if not available:
            return self._view(
                visible=visible,
                account_mode=account_mode,
                resolved_account_id=None,
                placeholder="no_available",
                balances=[],
                updated_at=None,
            )
        balance_entries = [e for e in available if e.account.data_mode != "quota"]
        quota_entries = [e for e in available if e.account.data_mode == "quota"]
        chosen = next((e for e in balance_entries if self._has_data(e)), None)
        if chosen is None:
            chosen = next((e for e in quota_entries if self._has_data(e)), None)
        if chosen is None:
            chosen = balance_entries[0] if balance_entries else quota_entries[0]
        return self._data_view(chosen, visible=visible, account_mode=account_mode)

    async def _compute(self) -> tuple[dict[str, Any], bool]:
        settings = self._settings_service.get_all()
        visible = bool(settings["floating_visible"])
        account_mode = str(settings["floating_account"])
        entries = self._load_account_snapshots()
        if account_mode == "auto":
            return (
                self._auto_view(entries, visible=visible, account_mode="auto"),
                False,
            )
        chosen = next((entry for entry in entries if entry.account.id == account_mode), None)
        if chosen is not None and self._available(chosen):
            return self._data_view(chosen, visible=visible, account_mode=account_mode), False

        # Specified account is unavailable: reset the persisted setting to auto.
        await self._settings_service.update(
            {"floating_account": "auto"},
            notice={
                "code": "floating_account_fallback",
                "message": "原指定账号不可用，已切换为自动选择",
            },
            notify_floating=False,
        )
        return (
            self._auto_view(entries, visible=visible, account_mode="auto"),
            True,
        )

    async def get_view(self) -> dict[str, Any]:
        view, fallback = await self._compute()
        if fallback:
            await self._event_publisher.publish_floating_updated(
                {"reason": "account_changed", "floating": view}
            )
        return view

    async def refresh(self, reason: str) -> dict[str, Any]:
        view, _fallback = await self._compute()
        await self._event_publisher.publish_floating_updated(
            {"reason": reason, "floating": view}
        )
        return view

    async def on_account_changed(self, _account_id: str, action: str) -> None:
        reason = "snapshot_changed" if action == "query_finished" else "account_changed"
        await self.refresh(reason)

    async def on_settings_changed(self, _changed_keys: list[str]) -> None:
        await self.refresh("settings_changed")
