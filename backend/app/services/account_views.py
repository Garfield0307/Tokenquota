"""Account view assembly shared by account, refresh and floating services."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import Clock, parse_utc
from app.models.account import Account
from app.models.balance_detail import BalanceDetail
from app.models.balance_snapshot import BalanceSnapshot
from app.models.quota import QuotaSnapshot, QuotaWindow
from app.repositories.accounts import QueryStatusRepository
from app.repositories.quota import QuotaRepository
from app.repositories.snapshots import SnapshotRepository

STATUS_LABELS: dict[str, str] = {
    "normal": "正常",
    "refreshing": "刷新中",
    "update_failed": "更新失败",
    "never_success": "查询失败",
    "balance_unavailable": "余额不足",
    "disabled": "已禁用",
    "credential_error": "凭证异常",
}

PLATFORM_NAMES: dict[str, str] = {
    "deepseek": "DeepSeek",
    "moonshot": "月之暗面 Kimi",
    "stepfun": "阶跃星辰",
    "minimax": "MiniMax",
}


def platform_name(platform: str) -> str:
    return PLATFORM_NAMES.get(platform, platform)


def data_mode_label(platform: str, data_mode: str) -> str:
    if data_mode == "quota":
        return "M Plan 套餐" if platform == "minimax" else "套餐配额"
    if platform == "minimax":
        return "按量钱包余额"
    return "钱包余额"


def derive_status(
    account: Account,
    last_query_status: str,
    has_snapshot: bool,
    is_refreshing: bool,
    *,
    balance_unavailable: bool = False,
) -> str:
    if account.credential_status == "decrypt_failed":
        return "credential_error"
    if not account.enabled:
        return "disabled"
    if is_refreshing:
        return "refreshing"
    if last_query_status == "FAILED":
        return "never_success" if not has_snapshot else "update_failed"
    if balance_unavailable:
        return "balance_unavailable"
    return "normal"


def serialize_balances(details: list[BalanceDetail]) -> list[dict[str, str]]:
    return [
        {
            "currency": detail.currency,
            "total_balance": detail.total_balance,
            "granted_balance": detail.granted_balance,
            "topped_up_balance": detail.topped_up_balance,
        }
        for detail in details
    ]


def serialize_snapshot(
    snapshot: BalanceSnapshot | None,
    details: list[BalanceDetail],
) -> dict[str, Any] | None:
    if snapshot is None:
        return None
    return {
        "id": snapshot.id,
        "fetched_at": snapshot.fetched_at,
        "trigger_source": snapshot.trigger_source,
        "is_available": bool(snapshot.is_available),
        "balances": serialize_balances(details),
    }


def serialize_quota_window(window: QuotaWindow) -> dict[str, Any]:
    return {
        "window_key": window.window_key,
        "window_label": window.window_label,
        "unit": window.unit,
        "limit_value": window.limit_value,
        "used_value": window.used_value,
        "remaining_value": window.remaining_value,
        "used_percent": window.used_percent,
        "status": window.status,
        "reset_at": window.reset_at,
    }


def serialize_quota_snapshot(
    snapshot: QuotaSnapshot | None,
    windows: list[QuotaWindow],
) -> dict[str, Any] | None:
    if snapshot is None:
        return None
    return {
        "id": snapshot.id,
        "fetched_at": snapshot.fetched_at,
        "trigger_source": snapshot.trigger_source,
        "plan_name": snapshot.plan_name,
        "plan_level": snapshot.plan_level,
        "status": snapshot.status,
        "windows": [serialize_quota_window(window) for window in windows],
    }


def _historical_currencies(session: Session, account_id: str) -> list[str]:
    statement = (
        select(BalanceDetail.currency)
        .join(BalanceSnapshot, BalanceDetail.snapshot_id == BalanceSnapshot.id)
        .where(BalanceSnapshot.account_id == account_id)
        .distinct()
    )
    return [str(value) for value in session.scalars(statement).all()]


def ordered_currencies(
    session: Session,
    account_id: str,
    latest_details: list[BalanceDetail],
) -> list[str]:
    latest_order = [detail.currency for detail in latest_details]
    historical = _historical_currencies(session, account_id)
    extra = sorted(currency for currency in historical if currency not in latest_order)
    return latest_order + extra


def build_account_view(
    session: Session,
    account: Account,
    *,
    clock: Clock,
    refresh_interval_minutes: int,
    is_refreshing: bool,
    include_detail: bool = False,
) -> dict[str, Any]:
    status_repo = QueryStatusRepository(session)
    snapshot_repo = SnapshotRepository(session)
    quota_repo = QuotaRepository(session)
    query_status = status_repo.get(account.id)
    data_mode = account.data_mode or "balance"

    latest_snapshot: dict[str, Any] | None = None
    latest_quota: dict[str, Any] | None = None
    details: list[BalanceDetail] = []
    quota_windows: list[QuotaWindow] = []

    if data_mode == "quota":
        latest_quota_pair = quota_repo.get_latest_with_windows(account.id)
        if latest_quota_pair is not None:
            quota_windows = latest_quota_pair[1]
            latest_quota = serialize_quota_snapshot(latest_quota_pair[0], quota_windows)
        has_snapshot = latest_quota_pair is not None
    else:
        latest = snapshot_repo.get_latest_with_details(account.id)
        if latest is not None:
            details = latest[1]
            latest_snapshot = serialize_snapshot(latest[0], details)
        has_snapshot = latest is not None

    last_query_status = query_status.last_query_status if query_status else "UNKNOWN"
    balance_unavailable = bool(
        latest_snapshot is not None and not latest_snapshot.get("is_available", True)
    )
    status = derive_status(
        account,
        last_query_status,
        has_snapshot,
        is_refreshing,
        balance_unavailable=balance_unavailable,
    )

    last_success_at = query_status.last_success_at if query_status else None
    data_stale = False
    if account.enabled and account.credential_status == "normal" and last_success_at:
        try:
            last_success = parse_utc(last_success_at)
            age = (clock.now() - last_success).total_seconds()
            data_stale = age > 2 * refresh_interval_minutes * 60
        except ValueError:
            data_stale = False

    last4 = account.api_key_last4
    api_key_masked = f"sk-****{last4}" if len(last4) == 4 else "****"

    latest_fetched_at = None
    if latest_snapshot is not None:
        latest_fetched_at = latest_snapshot.get("fetched_at")
    elif latest_quota is not None:
        latest_fetched_at = latest_quota.get("fetched_at")

    view: dict[str, Any] = {
        "id": account.id,
        "name": account.name,
        "platform": account.platform,
        "platform_name": platform_name(account.platform),
        "data_mode": data_mode,
        "data_mode_label": data_mode_label(account.platform, data_mode),
        "api_key_masked": api_key_masked,
        "enabled": bool(account.enabled),
        "credential_status": account.credential_status,
        "status": status,
        "status_label": STATUS_LABELS[status],
        "is_refreshing": is_refreshing,
        "data_stale": data_stale,
        "last_query_status": last_query_status,
        "last_error_type": query_status.last_error_type if query_status else None,
        "last_error_message": query_status.last_error_message if query_status else None,
        "consecutive_failures": query_status.consecutive_failures if query_status else 0,
        "last_success_at": last_success_at,
        "next_refresh_at": query_status.next_refresh_at if query_status else None,
        "created_at": account.created_at,
        "updated_at": account.updated_at,
        "key_updated_at": account.key_updated_at,
        "latest_snapshot": latest_snapshot,
        "latest_quota": latest_quota,
        "latest_fetched_at": latest_fetched_at,
    }
    if include_detail:
        if data_mode == "quota":
            seen: list[str] = []
            for window in quota_windows:
                if window.window_key not in seen:
                    seen.append(window.window_key)
            view["currencies"] = []
            view["windows"] = seen
        else:
            view["currencies"] = ordered_currencies(session, account.id, details)
            view["windows"] = []
        view["last_started_at"] = query_status.last_started_at if query_status else None
        view["last_finished_at"] = query_status.last_finished_at if query_status else None
        view["last_trigger_source"] = query_status.last_trigger_source if query_status else None
    return view
