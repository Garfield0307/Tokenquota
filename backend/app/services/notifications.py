"""Notification evaluation service (M6)."""

from __future__ import annotations

import logging
import secrets
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy.orm import Session

from app.core.clock import Clock, format_utc, parse_utc
from app.core.events import EventPublisher
from app.core.money import format_money, parse_decimal
from app.db.engine import Database
from app.models.account import Account
from app.models.balance_detail import BalanceDetail
from app.models.notification_state import NotificationState
from app.repositories.accounts import AccountRepository, QueryStatusRepository
from app.repositories.notifications import NotificationStateRepository
from app.repositories.quota import QuotaRepository
from app.repositories.snapshots import SnapshotRepository
from app.services.refresh import AUTO_TRIGGERS, QueryOutcome
from app.services.settings import SettingsService

logger = logging.getLogger("tokenquota.notification")

TITLE = "TokenQuota 余额提醒"
COOLDOWN = timedelta(hours=24)
TYPE_ORDER = (
    "balance_unavailable",
    "query_failure",
    "credential_error",
    "quota_low",
    "low_balance",
)


@dataclass
class LowBalanceItem:
    currency: str
    amount: str
    threshold: str


@dataclass
class PendingNotification:
    account_id: str
    label: str
    notification_type: str
    body: str


@dataclass
class NotificationBatch:
    items: list[PendingNotification] = field(default_factory=list)


class NotificationService:
    def __init__(
        self,
        database: Database,
        clock: Clock,
        settings_service: SettingsService,
        event_publisher: EventPublisher,
        *,
        notification_id_factory: Callable[[], str] | None = None,
    ) -> None:
        self._database = database
        self._clock = clock
        self._settings_service = settings_service
        self._event_publisher = event_publisher
        self._notification_id_factory = notification_id_factory or self._new_notification_id

    @staticmethod
    def _new_notification_id() -> str:
        return f"ntf_{secrets.token_hex(12).upper()}"

    # ---- helpers --------------------------------------------------------
    @staticmethod
    def _get_or_create_state(
        session: Session,
        account_id: str,
        notification_type: str,
        scope: str,
        now_text: str,
    ) -> NotificationState:
        repo = NotificationStateRepository(session)
        state = repo.get(account_id, notification_type, scope)
        if state is None:
            state = NotificationState(
                account_id=account_id,
                notification_type=notification_type,
                scope=scope,
                armed=1,
                last_notified_at=None,
                last_evaluated_at=None,
                updated_at=now_text,
            )
            repo.add(state)
            session.flush()
        return state

    def _is_cooling(self, state: NotificationState, now: datetime) -> bool:
        if not state.last_notified_at:
            return False
        try:
            last = parse_utc(state.last_notified_at)
        except ValueError:
            return False
        return now - last < COOLDOWN

    def _account_label(self, account: Account, duplicate_names: set[str]) -> str:
        if account.name in duplicate_names:
            suffix = account.id[-4:].upper()
            return f"{account.name} #{suffix}"
        return account.name

    def _format_time(self, iso_value: str | None) -> str:
        if not iso_value:
            return "--"
        try:
            return parse_utc(iso_value).astimezone().strftime("%Y-%m-%d %H:%M")
        except ValueError:
            return iso_value

    @staticmethod
    def _mark_notified(state: NotificationState, now_text: str) -> None:
        state.armed = 0
        state.last_notified_at = now_text
        state.last_evaluated_at = now_text
        state.updated_at = now_text

    @staticmethod
    def _rearm(state: NotificationState, now_text: str) -> None:
        if state.armed != 1:
            state.armed = 1
        state.last_evaluated_at = now_text
        state.updated_at = now_text

    def _make_single(
        self,
        account_id: str,
        label: str,
        notification_type: str,
        body: str,
        now_text: str,
    ) -> dict[str, Any]:
        return {
            "notification_id": self._notification_id_factory(),
            "kind": "single",
            "title": TITLE,
            "body": body,
            "notification_type": notification_type,
            "summary": None,
            "target": {"type": "account", "account_id": account_id},
            "created_at": now_text,
        }

    def _make_summary(
        self,
        items: list[PendingNotification],
        now_text: str,
    ) -> dict[str, Any]:
        counts = {key: 0 for key in TYPE_ORDER}
        for item in items:
            counts[item.notification_type] = counts.get(item.notification_type, 0) + 1
        parts: list[str] = []
        labels = {
            "balance_unavailable": "余额不足",
            "query_failure": "查询失败",
            "credential_error": "凭证异常",
            "quota_low": "套餐额度不足",
            "low_balance": "低余额",
        }
        for key in TYPE_ORDER:
            if counts.get(key, 0) > 0:
                parts.append(f"{labels[key]} {counts[key]}")
        body = f"本次刷新有 {len(items)} 个账号需要关注：" + "、".join(parts)
        return {
            "notification_id": self._notification_id_factory(),
            "kind": "summary",
            "title": TITLE,
            "body": body,
            "notification_type": None,
            "summary": {
                "total": len(items),
                "balance_unavailable": counts["balance_unavailable"],
                "query_failure": counts["query_failure"],
                "credential_error": counts["credential_error"],
                "quota_low": counts["quota_low"],
                "low_balance": counts["low_balance"],
            },
            "target": {"type": "main", "account_id": None},
            "created_at": now_text,
        }

    # ---- round evaluation ----------------------------------------------
    async def evaluate_round(
        self,
        _round_id: str,
        _trigger_source: str,
        outcomes: list[QueryOutcome],
    ) -> None:
        if not outcomes:
            return
        outcomes = [outcome for outcome in outcomes if self.accepts_outcome(outcome)]
        if not outcomes:
            return
        settings = self._settings_service.get_all()
        if not settings["notif_master"]:
            return
        now = self._clock.now()
        now_text = format_utc(now)
        pending: list[PendingNotification] = []
        try:
            with self._database.transaction() as session:
                accounts = AccountRepository(session).list_all()
                account_map = {account.id: account for account in accounts}
                name_counts: dict[str, int] = {}
                for account in accounts:
                    name_counts[account.name] = name_counts.get(account.name, 0) + 1
                duplicates = {name for name, count in name_counts.items() if count > 1}
                status_repo = QueryStatusRepository(session)
                snapshot_repo = SnapshotRepository(session)
                for outcome in outcomes:
                    target_account = account_map.get(outcome.account_id)
                    if target_account is None:
                        continue
                    if outcome.success:
                        item = self._evaluate_success(
                            session,
                            target_account,
                            outcome,
                            settings,
                            duplicates,
                            snapshot_repo,
                            status_repo,
                            now,
                            now_text,
                        )
                    else:
                        item = self._evaluate_failure(
                            session,
                            target_account,
                            outcome,
                            settings,
                            duplicates,
                            status_repo,
                            now,
                            now_text,
                        )
                    if item is not None:
                        pending.append(item)
        except Exception:  # noqa: BLE001 - evaluation failure must not emit notifications
            logger.exception(
                "通知评估失败",
                extra={"event": "notification_evaluate_failed", "fields": {"result": "failed"}},
            )
            return
        if not pending:
            return
        if len(pending) <= 3:
            for item in pending:
                payload = self._make_single(
                    item.account_id,
                    item.label,
                    item.notification_type,
                    item.body,
                    now_text,
                )
                await self._event_publisher.publish_notification(payload)
        else:
            await self._event_publisher.publish_notification(
                self._make_summary(pending, now_text)
            )

    def _evaluate_success(
        self,
        session: Session,
        account: Account,
        outcome: QueryOutcome,
        settings: dict[str, Any],
        duplicates: set[str],
        snapshot_repo: SnapshotRepository,
        status_repo: QueryStatusRepository,
        now: datetime,
        now_text: str,
    ) -> PendingNotification | None:
        label = self._account_label(account, duplicates)
        status = status_repo.get(account.id)
        if status is not None and settings["notif_query_failure"]:
            for state in NotificationStateRepository(session).list_for_account(account.id):
                if state.notification_type == "query_failure":
                    self._rearm(state, now_text)
        if account.data_mode == "quota":
            return self._evaluate_quota_success(
                session,
                account,
                label,
                settings,
                now,
                now_text,
            )
        latest = snapshot_repo.get_latest_with_details(account.id)
        snapshot = latest[0] if latest is not None else None
        details = latest[1] if latest is not None else []

        if settings["notif_balance_unavailable"] and snapshot is not None:
            existing = NotificationStateRepository(session).get(
                account.id, "balance_unavailable", ""
            )
            if snapshot.is_available == 0:
                state = existing or self._get_or_create_state(
                    session,
                    account.id,
                    "balance_unavailable",
                    "",
                    now_text,
                )
                if state.armed == 1 and not self._is_cooling(state, now):
                    self._mark_notified(state, now_text)
                    return PendingNotification(
                        account_id=account.id,
                        label=label,
                        notification_type="balance_unavailable",
                        body=f"「{label}」余额不足，暂不可调用",
                    )
            elif existing is not None:
                self._rearm(existing, now_text)

        if settings["notif_low_balance"] and snapshot is not None and snapshot.is_available == 1:
            low_items = self._evaluate_low_balance(
                session,
                account.id,
                details,
                settings,
                now,
                now_text,
            )
            if low_items:
                parts = []
                for item in low_items:
                    symbol = "¥" if item.currency == "CNY" else "$"
                    parts.append(
                        f"{item.currency} {symbol}{format_money(item.amount)}"
                        f"（阈值 {symbol}{format_money(item.threshold)}）"
                    )
                return PendingNotification(
                    account_id=account.id,
                    label=label,
                    notification_type="low_balance",
                    body=f"「{label}」余额偏低：" + "；".join(parts),
                )
        return None

    def _evaluate_quota_success(
        self,
        session: Session,
        account: Account,
        label: str,
        settings: dict[str, Any],
        now: datetime,
        now_text: str,
    ) -> PendingNotification | None:
        quota_repo = QuotaRepository(session)
        states = NotificationStateRepository(session)
        latest = quota_repo.get_latest_with_windows(account.id)
        if not settings["quota_alert_enabled"]:
            for window in latest[1] if latest is not None else []:
                existing = states.get(account.id, "quota_low", window.window_key)
                if existing is not None:
                    self._rearm(existing, now_text)
            return None
        if latest is None:
            return None
        threshold = parse_decimal(str(settings["quota_alert_remaining_percent"]))
        triggered: list[str] = []
        for window in latest[1]:
            if window.status == "no_limit" or not window.used_percent:
                existing = states.get(account.id, "quota_low", window.window_key)
                if existing is not None:
                    self._rearm(existing, now_text)
                continue
            remaining = Decimal("100") - parse_decimal(window.used_percent)
            if remaining < 0:
                remaining = Decimal("0")
            existing = states.get(account.id, "quota_low", window.window_key)
            if remaining > threshold:
                if existing is not None:
                    self._rearm(existing, now_text)
                continue
            state = existing or self._get_or_create_state(
                session,
                account.id,
                "quota_low",
                window.window_key,
                now_text,
            )
            if state.armed == 1 and not self._is_cooling(state, now):
                self._mark_notified(state, now_text)
                triggered.append(
                    f"{window.window_label}剩余 {format(remaining.normalize(), 'f')}%"
                    f"（阈值 {settings['quota_alert_remaining_percent']}%）"
                )
        if not triggered:
            return None
        return PendingNotification(
            account_id=account.id,
            label=label,
            notification_type="quota_low",
            body=f"「{label}」套餐额度偏低：" + "；".join(triggered),
        )

    def _evaluate_low_balance(
        self,
        session: Session,
        account_id: str,
        details: list[BalanceDetail],
        settings: dict[str, Any],
        now: datetime,
        now_text: str,
    ) -> list[LowBalanceItem]:
        triggers: list[LowBalanceItem] = []
        thresholds = {
            "CNY": settings["threshold_cny"],
            "USD": settings["threshold_usd"],
        }
        present: dict[str, BalanceDetail] = {
            detail.currency: detail for detail in details if detail.currency in ("CNY", "USD")
        }
        states = NotificationStateRepository(session)
        for currency in ("CNY", "USD"):
            threshold_value = parse_decimal(str(thresholds[currency]))
            if threshold_value <= 0:
                existing = states.get(account_id, "low_balance", currency)
                if existing is not None:
                    self._rearm(existing, now_text)
                continue
            detail = present.get(currency)
            if detail is None:
                continue
            amount_value = parse_decimal(detail.total_balance)
            existing = states.get(account_id, "low_balance", currency)
            if amount_value >= threshold_value:
                if existing is not None:
                    self._rearm(existing, now_text)
                continue
            state = existing or self._get_or_create_state(
                session,
                account_id,
                "low_balance",
                currency,
                now_text,
            )
            if state.armed == 1 and not self._is_cooling(state, now):
                self._mark_notified(state, now_text)
                triggers.append(
                    LowBalanceItem(
                        currency=currency,
                        amount=detail.total_balance,
                        threshold=str(thresholds[currency]),
                    )
                )
        return triggers

    def _evaluate_failure(
        self,
        session: Session,
        account: Account,
        outcome: QueryOutcome,
        settings: dict[str, Any],
        duplicates: set[str],
        status_repo: QueryStatusRepository,
        now: datetime,
        now_text: str,
    ) -> PendingNotification | None:
        if not settings["notif_query_failure"]:
            return None
        error_type = outcome.error_type or "RESPONSE_ERROR"
        status = status_repo.get(account.id)
        consecutive = status.consecutive_failures if status is not None else 0
        if error_type == "AUTH_INVALID":
            meets = True
        else:
            meets = consecutive >= 3
        if not meets:
            return None
        state = self._get_or_create_state(
            session,
            account.id,
            "query_failure",
            error_type,
            now_text,
        )
        if state.armed != 1 or self._is_cooling(state, now):
            return None
        self._mark_notified(state, now_text)
        label = self._account_label(account, duplicates)
        last_success = self._format_time(status.last_success_at if status is not None else None)
        message = outcome.message or "平台查询失败"
        return PendingNotification(
            account_id=account.id,
            label=label,
            notification_type="query_failure",
            body=f"「{label}」查询失败：{message}（最后成功：{last_success}）",
        )

    # ---- credential error / recovery -----------------------------------
    async def evaluate_credential_error(self, account_id: str) -> None:
        settings = self._settings_service.get_all()
        if not settings["notif_master"] or not settings["notif_credential_error"]:
            return
        now = self._clock.now()
        now_text = format_utc(now)
        payload: dict[str, Any] | None = None
        try:
            with self._database.transaction() as session:
                accounts = AccountRepository(session).list_all()
                account_map = {account.id: account for account in accounts}
                target_account = account_map.get(account_id)
                if target_account is None:
                    return
                name_counts: dict[str, int] = {}
                for candidate in accounts:
                    name_counts[candidate.name] = name_counts.get(candidate.name, 0) + 1
                duplicates = {name for name, count in name_counts.items() if count > 1}
                state = self._get_or_create_state(
                    session,
                    account_id,
                    "credential_error",
                    "",
                    now_text,
                )
                if state.armed != 1 or self._is_cooling(state, now):
                    return
                self._mark_notified(state, now_text)
                label = self._account_label(target_account, duplicates)
                payload = self._make_single(
                    account_id,
                    label,
                    "credential_error",
                    f"「{label}」凭证无法解密，请重新录入 API Key",
                    now_text,
                )
        except Exception:  # noqa: BLE001
            logger.exception(
                "凭证异常通知评估失败",
                extra={"event": "credential_notification_failed", "fields": {"account_id": account_id}},
            )
            return
        if payload is not None:
            await self._event_publisher.publish_notification(payload)

    async def on_credential_restored(self, account_id: str) -> None:
        now_text = format_utc(self._clock.now())
        try:
            with self._database.transaction() as session:
                state = NotificationStateRepository(session).get(
                    account_id, "credential_error", ""
                )
                if state is not None:
                    self._rearm(state, now_text)
        except Exception:  # noqa: BLE001
            logger.exception("凭证恢复后重置通知状态失败")

    # Kept for scheduler filtering symmetry; only auto triggers are evaluated.
    @staticmethod
    def accepts_outcome(outcome: QueryOutcome) -> bool:
        return outcome.trigger_source in AUTO_TRIGGERS
