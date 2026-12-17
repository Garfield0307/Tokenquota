"""Account and credential lifecycle service."""

from __future__ import annotations

import logging
import secrets
from collections.abc import Awaitable, Callable
from datetime import timedelta
from typing import Any

from sqlalchemy.exc import IntegrityError

from app.adapters.base import DataMode, ErrorType, ValidateResult
from app.adapters.registry import PlatformRegistry
from app.core.clock import Clock, format_utc
from app.core.dpapi import CryptoError, CryptoProvider, key_digest, key_last4
from app.core.errors import (
    AccountLimitError,
    AccountNotFoundError,
    CredentialInvalidError,
    DomainError,
    DuplicateKeyError,
    PlatformQueryError,
    StorageError,
    ValidationError,
    field_errors,
)
from app.core.events import EventPublisher
from app.db.engine import Database
from app.models.account import Account
from app.models.query_status import QueryStatus
from app.repositories.accounts import AccountRepository, QueryStatusRepository
from app.services.account_views import build_account_view, data_mode_label, platform_name
from app.services.settings import SettingsService

logger = logging.getLogger("tokenquota.account")

ChangeListener = Callable[[str, str], Awaitable[None]]
CredentialListener = Callable[[str], Awaitable[None]]
RefreshingProvider = Callable[[], set[str]]


class AccountService:
    def __init__(
        self,
        database: Database,
        clock: Clock,
        crypto: CryptoProvider,
        registry: PlatformRegistry,
        settings_service: SettingsService,
        event_publisher: EventPublisher,
        *,
        id_factory: Callable[[], str] | None = None,
    ) -> None:
        self._database = database
        self._clock = clock
        self._crypto = crypto
        self._registry = registry
        self._settings_service = settings_service
        self._event_publisher = event_publisher
        self._id_factory = id_factory or self._new_account_id
        self._refreshing_provider: RefreshingProvider = lambda: set()
        self._change_listeners: list[ChangeListener] = []
        self._credential_error_listeners: list[CredentialListener] = []
        self._credential_restored_listeners: list[CredentialListener] = []

    @staticmethod
    def _new_account_id() -> str:
        return f"acc_{secrets.token_hex(13).upper()}"

    def set_refreshing_provider(self, provider: RefreshingProvider) -> None:
        self._refreshing_provider = provider

    def add_change_listener(self, listener: ChangeListener) -> None:
        self._change_listeners.append(listener)

    def add_credential_error_listener(self, listener: CredentialListener) -> None:
        self._credential_error_listeners.append(listener)

    def add_credential_restored_listener(self, listener: CredentialListener) -> None:
        self._credential_restored_listeners.append(listener)

    def _refreshing_set(self) -> set[str]:
        try:
            return set(self._refreshing_provider())
        except Exception:  # noqa: BLE001 - provider is diagnostic only
            return set()

    def _interval_minutes(self) -> int:
        return self._settings_service.get_refresh_interval_minutes()

    def _decrypt_ok(self, account: Account) -> bool:
        try:
            self._crypto.decrypt(account.api_key_cipher)
        except Exception:  # noqa: BLE001 - any decrypt failure is a credential error
            return False
        return True

    def _collect_views(
        self,
        account_id: str | None = None,
        *,
        include_detail: bool = False,
    ) -> tuple[list[dict[str, Any]], list[tuple[str, dict[str, Any]]]]:
        interval = self._interval_minutes()
        refreshing = self._refreshing_set()
        now_text = format_utc(self._clock.now())
        with self._database.transaction() as session:
            repo = AccountRepository(session)
            if account_id is not None:
                account = repo.get_by_id(account_id)
                if account is None:
                    raise AccountNotFoundError()
                accounts = [account]
            else:
                accounts = repo.list_all()
            for account in accounts:
                if not self._decrypt_ok(account) and account.credential_status != "decrypt_failed":
                    account.credential_status = "decrypt_failed"
                    account.updated_at = now_text
            views = [
                build_account_view(
                    session,
                    account,
                    clock=self._clock,
                    refresh_interval_minutes=interval,
                    is_refreshing=account.id in refreshing,
                    include_detail=include_detail,
                )
                for account in accounts
            ]
        failed_views = [
            (account.id, view)
            for account, view in zip(accounts, views, strict=True)
            if account.credential_status == "decrypt_failed"
        ]
        return views, failed_views

    async def list_accounts(self) -> list[dict[str, Any]]:
        # Determine which accounts newly transition to decrypt_failed before the
        # transaction so we can emit events only for transitions.
        previously_failed: set[str] = set()
        with self._database.session() as session:
            for account in AccountRepository(session).list_all():
                if account.credential_status == "decrypt_failed":
                    previously_failed.add(account.id)
        views, failed_views = self._collect_views()
        new_failures = [(aid, view) for aid, view in failed_views if aid not in previously_failed]
        for account_id, view in new_failures:
            await self._publish_credential_error(account_id, view)
        return views

    async def get_account(self, account_id: str) -> dict[str, Any]:
        with self._database.session() as session:
            account = AccountRepository(session).get_by_id(account_id)
            if account is None:
                raise AccountNotFoundError()
            was_failed = account.credential_status == "decrypt_failed"
        views, failed_views = self._collect_views(account_id, include_detail=True)
        if not was_failed and failed_views and failed_views[0][0] == account_id:
            await self._publish_credential_error(account_id, failed_views[0][1])
        return views[0]

    async def _publish_credential_error(self, account_id: str, view: dict[str, Any]) -> None:
        logger.warning(
            "账号凭证无法解密",
            extra={
                "event": "credential_decrypt_failed",
                "fields": {"account_id": account_id, "error_type": "CREDENTIAL_DECRYPT_FAILED"},
            },
        )
        await self._event_publisher.publish_account_updated(
            {
                "action": "credential_error",
                "account_id": account_id,
                "account": view,
                "occurred_at": format_utc(self._clock.now()),
            }
        )
        for listener in self._credential_error_listeners:
            await listener(account_id)

    def _get_view(
        self,
        account_id: str,
        *,
        include_detail: bool = False,
    ) -> dict[str, Any] | None:
        interval = self._interval_minutes()
        refreshing = self._refreshing_set()
        with self._database.session() as session:
            account = AccountRepository(session).get_by_id(account_id)
            if account is None:
                return None
            return build_account_view(
                session,
                account,
                clock=self._clock,
                refresh_interval_minutes=interval,
                is_refreshing=account_id in refreshing,
                include_detail=include_detail,
            )

    async def _publish_account_change(
        self,
        action: str,
        account_id: str,
        view: dict[str, Any] | None,
    ) -> None:
        await self._event_publisher.publish_account_updated(
            {
                "action": action,
                "account_id": account_id,
                "account": view,
                "occurred_at": format_utc(self._clock.now()),
            }
        )
        for listener in self._change_listeners:
            await listener(account_id, action)

    def _validate_key(self, api_key: Any) -> str:
        if not isinstance(api_key, str):
            raise ValidationError(data=field_errors([("api_key", "API Key 必须是字符串")]))
        trimmed = api_key.strip()
        if not trimmed:
            raise ValidationError(data=field_errors([("api_key", "API Key 不能为空")]))
        if len(trimmed) > 200:
            raise ValidationError(
                data=field_errors([("api_key", "API Key 长度不能超过 200 个字符")])
            )
        return trimmed

    def _validate_name(self, name: Any) -> str | None:
        if name is None:
            return None
        if not isinstance(name, str):
            raise ValidationError(data=field_errors([("name", "备注名必须是字符串")]))
        trimmed = name.strip()
        if trimmed == "":
            return ""
        if len(trimmed) > 30:
            raise ValidationError(
                data=field_errors([("name", "备注名长度需为 1–30 个字符")])
            )
        return trimmed

    def _map_validation_error(self, result: ValidateResult) -> DomainError | None:
        if result.valid:
            return None
        error = result.error
        if error is None:
            return CredentialInvalidError()
        if error.type == ErrorType.AUTH_INVALID:
            return CredentialInvalidError(error.message)
        if error.type == ErrorType.PERMISSION_OR_RATE_LIMITED:
            return PlatformQueryError(
                error.message,
                code=12002,
                http_status=502,
                data={"error_type": str(error.type)},
            )
        if error.type == ErrorType.NETWORK_ERROR:
            return PlatformQueryError(
                error.message,
                code=12001,
                http_status=502,
                data={"error_type": str(error.type)},
            )
        return PlatformQueryError(
            error.message,
            code=12001,
            http_status=502,
            data={"error_type": str(error.type)},
        )

    async def _validate_credentials(
        self,
        api_key: str,
        platform: str = "deepseek",
        data_mode: DataMode = "balance",
    ) -> None:
        adapter = self._registry.get(platform, data_mode)
        result = await adapter.validate_credentials(api_key)
        mapped = self._map_validation_error(result)
        if mapped is not None:
            raise mapped

    def _validate_platform_mode(self, platform: Any, data_mode: Any) -> tuple[str, DataMode]:
        errors: list[tuple[str, str]] = []
        clean_platform = platform.strip() if isinstance(platform, str) else ""
        clean_mode = data_mode.strip() if isinstance(data_mode, str) else ""
        if not clean_platform:
            errors.append(("platform", "平台不能为空"))
        if clean_mode not in ("balance", "quota"):
            errors.append(("data_mode", "账户类型必须是 balance 或 quota"))
        if errors:
            raise ValidationError(data=field_errors(errors))
        mode: DataMode = "quota" if clean_mode == "quota" else "balance"
        if not self._registry.has(clean_platform, mode):
            raise ValidationError(
                data=field_errors([("platform", "不支持的平台或账户类型")])
            )
        return clean_platform, mode

    def _default_account_name(
        self,
        platform: str,
        data_mode: str,
        count: int,
    ) -> str:
        if platform == "deepseek" and data_mode == "balance":
            return f"DeepSeek 账号 {count + 1}"
        label = platform_name(platform)
        if platform == "minimax":
            label = f"{label} {data_mode_label(platform, data_mode)}"
        return f"{label} 账号 {count + 1}"

    def _duplicate_account(
        self,
        platform: str,
        data_mode: str,
        digest: str,
        *,
        exclude_id: str | None = None,
    ) -> Account | None:
        with self._database.session() as session:
            account = AccountRepository(session).get_by_platform_and_hash(
                platform,
                digest,
                data_mode,
            )
            if account is not None and account.id != exclude_id:
                return account
            return None

    async def create_account(
        self,
        api_key: Any,
        name: Any = None,
        platform: str = "deepseek",
        data_mode: str = "balance",
    ) -> dict[str, Any]:
        clean_platform, clean_mode = self._validate_platform_mode(platform, data_mode)
        clean_key = self._validate_key(api_key)
        clean_name = self._validate_name(name)
        digest = key_digest(clean_key)
        with self._database.session() as session:
            repo = AccountRepository(session)
            count = repo.count()
            if count >= 20:
                raise AccountLimitError()
            duplicate = repo.get_by_platform_and_hash(clean_platform, digest, clean_mode)
            if duplicate is not None:
                raise DuplicateKeyError(
                    f"该 API Key 已存在于账号『{duplicate.name}』",
                    data={"account_id": duplicate.id, "account_name": duplicate.name},
                )
        await self._validate_credentials(clean_key, clean_platform, clean_mode)

        interval = self._interval_minutes()
        now = self._clock.now()
        now_text = format_utc(now)
        next_refresh = format_utc(now + timedelta(minutes=interval))
        account_id = self._id_factory()
        final_name = (
            clean_name
            if clean_name
            else self._default_account_name(clean_platform, clean_mode, count)
        )
        try:
            cipher = self._crypto.encrypt(clean_key)
        except CryptoError as exc:
            raise StorageError("API Key 加密失败") from exc
        last4 = key_last4(clean_key) if len(clean_key) >= 8 else ""
        try:
            with self._database.transaction() as session:
                repo = AccountRepository(session)
                repo.add(
                    Account(
                        id=account_id,
                        platform=clean_platform,
                        data_mode=clean_mode,
                        name=final_name,
                        api_key_cipher=cipher,
                        api_key_last4=last4,
                        api_key_hash=digest,
                        credential_status="normal",
                        enabled=1,
                        created_at=now_text,
                        updated_at=now_text,
                        key_updated_at=now_text,
                    )
                )
                QueryStatusRepository(session).add(
                    QueryStatus(
                        account_id=account_id,
                        last_query_status="UNKNOWN",
                        consecutive_failures=0,
                        next_refresh_at=next_refresh,
                        updated_at=now_text,
                    )
                )
        except IntegrityError as exc:
            raise DuplicateKeyError("该 API Key 已存在") from exc
        view = self._get_view(account_id)
        assert view is not None
        await self._publish_account_change("created", account_id, view)
        return view

    async def update_account(self, account_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        if not patch:
            raise ValidationError(data=field_errors([("request", "至少提供一个字段")]))
        if "enabled" in patch and not isinstance(patch["enabled"], bool):
            raise ValidationError(data=field_errors([("enabled", "必须是布尔值")]))
        clean_name = self._validate_name(patch["name"]) if "name" in patch else None
        interval = self._interval_minutes()
        now = self._clock.now()
        now_text = format_utc(now)
        with self._database.transaction() as session:
            repo = AccountRepository(session)
            account = repo.get_by_id(account_id)
            if account is None:
                raise AccountNotFoundError()
            if "name" in patch:
                if clean_name == "" or clean_name is None:
                    account.name = self._default_account_name(
                        account.platform,
                        account.data_mode or "balance",
                        repo.count(),
                    )
                else:
                    account.name = clean_name
            if "enabled" in patch:
                new_enabled = 1 if patch["enabled"] else 0
                if new_enabled != account.enabled:
                    account.enabled = new_enabled
                    status_repo = QueryStatusRepository(session)
                    query_status = status_repo.get(account_id)
                    if query_status is None:
                        query_status = QueryStatus(
                            account_id=account_id,
                            last_query_status="UNKNOWN",
                            consecutive_failures=0,
                            updated_at=now_text,
                        )
                        status_repo.add(query_status)
                    if new_enabled == 1:
                        query_status.next_refresh_at = format_utc(
                            now + timedelta(minutes=interval)
                        )
                    query_status.updated_at = now_text
            account.updated_at = now_text
        view = self._get_view(account_id)
        assert view is not None
        await self._publish_account_change("updated", account_id, view)
        return view

    async def update_key(self, account_id: str, api_key: Any) -> dict[str, Any]:
        clean_key = self._validate_key(api_key)
        digest = key_digest(clean_key)
        with self._database.session() as session:
            account = AccountRepository(session).get_by_id(account_id)
            if account is None:
                raise AccountNotFoundError()
            platform = account.platform
            account_mode = account.data_mode or "balance"
            duplicate = AccountRepository(session).get_by_platform_and_hash(
                platform,
                digest,
                account_mode,
            )
            if duplicate is not None and duplicate.id != account_id:
                raise DuplicateKeyError(
                    f"该 API Key 已存在于账号『{duplicate.name}』",
                    data={"account_id": duplicate.id, "account_name": duplicate.name},
                )
        await self._validate_credentials(
            clean_key,
            platform,
            "quota" if account_mode == "quota" else "balance",
        )
        try:
            cipher = self._crypto.encrypt(clean_key)
        except CryptoError as exc:
            raise StorageError("API Key 加密失败") from exc
        last4 = key_last4(clean_key) if len(clean_key) >= 8 else ""
        now_text = format_utc(self._clock.now())
        restored = False
        try:
            with self._database.transaction() as session:
                account = AccountRepository(session).get_by_id(account_id)
                if account is None:
                    raise AccountNotFoundError()
                restored = account.credential_status == "decrypt_failed"
                account.api_key_cipher = cipher
                account.api_key_last4 = last4
                account.api_key_hash = digest
                account.credential_status = "normal"
                account.key_updated_at = now_text
                account.updated_at = now_text
        except IntegrityError as exc:
            raise DuplicateKeyError("该 API Key 已存在") from exc
        view = self._get_view(account_id)
        assert view is not None
        await self._publish_account_change(
            "credential_restored" if restored else "key_updated",
            account_id,
            view,
        )
        if restored:
            for listener in self._credential_restored_listeners:
                await listener(account_id)
        return view

    async def delete_account(self, account_id: str) -> dict[str, Any]:
        with self._database.transaction() as session:
            account = AccountRepository(session).get_by_id(account_id)
            if account is None:
                raise AccountNotFoundError()
            session.delete(account)
        await self._publish_account_change("deleted", account_id, None)
        return {"deleted": True, "account_id": account_id}
