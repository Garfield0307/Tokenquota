"""Refresh rounds, scheduling, single-flight execution and retry handling."""

from __future__ import annotations

import asyncio
import logging
import math
import secrets
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select

from app.adapters.base import BalanceResult, DataMode, ErrorInfo, ErrorType, QuotaResult
from app.adapters.registry import PlatformRegistry
from app.core.clock import Clock, format_utc, parse_utc
from app.core.dpapi import CryptoProvider
from app.core.errors import (
    AccountDisabledError,
    AccountNotFoundError,
    CredentialAbnormalError,
    DomainError,
    NoRefreshCandidateError,
    RefreshInProgressError,
    RefreshTooSoonError,
)
from app.core.events import EventPublisher
from app.db.engine import Database
from app.models.account import Account
from app.models.balance_detail import BalanceDetail
from app.models.balance_snapshot import BalanceSnapshot
from app.models.query_status import QueryStatus
from app.models.quota import QuotaSnapshot, QuotaWindow
from app.repositories.accounts import AccountRepository, QueryStatusRepository
from app.services.account_views import build_account_view
from app.services.settings import SettingsService

logger = logging.getLogger("tokenquota.refresh")

AUTO_TRIGGERS = frozenset({"scheduled", "startup", "wake"})
MIN_INTERVAL_SECONDS = 30
MAX_CONCURRENCY = 3
SCHEDULED_WINDOW_SECONDS = 60
TERMINAL_STATES = frozenset({"success", "failed", "skipped"})


@dataclass
class QueryOutcome:
    account_id: str
    name: str
    success: bool
    trigger_source: str
    error_type: str | None = None
    message: str | None = None


@dataclass
class RoundTask:
    account_id: str
    name: str
    state: str = "pending"
    error_type: str | None = None
    message: str | None = None
    skip_reason: str | None = None
    origin_trigger_source: str | None = None


@dataclass
class Round:
    round_id: str
    trigger_source: str
    window_end: datetime | None = None
    tasks: dict[str, RoundTask] = field(default_factory=dict)
    started_at: str = ""
    finished_at: str | None = None
    notification_outcomes: list[QueryOutcome] = field(default_factory=list)


@dataclass
class Execution:
    account_id: str
    name: str
    origin_round_id: str
    trigger_source: str
    observers: list[tuple[Round, RoundTask]] = field(default_factory=list)
    attempts: int = 0
    state: str = "running"
    last_started_at: datetime | None = None
    retry_at: datetime | None = None
    pending_result: BalanceResult | QuotaResult | None = None
    attempt_task: asyncio.Task[BalanceResult | QuotaResult | None] | None = None
    platform: str = "deepseek"
    data_mode: DataMode = "balance"


class SchedulerService:
    def __init__(
        self,
        database: Database,
        clock: Clock,
        crypto: CryptoProvider,
        registry: PlatformRegistry,
        settings_service: SettingsService,
        event_publisher: EventPublisher,
        *,
        round_id_factory: Callable[[], str] | None = None,
        startup_delay_seconds: float = 3.0,
        tick_interval_seconds: float = 1.0,
    ) -> None:
        self._database = database
        self._clock = clock
        self._crypto = crypto
        self._registry = registry
        self._settings_service = settings_service
        self._event_publisher = event_publisher
        self._round_id_factory = round_id_factory or self._new_round_id
        self._startup_delay_seconds = startup_delay_seconds
        self._tick_interval_seconds = tick_interval_seconds
        self._rounds: dict[str, Round] = {}
        self._executions: dict[str, Execution] = {}
        self._last_result: dict[str, Any] | None = None
        self._collecting_scheduled_round_id: str | None = None
        self._tick_lock = asyncio.Lock()
        self._background_tasks: list[asyncio.Task[Any]] = []
        self._stopped = False
        self._notification_evaluator: (
            Callable[[str, str, list[QueryOutcome]], Awaitable[None]] | None
        ) = None
        self._query_finished_listeners: list[Callable[[str, str], Awaitable[None]]] = []

    @staticmethod
    def _new_round_id() -> str:
        return f"rnd_{secrets.token_hex(12).upper()}"

    # ---- wiring ---------------------------------------------------------
    def set_notification_evaluator(
        self,
        evaluator: Callable[[str, str, list[QueryOutcome]], Awaitable[None]] | None,
    ) -> None:
        self._notification_evaluator = evaluator

    def add_query_finished_listener(
        self,
        listener: Callable[[str, str], Awaitable[None]],
    ) -> None:
        self._query_finished_listeners.append(listener)

    def refreshing_accounts(self) -> set[str]:
        return set(self._executions.keys())

    # ---- lifecycle ------------------------------------------------------
    def start(self, task_manager: Any) -> None:
        if self._background_tasks:
            return
        self._stopped = False
        loop_task = task_manager.create_task(self._run_loop(), name="scheduler-loop")
        startup_task = task_manager.create_task(self._startup_task(), name="scheduler-startup")
        self._background_tasks = [loop_task, startup_task]

    async def _run_loop(self) -> None:
        while not self._stopped:
            await self.tick()
            await asyncio.sleep(self._tick_interval_seconds)

    async def _startup_task(self) -> None:
        try:
            await asyncio.sleep(self._startup_delay_seconds)
        except asyncio.CancelledError:
            return
        if self._stopped:
            return
        await self.create_startup_round()
        await self.tick()

    async def stop(self) -> None:
        self._stopped = True
        tasks: list[asyncio.Task[Any]] = []
        for task in self._background_tasks:
            task.cancel()
            tasks.append(task)
        for execution in list(self._executions.values()):
            if execution.attempt_task is not None and not execution.attempt_task.done():
                execution.attempt_task.cancel()
                tasks.append(execution.attempt_task)
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._background_tasks.clear()
        self._executions.clear()
        self._rounds.clear()
        self._collecting_scheduled_round_id = None

    # ---- round snapshots ------------------------------------------------
    @staticmethod
    def round_snapshot(round_obj: Round) -> dict[str, Any]:
        success = sum(1 for task in round_obj.tasks.values() if task.state == "success")
        failed = sum(1 for task in round_obj.tasks.values() if task.state == "failed")
        skipped = sum(1 for task in round_obj.tasks.values() if task.state == "skipped")
        running = sum(
            1 for task in round_obj.tasks.values() if task.state in ("running", "waiting")
        )
        completed = round_obj.finished_at is not None
        return {
            "round_id": round_obj.round_id,
            "trigger_source": round_obj.trigger_source,
            "status": "completed" if completed else "running",
            "total": len(round_obj.tasks),
            "processed": success + failed + skipped,
            "success": success,
            "failed": failed,
            "skipped": skipped,
            "running": running,
            "started_at": round_obj.started_at,
            "finished_at": round_obj.finished_at,
        }

    def _round_result(self, round_obj: Round) -> dict[str, Any]:
        failures: list[dict[str, Any]] = []
        skips: list[dict[str, Any]] = []
        for task in round_obj.tasks.values():
            if task.state == "failed":
                failures.append(
                    {
                        "account_id": task.account_id,
                        "name": task.name,
                        "error_type": task.error_type or "RESPONSE_ERROR",
                        "message": task.message or "平台接口返回异常",
                    }
                )
            elif task.state == "skipped":
                skips.append(
                    {
                        "account_id": task.account_id,
                        "name": task.name,
                        "reason": task.skip_reason or "too_soon",
                    }
                )
        failure_summary: dict[str, int] = {}
        for item in failures:
            key = str(item["error_type"])
            failure_summary[key] = failure_summary.get(key, 0) + 1
        skip_summary: dict[str, int] = {}
        for item in skips:
            key = str(item["reason"])
            skip_summary[key] = skip_summary.get(key, 0) + 1
        success = sum(1 for task in round_obj.tasks.values() if task.state == "success")
        return {
            "round_id": round_obj.round_id,
            "trigger_source": round_obj.trigger_source,
            "status": "completed",
            "total": len(round_obj.tasks),
            "success": success,
            "failed": len(failures),
            "skipped": len(skips),
            "started_at": round_obj.started_at,
            "finished_at": round_obj.finished_at,
            "failures": failures,
            "skips": skips,
            "failure_summary": failure_summary,
            "skip_summary": skip_summary,
        }

    # ---- public queries / triggers -------------------------------------
    def get_status(self) -> dict[str, Any]:
        rounds = sorted(
            self._rounds.values(),
            key=lambda item: item.started_at,
            reverse=True,
        )
        return {
            "active": bool(rounds),
            "rounds": [self.round_snapshot(item) for item in rounds],
        }

    def get_last_result(self) -> dict[str, Any]:
        return {"result": self._last_result}

    def _available_accounts(self) -> list[Account]:
        with self._database.session() as session:
            accounts = AccountRepository(session).list_all()
            return [
                account
                for account in accounts
                if account.enabled and account.credential_status == "normal"
            ]

    async def _create_round(
        self,
        trigger_source: str,
        candidates: list[Account],
        *,
        existing_skips: set[str] | None = None,
        window_end: datetime | None = None,
    ) -> Round:
        now = self._clock.now()
        round_obj = Round(
            round_id=self._round_id_factory(),
            trigger_source=trigger_source,
            window_end=window_end,
            started_at=format_utc(now),
        )
        for account in candidates:
            task = RoundTask(account_id=account.id, name=account.name)
            if existing_skips and account.id in existing_skips:
                task.state = "skipped"
                task.skip_reason = "too_soon"
                task.origin_trigger_source = trigger_source
            round_obj.tasks[account.id] = task
        self._rounds[round_obj.round_id] = round_obj
        await self._event_publisher.publish_refresh_progress(self.round_snapshot(round_obj))
        return round_obj

    def _active_manual_global(self) -> Round | None:
        for round_obj in self._rounds.values():
            if round_obj.trigger_source == "manual_global":
                return round_obj
        return None

    async def create_manual_global(self) -> Round:
        existing = self._active_manual_global()
        if existing is not None:
            raise RefreshInProgressError(data={"round_id": existing.round_id})
        accounts = self._available_accounts()
        if not accounts:
            raise NoRefreshCandidateError()
        now = self._clock.now()
        skips: set[str] = set()
        with self._database.session() as session:
            status_repo = QueryStatusRepository(session)
            for account in accounts:
                if account.id in self._executions:
                    continue
                status = status_repo.get(account.id)
                if status and status.last_started_at:
                    try:
                        last_started = parse_utc(status.last_started_at)
                    except ValueError:
                        continue
                    if (now - last_started).total_seconds() < MIN_INTERVAL_SECONDS:
                        skips.add(account.id)
        round_obj = await self._create_round("manual_global", accounts, existing_skips=skips)
        await self.tick()
        return round_obj

    async def create_manual_single(self, account_id: str) -> Round:
        now = self._clock.now()
        with self._database.session() as session:
            account = AccountRepository(session).get_by_id(account_id)
            if account is None:
                raise AccountNotFoundError()
            if not account.enabled:
                raise AccountDisabledError()
            if account.credential_status != "normal":
                raise CredentialAbnormalError()
            status = QueryStatusRepository(session).get(account_id)
            last_started: datetime | None = None
            if status and status.last_started_at:
                try:
                    last_started = parse_utc(status.last_started_at)
                except ValueError:
                    last_started = None

        execution = self._executions.get(account_id)
        if execution is not None:
            raise RefreshInProgressError(
                data={"account_id": account_id, "round_id": execution.origin_round_id}
            )
        if last_started is not None:
            elapsed = (now - last_started).total_seconds()
            if elapsed < MIN_INTERVAL_SECONDS:
                remaining = math.ceil(MIN_INTERVAL_SECONDS - elapsed)
                next_allowed = format_utc(last_started + timedelta(seconds=MIN_INTERVAL_SECONDS))
                raise RefreshTooSoonError(
                    data={
                        "account_id": account_id,
                        "retry_after_seconds": remaining,
                        "next_allowed_at": next_allowed,
                    }
                )
        round_obj = await self._create_round("manual_single", [account])
        await self.tick()
        return round_obj

    async def create_startup_round(self) -> Round | None:
        accounts = self._available_accounts()
        if not accounts:
            return None
        round_obj = await self._create_round("startup", accounts)
        await self.tick()
        return round_obj

    async def create_wake_round(self) -> tuple[bool, Round | None]:
        now = self._clock.now()
        due_accounts: list[Account] = []
        with self._database.session() as session:
            accounts = AccountRepository(session).list_all()
            status_repo = QueryStatusRepository(session)
            for account in accounts:
                if not account.enabled or account.credential_status != "normal":
                    continue
                status = status_repo.get(account.id)
                if status is None or status.next_refresh_at is None:
                    due_accounts.append(account)
                    continue
                try:
                    due_at = parse_utc(status.next_refresh_at)
                except ValueError:
                    due_accounts.append(account)
                    continue
                if due_at <= now:
                    due_accounts.append(account)
        if not due_accounts:
            return False, None
        round_obj = await self._create_round("wake", due_accounts)
        await self.tick()
        return True, round_obj

    # ---- settings / account hooks --------------------------------------
    async def set_refresh_interval(self, minutes: int) -> None:
        interval = timedelta(minutes=minutes)
        with self._database.transaction() as session:
            statuses = list(session.scalars(select(QueryStatus)).all())
            for status in statuses:
                if status.last_finished_at:
                    try:
                        finished = parse_utc(status.last_finished_at)
                    except ValueError:
                        continue
                    status.next_refresh_at = format_utc(finished + interval)
                    status.updated_at = format_utc(self._clock.now())

    async def on_account_changed(self, account_id: str, action: str) -> None:
        if action != "deleted":
            return
        affected_rounds: set[str] = set()
        for round_obj in list(self._rounds.values()):
            if account_id in round_obj.tasks:
                del round_obj.tasks[account_id]
                affected_rounds.add(round_obj.round_id)
        execution = self._executions.pop(account_id, None)
        if execution is not None:
            if execution.attempt_task is not None and not execution.attempt_task.done():
                execution.attempt_task.cancel()
            for round_obj, _task in execution.observers:
                if round_obj.round_id in self._rounds and account_id in round_obj.tasks:
                    del round_obj.tasks[account_id]
                    affected_rounds.add(round_obj.round_id)
        for round_id in affected_rounds:
            found_round = self._rounds.get(round_id)
            if found_round is None:
                continue
            await self._event_publisher.publish_refresh_progress(
                self.round_snapshot(found_round)
            )
        for round_id in affected_rounds:
            found_round = self._rounds.get(round_id)
            if found_round is not None:
                await self._try_finalize_round(found_round, self._clock.now())

    # ---- scheduling loop -----------------------------------------------
    def _account_busy(self, account_id: str) -> bool:
        if account_id in self._executions:
            return True
        for round_obj in self._rounds.values():
            task = round_obj.tasks.get(account_id)
            if task is not None and task.state not in TERMINAL_STATES:
                return True
        return False

    async def _schedule_due_accounts(self, now: datetime) -> None:
        collecting: Round | None = None
        if self._collecting_scheduled_round_id is not None:
            candidate = self._rounds.get(self._collecting_scheduled_round_id)
            if candidate is not None and candidate.window_end is not None and now < candidate.window_end:
                collecting = candidate
            else:
                self._collecting_scheduled_round_id = None
        due: list[Account] = []
        with self._database.session() as session:
            accounts = AccountRepository(session).list_all()
            status_repo = QueryStatusRepository(session)
            for account in accounts:
                if not account.enabled or account.credential_status != "normal":
                    continue
                if self._account_busy(account.id):
                    continue
                status = status_repo.get(account.id)
                if status is None or status.next_refresh_at is None:
                    due.append(account)
                    continue
                try:
                    due_at = parse_utc(status.next_refresh_at)
                except ValueError:
                    due.append(account)
                    continue
                if due_at <= now:
                    due.append(account)
        if not due:
            return
        if collecting is not None:
            added = False
            for account in due:
                if account.id in collecting.tasks:
                    continue
                collecting.tasks[account.id] = RoundTask(
                    account_id=account.id,
                    name=account.name,
                )
                added = True
            if added:
                await self._event_publisher.publish_refresh_progress(
                    self.round_snapshot(collecting)
                )
            return
        window_end = now + timedelta(seconds=SCHEDULED_WINDOW_SECONDS)
        round_obj = await self._create_round("scheduled", due, window_end=window_end)
        self._collecting_scheduled_round_id = round_obj.round_id

    # ---- launching ------------------------------------------------------
    def _set_task_state(
        self,
        task: RoundTask,
        state: str,
        *,
        error_type: str | None = None,
        message: str | None = None,
        skip_reason: str | None = None,
        trigger_source: str | None = None,
    ) -> None:
        task.state = state
        task.error_type = error_type
        task.message = message
        task.skip_reason = skip_reason
        if trigger_source is not None:
            task.origin_trigger_source = trigger_source

    async def _launch_ready_tasks(self, now: datetime) -> None:
        if len(self._executions) >= MAX_CONCURRENCY:
            return
        # Manual tasks are preferred over scheduled/startup/wake tasks.
        order = {"manual_global": 0, "manual_single": 0, "startup": 1, "wake": 1, "scheduled": 2}
        rounds = sorted(
            self._rounds.values(),
            key=lambda item: (order.get(item.trigger_source, 9), item.started_at),
        )
        interval_minutes = self._settings_service.get_refresh_interval_minutes()
        interval_seconds = interval_minutes * 60
        for round_obj in rounds:
            if len(self._executions) >= MAX_CONCURRENCY:
                break
            for task in list(round_obj.tasks.values()):
                if len(self._executions) >= MAX_CONCURRENCY:
                    break
                if task.state != "pending":
                    continue
                account = self._load_account(task.account_id)
                if account is None:
                    await self._remove_round_task(round_obj, task.account_id, now)
                    continue
                if not account.enabled or account.credential_status != "normal":
                    await self._remove_round_task(round_obj, task.account_id, now)
                    continue
                execution = self._executions.get(task.account_id)
                if execution is not None:
                    task.state = "running"
                    task.origin_trigger_source = execution.trigger_source
                    execution.observers.append((round_obj, task))
                    await self._event_publisher.publish_refresh_progress(
                        self.round_snapshot(round_obj)
                    )
                    continue
                last_started = self._last_started_at(task.account_id)
                if last_started is not None:
                    elapsed = (now - last_started).total_seconds()
                    if elapsed < MIN_INTERVAL_SECONDS:
                        if round_obj.trigger_source in ("manual_global", "manual_single"):
                            self._set_task_state(
                                task,
                                "skipped",
                                skip_reason="too_soon",
                                trigger_source=round_obj.trigger_source,
                            )
                            await self._event_publisher.publish_refresh_progress(
                                self.round_snapshot(round_obj)
                            )
                            continue
                        remaining = MIN_INTERVAL_SECONDS - elapsed
                        if remaining > interval_seconds:
                            self._set_task_state(
                                task,
                                "skipped",
                                skip_reason="too_soon",
                                trigger_source=round_obj.trigger_source,
                            )
                            await self._event_publisher.publish_refresh_progress(
                                self.round_snapshot(round_obj)
                            )
                        continue
                new_execution = Execution(
                    account_id=task.account_id,
                    name=task.name,
                    origin_round_id=round_obj.round_id,
                    trigger_source=round_obj.trigger_source,
                    observers=[(round_obj, task)],
                    platform=account.platform,
                    data_mode="quota" if account.data_mode == "quota" else "balance",
                )
                task.state = "running"
                task.origin_trigger_source = round_obj.trigger_source
                self._executions[task.account_id] = new_execution
                await self._start_attempt(new_execution)
                await self._event_publisher.publish_refresh_progress(
                    self.round_snapshot(round_obj)
                )

    async def _remove_round_task(self, round_obj: Round, account_id: str, now: datetime) -> None:
        if account_id in round_obj.tasks:
            del round_obj.tasks[account_id]
            await self._event_publisher.publish_refresh_progress(
                self.round_snapshot(round_obj)
            )
            await self._try_finalize_round(round_obj, now)

    def _load_account(self, account_id: str) -> Account | None:
        with self._database.session() as session:
            return AccountRepository(session).get_by_id(account_id)

    def _last_started_at(self, account_id: str) -> datetime | None:
        with self._database.session() as session:
            status = QueryStatusRepository(session).get(account_id)
            if status is None or not status.last_started_at:
                return None
            try:
                return parse_utc(status.last_started_at)
            except ValueError:
                return None

    async def _start_attempt(self, execution: Execution) -> None:
        now = self._clock.now()
        execution.attempts += 1
        execution.last_started_at = now
        execution.state = "running"
        execution.retry_at = None
        execution.pending_result = None
        try:
            with self._database.transaction() as session:
                account = AccountRepository(session).get_by_id(execution.account_id)
                if account is None:
                    raise AccountNotFoundError()
                status_repo = QueryStatusRepository(session)
                status = status_repo.get(execution.account_id)
                if status is None:
                    status = QueryStatus(
                        account_id=execution.account_id,
                        last_query_status="UNKNOWN",
                        consecutive_failures=0,
                        updated_at=format_utc(now),
                    )
                    status_repo.add(status)
                status.last_started_at = format_utc(now)
                status.last_trigger_source = execution.trigger_source
                status.updated_at = format_utc(now)
        except AccountNotFoundError:
            await self._drop_execution_without_result(execution)
            return
        except Exception:  # noqa: BLE001 - keep scheduler alive; failed attempt becomes error result
            logger.exception("无法记录查询开始时间")
        execution.attempt_task = asyncio.create_task(self._call_adapter(execution))

    async def _call_adapter(
        self,
        execution: Execution,
    ) -> BalanceResult | QuotaResult | None:
        with self._database.session() as session:
            account = AccountRepository(session).get_by_id(execution.account_id)
            if account is None:
                return None
            cipher = account.api_key_cipher
            platform = account.platform
            mode: DataMode = "quota" if account.data_mode == "quota" else "balance"
        execution.platform = platform
        execution.data_mode = mode
        try:
            api_key = self._crypto.decrypt(cipher)
        except Exception:  # noqa: BLE001
            return self._failure_result(execution, "凭证无法解密，请重新录入 API Key")
        try:
            adapter = self._registry.get(platform, mode)
            if mode == "quota":
                return await adapter.fetch_quota(execution.account_id, api_key)
            return await adapter.fetch_balance(execution.account_id, api_key)
        except DomainError as exc:
            return self._failure_result(execution, exc.message)
        except Exception:  # noqa: BLE001 - adapter must not crash scheduler
            logger.exception("平台查询出现未预期异常")
            return self._failure_result(execution, "平台接口返回异常")

    def _failure_result(
        self,
        execution: Execution,
        message: str,
    ) -> BalanceResult | QuotaResult:
        fetched_at = format_utc(self._clock.now())
        error = ErrorInfo(ErrorType.RESPONSE_ERROR, message)
        if execution.data_mode == "quota":
            return QuotaResult(
                platform=execution.platform,
                account_id=execution.account_id,
                query_status="FAILED",
                fetched_at=fetched_at,
                error=error,
            )
        return BalanceResult(
            platform=execution.platform,
            account_id=execution.account_id,
            query_status="FAILED",
            fetched_at=fetched_at,
            is_available=None,
            balances=[],
            error=error,
        )

    # ---- polling / completion ------------------------------------------
    async def _poll_attempts(self, now: datetime) -> None:
        for execution in list(self._executions.values()):
            if execution.state == "retry_wait":
                if execution.retry_at is not None and now >= execution.retry_at:
                    await self._start_attempt(execution)
                continue
            task = execution.attempt_task
            if task is None or not task.done():
                continue
            try:
                result = task.result()
            except asyncio.CancelledError:
                continue
            except Exception:  # noqa: BLE001
                result = self._failure_result(execution, "平台接口返回异常")
            if result is None:
                await self._drop_execution_without_result(execution)
                continue
            if result.success:
                await self._complete_success(execution, result, now)
                continue
            retryable = self._is_retryable(result.error)
            if retryable and execution.attempts < 2:
                execution.state = "retry_wait"
                execution.pending_result = result
                last_started = execution.last_started_at or now
                execution.retry_at = last_started + timedelta(seconds=MIN_INTERVAL_SECONDS)
                continue
            await self._complete_failure(execution, result, now)

    @staticmethod
    def _is_retryable(error: ErrorInfo | None) -> bool:
        if error is None:
            return False
        if error.type == ErrorType.NETWORK_ERROR:
            return True
        return (
            error.type == ErrorType.RESPONSE_ERROR
            and error.http_status is not None
            and 500 <= error.http_status < 600
        )

    async def _complete_success(
        self,
        execution: Execution,
        result: BalanceResult | QuotaResult,
        now: datetime,
    ) -> None:
        del now
        interval_minutes = self._settings_service.get_refresh_interval_minutes()
        fetched_at = result.fetched_at
        try:
            with self._database.transaction() as session:
                account = AccountRepository(session).get_by_id(execution.account_id)
                if account is None:
                    await self._drop_execution_without_result(execution)
                    return
                status_repo = QueryStatusRepository(session)
                status = status_repo.get(execution.account_id)
                if status is None:
                    status = QueryStatus(
                        account_id=execution.account_id,
                        last_query_status="UNKNOWN",
                        consecutive_failures=0,
                        updated_at=fetched_at,
                    )
                    status_repo.add(status)
                if isinstance(result, QuotaResult):
                    quota_snapshot = QuotaSnapshot(
                        account_id=execution.account_id,
                        fetched_at=fetched_at,
                        trigger_source=execution.trigger_source,
                        plan_name=result.plan_name,
                        plan_level=result.plan_level,
                        status=result.status,
                        created_at=fetched_at,
                    )
                    session.add(quota_snapshot)
                    session.flush()
                    for index, window_entry in enumerate(result.windows):
                        session.add(
                            QuotaWindow(
                                snapshot_id=quota_snapshot.id,
                                window_key=window_entry.window_key,
                                window_label=window_entry.window_label,
                                unit=window_entry.unit,
                                limit_value=window_entry.limit_value,
                                used_value=window_entry.used_value,
                                remaining_value=window_entry.remaining_value,
                                used_percent=window_entry.used_percent,
                                status=window_entry.status,
                                reset_at=window_entry.reset_at,
                                sort_order=index,
                            )
                        )
                else:
                    snapshot = BalanceSnapshot(
                        account_id=execution.account_id,
                        fetched_at=fetched_at,
                        trigger_source=execution.trigger_source,
                        is_available=1 if result.is_available else 0,
                        created_at=fetched_at,
                    )
                    session.add(snapshot)
                    session.flush()
                    for index, balance_entry in enumerate(result.balances):
                        session.add(
                            BalanceDetail(
                                snapshot_id=snapshot.id,
                                currency=balance_entry.currency,
                                total_balance=balance_entry.total_balance,
                                granted_balance=balance_entry.granted_balance,
                                topped_up_balance=balance_entry.topped_up_balance,
                                sort_order=index,
                            )
                        )
                finished = parse_utc(fetched_at)
                status.last_finished_at = fetched_at
                status.last_success_at = fetched_at
                status.last_query_status = "SUCCESS"
                status.last_error_type = None
                status.last_error_message = None
                status.consecutive_failures = 0
                status.last_trigger_source = execution.trigger_source
                status.next_refresh_at = format_utc(
                    finished + timedelta(minutes=interval_minutes)
                )
                status.updated_at = fetched_at
        except Exception:  # noqa: BLE001 - storage save failed
            logger.exception(
                "快照写入失败",
                extra={
                    "event": "storage_save_failed",
                    "fields": {"account_id": execution.account_id, "result": "failed"},
                },
            )
            await self._write_refresh_failure_time_only(execution, result.fetched_at)
            self._executions.pop(execution.account_id, None)
            await self._finish_observers(
                execution,
                "failed",
                error_type="RESPONSE_ERROR",
                message="数据保存失败",
            )
            return

        self._executions.pop(execution.account_id, None)
        await self._emit_query_finished(execution.account_id)
        await self._finish_observers(execution, "success")

    async def _write_refresh_failure_time_only(
        self,
        execution: Execution,
        finished_at: str,
    ) -> None:
        interval_minutes = self._settings_service.get_refresh_interval_minutes()
        try:
            finished = parse_utc(finished_at)
        except ValueError:
            finished = self._clock.now()
        try:
            with self._database.transaction() as session:
                status = QueryStatusRepository(session).get(execution.account_id)
                if status is None:
                    return
                status.last_finished_at = finished_at
                status.next_refresh_at = format_utc(
                    finished + timedelta(minutes=interval_minutes)
                )
                status.updated_at = finished_at
        except Exception:  # noqa: BLE001
            logger.exception("更新下一轮刷新时间失败")

    async def _complete_failure(
        self,
        execution: Execution,
        result: BalanceResult | QuotaResult,
        now: datetime,
    ) -> None:
        del now
        finished_at = result.fetched_at
        try:
            finished = parse_utc(finished_at)
        except ValueError:
            finished = self._clock.now()
        interval_minutes = self._settings_service.get_refresh_interval_minutes()
        error = result.error or ErrorInfo(ErrorType.RESPONSE_ERROR, "平台查询失败")
        auto = execution.trigger_source in AUTO_TRIGGERS
        removed = False
        try:
            with self._database.transaction() as session:
                account = AccountRepository(session).get_by_id(execution.account_id)
                if account is None:
                    removed = True
                else:
                    status_repo = QueryStatusRepository(session)
                    status = status_repo.get(execution.account_id)
                    if status is None:
                        status = QueryStatus(
                            account_id=execution.account_id,
                            last_query_status="UNKNOWN",
                            consecutive_failures=0,
                            updated_at=finished_at,
                        )
                        status_repo.add(status)
                    status.last_finished_at = finished_at
                    status.last_query_status = "FAILED"
                    status.last_error_type = str(error.type)
                    status.last_error_message = error.message
                    status.last_trigger_source = execution.trigger_source
                    if auto:
                        status.consecutive_failures += 1
                    status.next_refresh_at = format_utc(
                        finished + timedelta(minutes=interval_minutes)
                    )
                    status.updated_at = finished_at
        except Exception:  # noqa: BLE001
            logger.exception("写入查询失败状态失败")
            self._executions.pop(execution.account_id, None)
            await self._finish_observers(
                execution,
                "failed",
                error_type=str(error.type),
                message=error.message,
            )
            return
        if removed:
            await self._drop_execution_without_result(execution)
            return
        self._executions.pop(execution.account_id, None)
        await self._emit_query_finished(execution.account_id)
        await self._finish_observers(
            execution,
            "failed",
            error_type=str(error.type),
            message=error.message,
        )

    async def _emit_query_finished(self, account_id: str) -> None:
        interval = self._settings_service.get_refresh_interval_minutes()
        view: dict[str, Any] | None = None
        with self._database.session() as session:
            account = AccountRepository(session).get_by_id(account_id)
            if account is not None:
                view = build_account_view(
                    session,
                    account,
                    clock=self._clock,
                    refresh_interval_minutes=interval,
                    is_refreshing=False,
                )
        if view is None:
            return
        await self._event_publisher.publish_account_updated(
            {
                "action": "query_finished",
                "account_id": account_id,
                "account": view,
                "occurred_at": format_utc(self._clock.now()),
            }
        )
        for listener in self._query_finished_listeners:
            await listener(account_id, "query_finished")

    async def _finish_observers(
        self,
        execution: Execution,
        state: str,
        *,
        error_type: str | None = None,
        message: str | None = None,
    ) -> None:
        now = self._clock.now()
        touched: dict[str, Round] = {}
        for round_obj, task in execution.observers:
            if round_obj.round_id not in self._rounds:
                continue
            current = round_obj.tasks.get(task.account_id)
            if current is None:
                continue
            self._set_task_state(
                current,
                state,
                error_type=error_type,
                message=message,
                trigger_source=execution.trigger_source,
            )
            touched[round_obj.round_id] = round_obj
            await self._event_publisher.publish_refresh_progress(
                self.round_snapshot(round_obj)
            )
        for round_obj in touched.values():
            await self._try_finalize_round(round_obj, now)

    async def _drop_execution_without_result(self, execution: Execution) -> None:
        self._executions.pop(execution.account_id, None)
        now = self._clock.now()
        affected: set[str] = set()
        for round_obj, _task in execution.observers:
            if round_obj.round_id in self._rounds and execution.account_id in round_obj.tasks:
                del round_obj.tasks[execution.account_id]
                affected.add(round_obj.round_id)
        for round_id in affected:
            found_round = self._rounds.get(round_id)
            if found_round is not None:
                await self._event_publisher.publish_refresh_progress(
                    self.round_snapshot(found_round)
                )
                await self._try_finalize_round(found_round, now)

    async def _try_finalize_round(self, round_obj: Round, now: datetime) -> None:
        if round_obj.round_id not in self._rounds:
            return
        if any(task.state not in TERMINAL_STATES for task in round_obj.tasks.values()):
            return
        if (
            round_obj.trigger_source == "scheduled"
            and round_obj.window_end is not None
            and now < round_obj.window_end
        ):
            return
        round_obj.finished_at = format_utc(now)
        result = self._round_result(round_obj)
        self._last_result = result
        await self._event_publisher.publish_refresh_result(result)
        self._rounds.pop(round_obj.round_id, None)
        if self._collecting_scheduled_round_id == round_obj.round_id:
            self._collecting_scheduled_round_id = None
        if round_obj.trigger_source in AUTO_TRIGGERS and self._notification_evaluator:
            outcomes: list[QueryOutcome] = []
            for task in round_obj.tasks.values():
                if task.state not in ("success", "failed"):
                    continue
                origin = task.origin_trigger_source or round_obj.trigger_source
                if origin not in AUTO_TRIGGERS:
                    continue
                outcomes.append(
                    QueryOutcome(
                        account_id=task.account_id,
                        name=task.name,
                        success=task.state == "success",
                        trigger_source=origin,
                        error_type=task.error_type,
                        message=task.message,
                    )
                )
            if outcomes:
                await self._notification_evaluator(
                    round_obj.round_id,
                    round_obj.trigger_source,
                    outcomes,
                )

    async def tick(self) -> None:
        if self._stopped:
            return
        async with self._tick_lock:
            now = self._clock.now()
            await self._poll_attempts(now)
            await self._schedule_due_accounts(now)
            await self._launch_ready_tasks(now)
            for round_obj in list(self._rounds.values()):
                await self._try_finalize_round(round_obj, now)
