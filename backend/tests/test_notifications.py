"""Notification evaluation tests (P2-07)."""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from typing import Any

from app.core.clock import format_utc
from app.core.config import AppConfig
from app.core.events import EventPublisher
from app.core.logging import LoggingRuntime
from app.db.bootstrap import bootstrap_database
from app.db.engine import Database
from app.models.notification_state import NotificationState
from app.services.notifications import NotificationService
from app.services.refresh import QueryOutcome
from app.services.settings import SettingsService
from tests.fakes import FakeClock
from tests.helpers import seed_account, seed_snapshot, update_query_status


class NotificationEnv:
    def __init__(self, tmp_path: Path) -> None:
        self.clock = FakeClock()
        config = AppConfig(
            env="test",
            session_token="test-session-token",
            data_dir=tmp_path / "data",
            app_version="0.1.0-test",
        )
        bootstrap_database(config, self.clock)
        self.database = Database(config.db_path)
        self.logging = LoggingRuntime(config.log_dir, self.clock, app_version="0.1.0-test")
        self.publisher = EventPublisher(self.clock)
        self.settings = SettingsService(self.database, self.clock, self.logging, self.publisher)
        self.service = NotificationService(
            self.database,
            self.clock,
            self.settings,
            self.publisher,
        )
        self.subscription = self.publisher.subscribe()
        self._ids = 0

    def close(self) -> None:
        self.publisher.unsubscribe(self.subscription)
        self.database.dispose()
        self.logging.shutdown()

    async def set_settings(self, **values: Any) -> None:
        await self.settings.update(values)

    def outcome(
        self,
        account_id: str,
        *,
        success: bool = True,
        trigger: str = "scheduled",
        error_type: str | None = None,
        message: str | None = None,
    ) -> QueryOutcome:
        return QueryOutcome(
            account_id=account_id,
            name="账号",
            success=success,
            trigger_source=trigger,
            error_type=error_type,
            message=message,
        )

    async def evaluate(self, *outcomes: QueryOutcome) -> None:
        await self.service.evaluate_round("rnd_test", "scheduled", list(outcomes))

    async def notifications(self) -> list[dict[str, Any]]:
        events: list[dict[str, Any]] = []
        while not self.subscription.queue.empty():
            item = self.subscription.queue.get_nowait()
            if isinstance(item, dict) and item.get("event") == "notification":
                events.append(item["data"])
        return events

    def states(self, account_id: str | None = None) -> list[NotificationState]:
        from sqlalchemy import select

        with self.database.session() as session:
            statement = select(NotificationState)
            if account_id:
                statement = statement.where(NotificationState.account_id == account_id)
            return list(session.scalars(statement).all())


async def test_low_balance_trigger_cooldown_and_rearm(tmp_path: Path) -> None:
    env = NotificationEnv(tmp_path)
    try:
        seed_account(env.database, "acc_low", name="低余额账号")
        seed_snapshot(env.database, "acc_low", "2026-12-15T08:00:00Z", [("CNY", "8.00", "0", "8")])
        outcome = env.outcome("acc_low")
        await env.evaluate(outcome)
        events = await env.notifications()
        assert len(events) == 1
        payload = events[0]
        assert payload["kind"] == "single"
        assert payload["title"] == "TokenQuota 余额提醒"
        assert payload["notification_type"] == "low_balance"
        assert payload["body"] == "「低余额账号」余额偏低：CNY ¥8.00（阈值 ¥10.00）"
        assert payload["target"] == {"type": "account", "account_id": "acc_low"}
        [state] = env.states("acc_low")
        assert state.armed == 0
        assert state.last_notified_at == "2026-12-15T08:00:00Z"

        await env.evaluate(outcome)
        assert await env.notifications() == []

        seed_snapshot(env.database, "acc_low", "2026-12-15T08:01:00Z", [("CNY", "12.00", "0", "12")])
        env.clock.advance(60)
        await env.evaluate(outcome)
        assert await env.notifications() == []
        assert env.states("acc_low")[0].armed == 1

        seed_snapshot(env.database, "acc_low", "2026-12-15T08:02:00Z", [("CNY", "7.00", "0", "7")])
        env.clock.advance(60)
        await env.evaluate(outcome)
        assert await env.notifications() == []
        assert env.states("acc_low")[0].armed == 1

        env.clock.advance(24 * 3600)
        await env.evaluate(outcome)
        events = await env.notifications()
        assert len(events) == 1
        assert "¥7.00" in events[0]["body"]
    finally:
        env.close()


async def test_low_balance_multiple_currencies_and_missing_currency(tmp_path: Path) -> None:
    env = NotificationEnv(tmp_path)
    try:
        await env.set_settings(threshold_usd="2.00")
        seed_account(env.database, "acc_multi", name="多币种")
        seed_snapshot(
            env.database,
            "acc_multi",
            "2026-12-15T08:00:00Z",
            [("CNY", "8.00", "0", "8"), ("USD", "1.00", "0", "1")],
        )
        await env.evaluate(env.outcome("acc_multi"))
        events = await env.notifications()
        assert len(events) == 1
        body = events[0]["body"]
        assert "CNY ¥8.00（阈值 ¥10.00）" in body
        assert "USD $1.00（阈值 $2.00）" in body

        seed_account(env.database, "acc_only_cny", name="仅 CNY")
        seed_snapshot(
            env.database,
            "acc_only_cny",
            "2026-12-15T08:00:00Z",
            [("CNY", "100.00", "0", "100")],
        )
        await env.evaluate(env.outcome("acc_only_cny"))
        assert await env.notifications() == []

        seed_account(env.database, "acc_eur", name="未知币种")
        seed_snapshot(env.database, "acc_eur", "2026-12-15T08:00:00Z", [("EUR", "0.01", "0", "0.01")])
        await env.evaluate(env.outcome("acc_eur"))
        assert await env.notifications() == []
    finally:
        env.close()


async def test_threshold_zero_disables_and_rearms(tmp_path: Path) -> None:
    env = NotificationEnv(tmp_path)
    try:
        seed_account(env.database, "acc_zero", name="阈值关闭")
        seed_snapshot(env.database, "acc_zero", "2026-12-15T08:00:00Z", [("CNY", "0.00", "0", "0")])
        await env.evaluate(env.outcome("acc_zero"))
        assert len(await env.notifications()) == 1

        await env.set_settings(threshold_cny="0.00")
        await env.evaluate(env.outcome("acc_zero"))
        assert await env.notifications() == []
        assert env.states("acc_zero")[0].armed == 1
    finally:
        env.close()


async def test_balance_unavailable_priority_and_cooldown(tmp_path: Path) -> None:
    env = NotificationEnv(tmp_path)
    try:
        seed_account(env.database, "acc_unavail", name="余额不足账号")
        seed_snapshot(
            env.database,
            "acc_unavail",
            "2026-12-15T08:00:00Z",
            [("CNY", "1.00", "0", "1")],
            is_available=0,
        )
        await env.evaluate(env.outcome("acc_unavail"))
        events = await env.notifications()
        assert len(events) == 1
        assert events[0]["notification_type"] == "balance_unavailable"
        assert events[0]["body"] == "「余额不足账号」余额不足，暂不可调用"
        states = env.states("acc_unavail")
        assert [s.notification_type for s in states] == ["balance_unavailable"]

        await env.evaluate(env.outcome("acc_unavail"))
        assert await env.notifications() == []

        seed_snapshot(
            env.database,
            "acc_unavail",
            "2026-12-15T08:01:00Z",
            [("CNY", "50.00", "0", "50")],
            is_available=1,
        )
        env.clock.advance(60)
        await env.evaluate(env.outcome("acc_unavail"))
        assert env.states("acc_unavail")[0].armed == 1

        seed_snapshot(
            env.database,
            "acc_unavail",
            "2026-12-15T08:02:00Z",
            [("CNY", "0.50", "0", "0.5")],
            is_available=0,
        )
        env.clock.advance(60)
        await env.evaluate(env.outcome("acc_unavail"))
        assert await env.notifications() == []
        env.clock.advance(24 * 3600)
        await env.evaluate(env.outcome("acc_unavail"))
        assert len(await env.notifications()) == 1
    finally:
        env.close()


async def test_query_failure_rules_and_rearm_on_success(tmp_path: Path) -> None:
    env = NotificationEnv(tmp_path)
    try:
        seed_account(env.database, "acc_fail", name="失败账号")
        update_query_status(
            env.database,
            "acc_fail",
            consecutive_failures=1,
            last_success_at="2026-12-15T07:00:00Z",
        )
        await env.evaluate(
            env.outcome(
                "acc_fail",
                success=False,
                trigger="scheduled",
                error_type="AUTH_INVALID",
                message="API Key 无效或已失效，请检查后重新填写",
            )
        )
        events = await env.notifications()
        assert len(events) == 1
        assert events[0]["notification_type"] == "query_failure"
        assert "API Key 无效或已失效" in events[0]["body"]
        assert "最后成功：" in events[0]["body"]

        # Re-arm on success.
        await env.evaluate(env.outcome("acc_fail", success=True, trigger="scheduled"))
        failure_states = [
            state for state in env.states("acc_fail") if state.notification_type == "query_failure"
        ]
        assert failure_states[0].armed == 1
        assert await env.notifications() == []

        # Other errors need 3 consecutive automatic failures.
        update_query_status(env.database, "acc_fail", consecutive_failures=2)
        await env.evaluate(
            env.outcome(
                "acc_fail",
                success=False,
                error_type="NETWORK_ERROR",
                message="网络连接失败",
            )
        )
        assert await env.notifications() == []
        update_query_status(env.database, "acc_fail", consecutive_failures=3)
        await env.evaluate(
            env.outcome(
                "acc_fail",
                success=False,
                error_type="NETWORK_ERROR",
                message="网络连接失败",
            )
        )
        events = await env.notifications()
        assert len(events) == 1
        assert events[0]["notification_type"] == "query_failure"
    finally:
        env.close()


async def test_credential_error_immediate_and_restore_rearm(tmp_path: Path) -> None:
    env = NotificationEnv(tmp_path)
    try:
        seed_account(env.database, "acc_cred", name="凭证账号")
        await env.service.evaluate_credential_error("acc_cred")
        events = await env.notifications()
        assert len(events) == 1
        assert events[0]["notification_type"] == "credential_error"
        assert events[0]["body"] == "「凭证账号」凭证无法解密，请重新录入 API Key"
        state = env.states("acc_cred")[0]
        assert state.armed == 0

        await env.service.evaluate_credential_error("acc_cred")
        assert await env.notifications() == []

        await env.service.on_credential_restored("acc_cred")
        state = env.states("acc_cred")[0]
        assert state.armed == 1
        await env.service.evaluate_credential_error("acc_cred")
        assert await env.notifications() == []
        env.clock.advance(24 * 3600)
        await env.service.evaluate_credential_error("acc_cred")
        assert len(await env.notifications()) == 1
    finally:
        env.close()


async def test_more_than_three_accounts_produces_summary(tmp_path: Path) -> None:
    env = NotificationEnv(tmp_path)
    try:
        for index in range(4):
            account_id = f"acc_sum{index}"
            seed_account(env.database, account_id, name=f"账号{index}")
            seed_snapshot(
                env.database,
                account_id,
                "2026-12-15T08:00:00Z",
                [("CNY", "1.00", "0", "1")],
                is_available=0,
            )
        await env.evaluate(*[env.outcome(f"acc_sum{i}") for i in range(4)])
        events = await env.notifications()
        assert len(events) == 1
        payload = events[0]
        assert payload["kind"] == "summary"
        assert payload["notification_type"] is None
        assert payload["summary"] == {
            "total": 4,
            "balance_unavailable": 4,
            "query_failure": 0,
            "credential_error": 0,
            "quota_low": 0,
            "low_balance": 0,
        }
        assert payload["body"] == "本次刷新有 4 个账号需要关注：余额不足 4"
        assert payload["target"] == {"type": "main", "account_id": None}
        for index in range(4):
            assert env.states(f"acc_sum{index}")[0].armed == 0
    finally:
        env.close()


async def test_master_and_type_switches_and_manual_trigger(tmp_path: Path) -> None:
    env = NotificationEnv(tmp_path)
    try:
        seed_account(env.database, "acc_switch", name="开关账号")
        seed_snapshot(env.database, "acc_switch", "2026-12-15T08:00:00Z", [("CNY", "1.00", "0", "1")])
        await env.set_settings(notif_master=False)
        await env.evaluate(env.outcome("acc_switch"))
        assert await env.notifications() == []
        assert env.states("acc_switch") == []

        await env.set_settings(notif_master=True, notif_low_balance=False)
        await env.evaluate(env.outcome("acc_switch"))
        assert await env.notifications() == []

        await env.set_settings(notif_low_balance=True)
        await env.evaluate(env.outcome("acc_switch", trigger="manual_global"))
        assert await env.notifications() == []
        assert env.states("acc_switch") == []
    finally:
        env.close()


async def test_duplicate_account_names_append_id_suffix(tmp_path: Path) -> None:
    env = NotificationEnv(tmp_path)
    try:
        seed_account(env.database, "acc_dupA", name="重名账号")
        seed_account(env.database, "acc_dupB", name="重名账号")
        seed_snapshot(
            env.database,
            "acc_dupA",
            "2026-12-15T08:00:00Z",
            [("CNY", "1.00", "0", "1")],
            is_available=0,
        )
        await env.evaluate(env.outcome("acc_dupA"))
        events = await env.notifications()
        assert len(events) == 1
        assert "重名账号 #UP A" in events[0]["body"] or "#DUPA" in events[0]["body"]
    finally:
        env.close()


async def test_cooldown_persists_across_service_restart(tmp_path: Path) -> None:
    env = NotificationEnv(tmp_path)
    publisher2 = EventPublisher(env.clock)
    subscription2 = publisher2.subscribe()
    try:
        seed_account(env.database, "acc_restart", name="重启账号")
        seed_snapshot(env.database, "acc_restart", "2026-12-15T08:00:00Z", [("CNY", "6.00", "0", "6")])
        await env.evaluate(env.outcome("acc_restart"))
        assert len(await env.notifications()) == 1

        restarted = NotificationService(env.database, env.clock, env.settings, publisher2)
        env.clock.advance(3600)
        await restarted.evaluate_round(
            "rnd_restart",
            "scheduled",
            [env.outcome("acc_restart")],
        )
        events: list[dict[str, Any]] = []
        while not subscription2.queue.empty():
            item = subscription2.queue.get_nowait()
            if isinstance(item, dict) and item.get("event") == "notification":
                events.append(item["data"])
        assert events == []
    finally:
        publisher2.unsubscribe(subscription2)
        env.close()


async def test_time_window_helpers() -> None:
    # Sanity: 24h cooldown is represented by timedelta.
    assert timedelta(hours=24).total_seconds() == 86400
    assert format_utc(FakeClock().now()) == "2026-12-15T08:00:00Z"
