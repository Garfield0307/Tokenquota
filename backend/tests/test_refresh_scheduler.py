"""Deterministic scheduler and refresh pipeline tests (P2-05)."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest

from app.adapters.base import BalanceEntry, BalanceResult, ErrorType
from app.core.clock import format_utc
from app.core.config import AppConfig
from app.core.errors import (
    AccountDisabledError,
    AccountNotFoundError,
    CredentialAbnormalError,
    RefreshInProgressError,
    RefreshTooSoonError,
)
from app.core.events import EventPublisher
from app.core.logging import LoggingRuntime
from app.db.bootstrap import bootstrap_database
from app.db.engine import Database
from app.services.refresh import QueryOutcome, SchedulerService
from app.services.settings import SettingsService
from tests.fakes import (
    FakeAdapter,
    FakeClock,
    FakeCryptoProvider,
    failure_result,
    make_registry,
)
from tests.helpers import seed_account, seed_snapshot, update_query_status


@dataclass
class Env:
    config: AppConfig
    clock: FakeClock
    adapter: FakeAdapter
    database: Database
    publisher: EventPublisher
    settings: SettingsService
    scheduler: SchedulerService
    logging: LoggingRuntime

    async def settle(self, ticks: int = 2) -> None:
        for _ in range(ticks):
            await asyncio.sleep(0)
            await self.scheduler.tick()
            await asyncio.sleep(0)

    def close(self) -> None:
        self.database.dispose()
        self.logging.shutdown()


async def make_env(
    tmp_path: Path,
    *,
    fetch_handler: Any = None,
    validate_handler: Any = None,
) -> Env:
    clock = FakeClock()
    config = AppConfig(
        env="test",
        session_token="test-session-token",
        data_dir=tmp_path / "data",
        app_version="0.1.0-test",
    )
    bootstrap_database(config, clock)
    database = Database(config.db_path)
    logging_runtime = LoggingRuntime(config.log_dir, clock, app_version="0.1.0-test")
    publisher = EventPublisher(clock)
    settings = SettingsService(database, clock, logging_runtime, publisher)
    adapter = FakeAdapter(
        clock,
        fetch_handler=fetch_handler,
        validate_handler=validate_handler,
    )
    scheduler = SchedulerService(
        database,
        clock,
        FakeCryptoProvider(),
        make_registry(adapter),
        settings,
        publisher,
    )
    settings.set_interval_listener(scheduler.set_refresh_interval)
    return Env(
        config=config,
        clock=clock,
        adapter=adapter,
        database=database,
        publisher=publisher,
        settings=settings,
        scheduler=scheduler,
        logging=logging_runtime,
    )


def _queue(scheduler: SchedulerService, publisher: EventPublisher) -> asyncio.Queue[Any]:
    subscription = publisher.subscribe()
    return subscription.queue


async def test_manual_global_success_writes_snapshot_and_events(tmp_path: Path) -> None:
    env = await make_env(tmp_path)
    try:
        seed_account(env.database, "acc_r1", name="A")
        seed_account(env.database, "acc_r2", name="B")
        subscription = env.publisher.subscribe()
        round_obj = await env.scheduler.create_manual_global()
        assert round_obj.trigger_source == "manual_global"
        assert set(round_obj.tasks) == {"acc_r1", "acc_r2"}
        await env.settle()
        assert len(env.adapter.fetch_calls) == 2
        assert env.scheduler.get_status()["active"] is False
        result = env.scheduler.get_last_result()["result"]
        assert result is not None
        assert result["trigger_source"] == "manual_global"
        assert result["status"] == "completed"
        assert result["total"] == 2
        assert result["success"] == 2
        assert result["failed"] == 0
        assert result["failures"] == []

        from app.repositories.accounts import QueryStatusRepository
        from app.repositories.snapshots import SnapshotRepository

        with env.database.session() as session:
            for account_id in ("acc_r1", "acc_r2"):
                latest = SnapshotRepository(session).get_latest_with_details(account_id)
                assert latest is not None
                snapshot, details = latest
                assert snapshot.trigger_source == "manual_global"
                assert details[0].currency == "CNY"
                status = QueryStatusRepository(session).get(account_id)
                assert status is not None
                assert status.last_query_status == "SUCCESS"
                assert status.consecutive_failures == 0
                assert status.last_success_at == "2026-12-15T08:00:00Z"

        events: list[str] = []
        while not subscription.queue.empty():
            item = subscription.queue.get_nowait()
            assert isinstance(item, dict)
            events.append(item["event"])
        assert "refresh_progress" in events
        assert "account_updated" in events
        assert "refresh_result" in events
    finally:
        env.close()


async def test_manual_global_skips_accounts_within_30_seconds(tmp_path: Path) -> None:
    env = await make_env(tmp_path)
    try:
        seed_account(env.database, "acc_skip")
        now = env.clock.now()
        from datetime import timedelta

        update_query_status(
            env.database,
            "acc_skip",
            last_started_at=format_utc(now - timedelta(seconds=10)),
        )
        round_obj = await env.scheduler.create_manual_global()
        snapshot = env.scheduler.round_snapshot(round_obj)
        assert snapshot["status"] == "completed"
        assert snapshot["skipped"] == 1
        assert snapshot["total"] == 1
        assert env.adapter.fetch_calls == []
        result = env.scheduler.get_last_result()["result"]
        assert result["skips"][0]["reason"] == "too_soon"
    finally:
        env.close()


async def test_manual_single_conflicts_and_too_soon(tmp_path: Path) -> None:
    env = await make_env(tmp_path)
    try:
        with pytest.raises(AccountNotFoundError):
            await env.scheduler.create_manual_single("missing")
        seed_account(env.database, "acc_disabled", enabled=0)
        with pytest.raises(AccountDisabledError):
            await env.scheduler.create_manual_single("acc_disabled")
        seed_account(env.database, "acc_cred", credential_status="decrypt_failed")
        with pytest.raises(CredentialAbnormalError):
            await env.scheduler.create_manual_single("acc_cred")

        seed_account(env.database, "acc_ok")
        now = env.clock.now()
        from datetime import timedelta

        update_query_status(
            env.database,
            "acc_ok",
            last_started_at=format_utc(now - timedelta(seconds=12)),
        )
        with pytest.raises(RefreshTooSoonError) as exc_info:
            await env.scheduler.create_manual_single("acc_ok")
        assert exc_info.value.code == 12004
        assert exc_info.value.data["retry_after_seconds"] == 18
    finally:
        env.close()


async def test_single_flight_reuses_inflight_query_for_other_round(
    tmp_path: Path,
) -> None:
    release = asyncio.Event()

    async def handler(account_id: str, _key: str) -> BalanceResult:
        if account_id == "acc_slow":
            await release.wait()
        return BalanceResult(
            platform="deepseek",
            account_id=account_id,
            query_status="SUCCESS",
            fetched_at=format_utc(env.clock.now()),
            is_available=True,
            balances=[
                BalanceEntry(
                    currency="CNY",
                    total_balance="5.00",
                    granted_balance="0",
                    topped_up_balance="5.00",
                )
            ],
        )

    env = await make_env(tmp_path, fetch_handler=handler)
    try:
        seed_account(env.database, "acc_slow", name="Slow")
        seed_account(env.database, "acc_fast", name="Fast")
        single = await env.scheduler.create_manual_single("acc_slow")
        assert env.scheduler.get_status()["active"] is True
        with pytest.raises(RefreshInProgressError) as exc_info:
            await env.scheduler.create_manual_single("acc_slow")
        assert exc_info.value.code == 12003
        assert exc_info.value.data["round_id"] == single.round_id

        global_round = await env.scheduler.create_manual_global()
        await env.settle(1)
        release.set()
        await env.settle(3)

        assert env.scheduler.get_status()["active"] is False
        slow_calls = [call for call in env.adapter.fetch_calls if call[0] == "acc_slow"]
        assert len(slow_calls) == 1
        assert env.scheduler.round_snapshot(single)["success"] == 1
        assert env.scheduler.round_snapshot(global_round)["success"] == 2
    finally:
        env.close()


async def test_retry_network_once_with_30_second_interval(tmp_path: Path) -> None:
    async def handler(account_id: str, _key: str) -> BalanceResult:
        return failure_result(
            account_id,
            format_utc(env.clock.now()),
            ErrorType.NETWORK_ERROR,
        )

    env = await make_env(tmp_path, fetch_handler=handler)
    try:
        seed_account(env.database, "acc_net")
        round_obj = await env.scheduler.create_manual_single("acc_net")
        await env.settle(1)
        assert len(env.adapter.fetch_calls) == 1
        assert env.scheduler.round_snapshot(round_obj)["status"] == "running"
        assert env.scheduler.round_snapshot(round_obj)["running"] == 1

        env.clock.advance(29)
        await env.settle(1)
        assert len(env.adapter.fetch_calls) == 1
        env.clock.advance(1)
        await env.settle(3)
        assert len(env.adapter.fetch_calls) == 2
        snapshot = env.scheduler.round_snapshot(round_obj)
        assert snapshot["status"] == "completed"
        assert snapshot["failed"] == 1
        result = env.scheduler.get_last_result()["result"]
        assert result["failures"][0]["error_type"] == "NETWORK_ERROR"
        assert result["failure_summary"] == {"NETWORK_ERROR": 1}
    finally:
        env.close()


@pytest.mark.parametrize(
    ("error_type", "http_status", "expected_calls"),
    [
        (ErrorType.NETWORK_ERROR, None, 2),
        (ErrorType.RESPONSE_ERROR, 500, 2),
        (ErrorType.RESPONSE_ERROR, 400, 1),
        (ErrorType.AUTH_INVALID, 401, 1),
        (ErrorType.PERMISSION_OR_RATE_LIMITED, 403, 1),
    ],
)
async def test_retry_policy_by_error_type(
    tmp_path: Path,
    error_type: ErrorType,
    http_status: int | None,
    expected_calls: int,
) -> None:
    async def handler(account_id: str, _key: str) -> BalanceResult:
        return failure_result(
            account_id,
            format_utc(env.clock.now()),
            error_type,
            http_status=http_status,
        )

    env = await make_env(tmp_path, fetch_handler=handler)
    try:
        seed_account(env.database, "acc_policy")
        await env.scheduler.create_manual_single("acc_policy")
        await env.settle(1)
        env.clock.advance(30)
        await env.settle(3)
        assert len(env.adapter.fetch_calls) == expected_calls
        assert env.scheduler.get_last_result()["result"]["failed"] == 1
    finally:
        env.close()


async def test_manual_failure_does_not_increment_consecutive_failures(tmp_path: Path) -> None:
    async def handler(account_id: str, _key: str) -> BalanceResult:
        return failure_result(
            account_id,
            format_utc(env.clock.now()),
            ErrorType.AUTH_INVALID,
            http_status=401,
        )

    env = await make_env(tmp_path, fetch_handler=handler)
    try:
        seed_account(env.database, "acc_fail")
        await env.scheduler.create_manual_single("acc_fail")
        await env.settle()
        from app.repositories.accounts import QueryStatusRepository

        with env.database.session() as session:
            status = QueryStatusRepository(session).get("acc_fail")
            assert status is not None
            assert status.last_query_status == "FAILED"
            assert status.consecutive_failures == 0
            assert status.last_error_type == "AUTH_INVALID"

        # An automatic startup round increments once even with a retry.
        update_query_status(
            env.database,
            "acc_fail",
            last_started_at=None,
        )
        env.clock.advance(30)
        await env.scheduler.create_startup_round()
        await env.settle()
        with env.database.session() as session:
            status = QueryStatusRepository(session).get("acc_fail")
            assert status is not None
            assert status.consecutive_failures == 1
    finally:
        env.close()


async def test_auto_round_invokes_notification_evaluator(tmp_path: Path) -> None:
    env = await make_env(tmp_path)
    try:
        seed_account(env.database, "acc_auto")
        calls: list[tuple[str, str, list[QueryOutcome]]] = []

        async def evaluator(round_id: str, trigger: str, outcomes: list[QueryOutcome]) -> None:
            calls.append((round_id, trigger, outcomes))

        env.scheduler.set_notification_evaluator(evaluator)
        await env.scheduler.create_startup_round()
        await env.settle()
        assert len(calls) == 1
        assert calls[0][1] == "startup"
        assert calls[0][2][0].account_id == "acc_auto"
        assert calls[0][2][0].success is True

        update_query_status(
            env.database,
            "acc_auto",
            next_refresh_at="2026-12-16T00:00:00Z",
        )
        env.clock.advance(30)
        await env.scheduler.create_manual_single("acc_auto")
        await env.settle()
        assert len(calls) == 1
    finally:
        env.close()


async def test_wake_round_checks_due_accounts(tmp_path: Path) -> None:
    env = await make_env(tmp_path)
    try:
        seed_account(env.database, "acc_wake")
        update_query_status(
            env.database,
            "acc_wake",
            next_refresh_at="2026-12-15T09:00:00Z",
        )
        started, round_obj = await env.scheduler.create_wake_round()
        assert started is False and round_obj is None

        update_query_status(
            env.database,
            "acc_wake",
            next_refresh_at="2026-12-15T07:00:00Z",
        )
        started, round_obj = await env.scheduler.create_wake_round()
        assert started is True and round_obj is not None
        assert round_obj.trigger_source == "wake"
        await env.settle()
        assert env.adapter.fetch_calls
    finally:
        env.close()


async def test_scheduled_round_waits_for_60_second_window(tmp_path: Path) -> None:
    env = await make_env(tmp_path)
    try:
        seed_account(env.database, "acc_sched")
        update_query_status(
            env.database,
            "acc_sched",
            next_refresh_at="2026-12-15T07:59:00Z",
        )
        calls: list[tuple[str, str, list[QueryOutcome]]] = []

        async def evaluator(round_id: str, trigger: str, outcomes: list[QueryOutcome]) -> None:
            calls.append((round_id, trigger, outcomes))

        env.scheduler.set_notification_evaluator(evaluator)
        await env.settle(1)
        status = env.scheduler.get_status()
        assert status["active"] is True
        assert status["rounds"][0]["trigger_source"] == "scheduled"
        await asyncio.sleep(0)
        await env.scheduler.tick()
        assert env.scheduler.get_status()["active"] is True
        assert env.scheduler.get_last_result()["result"] is None

        env.clock.advance(60)
        await env.settle(1)
        status = env.scheduler.get_status()
        assert status["active"] is False
        result = env.scheduler.get_last_result()["result"]
        assert result["trigger_source"] == "scheduled"
        assert result["success"] == 1
        assert len(calls) == 1
        assert calls[0][1] == "scheduled"
    finally:
        env.close()


async def test_account_deleted_mid_flight_discards_result(tmp_path: Path) -> None:
    release = asyncio.Event()

    async def handler(account_id: str, _key: str) -> BalanceResult:
        await release.wait()
        return BalanceResult(
            platform="deepseek",
            account_id=account_id,
            query_status="SUCCESS",
            fetched_at=format_utc(env.clock.now()),
            is_available=True,
            balances=[
                BalanceEntry(
                    currency="CNY",
                    total_balance="5.00",
                    granted_balance="0",
                    topped_up_balance="5.00",
                )
            ],
        )

    env = await make_env(tmp_path, fetch_handler=handler)
    try:
        seed_account(env.database, "acc_del")
        round_obj = await env.scheduler.create_manual_single("acc_del")
        from sqlalchemy import delete

        from app.models.account import Account

        with env.database.transaction() as session:
            session.execute(delete(Account).where(Account.id == "acc_del"))
        await env.scheduler.on_account_changed("acc_del", "deleted")
        release.set()
        await env.settle()
        assert "acc_del" not in round_obj.tasks
        assert env.scheduler.round_snapshot(round_obj)["total"] == 0
        from sqlalchemy import select

        from app.models.balance_snapshot import BalanceSnapshot

        with env.database.session() as session:
            assert list(session.scalars(select(BalanceSnapshot)).all()) == []
    finally:
        env.close()


async def test_interval_change_recalculates_next_refresh(tmp_path: Path) -> None:
    env = await make_env(tmp_path)
    try:
        seed_account(env.database, "acc_interval")
        seed_snapshot(
            env.database,
            "acc_interval",
            "2026-12-15T07:00:00Z",
            [("CNY", "10.00", "0", "10")],
        )
        update_query_status(
            env.database,
            "acc_interval",
            last_finished_at="2026-12-15T07:00:00Z",
        )
        await env.scheduler.set_refresh_interval(45)
        from app.repositories.accounts import QueryStatusRepository

        with env.database.session() as session:
            status = QueryStatusRepository(session).get("acc_interval")
            assert status is not None
            assert status.next_refresh_at == "2026-12-15T07:45:00Z"
    finally:
        env.close()
