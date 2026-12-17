"""Application settings service: validation, persistence, reset and events."""

from __future__ import annotations

import json
import re
from collections.abc import Awaitable, Callable
from decimal import Decimal
from typing import Any

from sqlalchemy.orm import Session

from app.core.clock import Clock, format_utc
from app.core.errors import SettingError, SettingsSaveError, field_errors
from app.core.events import EventPublisher
from app.core.logging import LoggingRuntime
from app.core.settings_defaults import DEFAULT_SETTINGS
from app.db.engine import Database
from app.repositories.accounts import AccountRepository
from app.repositories.settings import SettingsRepository

_BOOL_KEYS = {
    "auto_start",
    "start_minimized",
    "close_to_tray",
    "first_close_hint_shown",
    "notif_master",
    "notif_low_balance",
    "notif_balance_unavailable",
    "notif_query_failure",
    "notif_credential_error",
    "floating_visible",
    "detailed_log",
    "quota_alert_enabled",
}
_PRESERVED_ON_RESET = {
    "first_close_hint_shown",
    "floating_position",
    "main_window_state",
}
RESET_KEYS = [key for key in DEFAULT_SETTINGS if key not in _PRESERVED_ON_RESET]
_THRESHOLD_KEYS = {"threshold_cny", "threshold_usd"}
_THRESHOLD_RE = re.compile(r"^\d+(?:\.\d{1,2})?$")
_FLOATING_KEYS = {"floating_visible", "floating_account"}


class SettingsService:
    def __init__(
        self,
        database: Database,
        clock: Clock,
        logging_runtime: LoggingRuntime,
        event_publisher: EventPublisher,
    ) -> None:
        self._database = database
        self._clock = clock
        self._logging_runtime = logging_runtime
        self._event_publisher = event_publisher
        self._interval_listener: Callable[[int], Awaitable[None]] | None = None
        self._floating_listener: Callable[[list[str]], Awaitable[None]] | None = None

    def set_interval_listener(self, listener: Callable[[int], Awaitable[None]] | None) -> None:
        self._interval_listener = listener

    def set_floating_listener(
        self,
        listener: Callable[[list[str]], Awaitable[None]] | None,
    ) -> None:
        self._floating_listener = listener

    def _read_values(self, session: Session) -> dict[str, Any]:
        stored = SettingsRepository(session).get_all()
        values: dict[str, Any] = {}
        for key, default in DEFAULT_SETTINGS.items():
            raw = stored.get(key)
            if raw is None:
                values[key] = default
                continue
            try:
                values[key] = json.loads(raw)
            except (TypeError, ValueError):
                values[key] = default
        return values

    def get_all(self) -> dict[str, Any]:
        with self._database.session() as session:
            return self._read_values(session)

    def get_refresh_interval_minutes(self) -> int:
        with self._database.session() as session:
            values = self._read_values(session)
        value = values["refresh_interval_minutes"]
        return int(value) if isinstance(value, int) and not isinstance(value, bool) else 30

    def _normalize_threshold(self, value: Any) -> str:
        if not isinstance(value, str):
            raise ValueError("阈值必须是十进制字符串")
        stripped = value.strip()
        if stripped == "":
            return "0.00"
        if not _THRESHOLD_RE.match(stripped):
            raise ValueError("阈值必须不小于 0 且最多 2 位小数")
        return f"{Decimal(stripped):.2f}"

    def _validate_value(self, key: str, value: Any, session: Session) -> Any:
        if key == "refresh_interval_minutes":
            if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 60:
                raise ValueError("刷新间隔必须是 1–60 的整数")
            return value
        if key in _BOOL_KEYS:
            if not isinstance(value, bool):
                raise ValueError("该设置项必须是布尔值")
            return value
        if key in _THRESHOLD_KEYS:
            return self._normalize_threshold(value)
        if key == "quota_alert_remaining_percent":
            if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 100:
                raise ValueError("套餐额度提醒阈值必须是 1–100 的整数")
            return value
        if key == "theme":
            if value not in ("system", "dark", "light"):
                raise ValueError("主题必须是 system / dark / light")
            return value
        if key == "floating_account":
            if not isinstance(value, str) or not value:
                raise ValueError("显示账户必须是 auto 或可用账号 ID")
            if value == "auto":
                return value
            account = AccountRepository(session).get_by_id(value)
            if account is None:
                raise ValueError("指定账号不存在")
            if not account.enabled or account.credential_status != "normal":
                raise ValueError("指定账号不可用")
            return value
        if key == "floating_position":
            if value is None:
                return None
            if not isinstance(value, dict) or set(value) != {"x", "y"}:
                raise ValueError("floating_position 必须是 {x, y} 或 null")
            x, y = value.get("x"), value.get("y")
            if isinstance(x, bool) or not isinstance(x, int) or isinstance(y, bool) or not isinstance(y, int):
                raise ValueError("floating_position 的 x、y 必须是整数")
            return {"x": x, "y": y}
        if key == "main_window_state":
            if value is None:
                return None
            required = {"x", "y", "width", "height", "maximized"}
            if not isinstance(value, dict) or set(value) != required:
                raise ValueError("main_window_state 结构非法")
            for number_key in ("x", "y", "width", "height"):
                number = value.get(number_key)
                if isinstance(number, bool) or not isinstance(number, int):
                    raise ValueError("main_window_state 坐标/尺寸必须是整数")
            if value["width"] <= 0 or value["height"] <= 0:
                raise ValueError("窗口尺寸必须大于 0")
            if not isinstance(value["maximized"], bool):
                raise ValueError("main_window_state.maximized 必须是布尔值")
            return {k: value[k] for k in ("x", "y", "width", "height", "maximized")}
        raise ValueError("不支持的配置项")

    async def update(
        self,
        patch: dict[str, Any],
        *,
        notice: dict[str, str] | None = None,
        notify_floating: bool = True,
    ) -> tuple[dict[str, Any], list[str]]:
        if not patch:
            raise SettingError("至少提供一个设置项", data=field_errors([("request", "不能为空")]))

        errors: list[tuple[str, str]] = []
        for key in patch:
            if key not in DEFAULT_SETTINGS:
                errors.append((key, "未知配置项"))
        if errors:
            raise SettingError("配置项非法", data=field_errors(errors))

        try:
            with self._database.transaction() as session:
                current = self._read_values(session)
                normalized: dict[str, Any] = {}
                for key, value in patch.items():
                    try:
                        normalized[key] = self._validate_value(key, value, session)
                    except ValueError as exc:
                        errors.append((key, str(exc)))
                if errors:
                    raise SettingError("配置项非法", data=field_errors(errors))
                changed_keys = [
                    key
                    for key in patch
                    if normalized[key] != current[key]
                ]
                new_values = {**current, **normalized}
                if changed_keys:
                    now = format_utc(self._clock.now())
                    repo = SettingsRepository(session)
                    for key in changed_keys:
                        repo.upsert(
                            key,
                            json.dumps(new_values[key], ensure_ascii=False),
                            now,
                        )
        except SettingError:
            raise
        except Exception as exc:  # noqa: BLE001 - wrap persistence failure
            raise SettingsSaveError(f"设置保存失败: {exc}") from exc

        await self._apply_side_effects(changed_keys, new_values)
        await self._event_publisher.publish_settings_updated(
            {
                "changed_keys": changed_keys,
                "settings": new_values,
                "notice": notice,
            }
        )
        if (
            notify_floating
            and any(key in _FLOATING_KEYS for key in changed_keys)
            and self._floating_listener
        ):
            await self._floating_listener(changed_keys)
        return new_values, changed_keys

    async def reset(self) -> tuple[dict[str, Any], list[str]]:
        try:
            with self._database.transaction() as session:
                current = self._read_values(session)
                changed_keys = [
                    key
                    for key in RESET_KEYS
                    if current[key] != DEFAULT_SETTINGS[key]
                ]
                new_values = dict(current)
                for key in RESET_KEYS:
                    new_values[key] = DEFAULT_SETTINGS[key]
                if changed_keys:
                    now = format_utc(self._clock.now())
                    repo = SettingsRepository(session)
                    for key in changed_keys:
                        repo.upsert(
                            key,
                            json.dumps(DEFAULT_SETTINGS[key], ensure_ascii=False),
                            now,
                        )
        except Exception as exc:  # noqa: BLE001
            raise SettingsSaveError(f"设置保存失败: {exc}") from exc

        await self._apply_side_effects(changed_keys, new_values)
        await self._event_publisher.publish_settings_updated(
            {
                "changed_keys": changed_keys,
                "settings": new_values,
                "notice": None,
            }
        )
        if any(key in _FLOATING_KEYS for key in changed_keys) and self._floating_listener:
            await self._floating_listener(changed_keys)
        return new_values, changed_keys

    async def _apply_side_effects(self, changed_keys: list[str], values: dict[str, Any]) -> None:
        if "detailed_log" in changed_keys:
            self._logging_runtime.set_detailed(bool(values["detailed_log"]))
        if "refresh_interval_minutes" in changed_keys and self._interval_listener:
            await self._interval_listener(int(values["refresh_interval_minutes"]))
