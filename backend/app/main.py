"""FastAPI application factory for the TokenQuota sidecar."""

from __future__ import annotations

import asyncio
import os
import signal
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI

from app import __version__
from app.adapters.registry import PlatformRegistry, default_registry
from app.api.handlers import register_exception_handlers
from app.api.middleware import ApiGuardMiddleware
from app.api.v1.accounts import router as accounts_router
from app.api.v1.diagnostics import router as diagnostics_router
from app.api.v1.events import router as events_router
from app.api.v1.floating import router as floating_router
from app.api.v1.health import router as health_router
from app.api.v1.platforms import router as platforms_router
from app.api.v1.quota import router as quota_router
from app.api.v1.refresh import router as refresh_router
from app.api.v1.settings import router as settings_router
from app.api.v1.summary import router as summary_router
from app.api.v1.system import router as system_router
from app.core.clock import Clock, SystemClock, format_utc
from app.core.config import AppConfig
from app.core.container import AppContainer
from app.core.dpapi import CryptoProvider, DpapiCryptoProvider
from app.core.events import EventPublisher
from app.core.logging import LoggingRuntime, begin_run, end_run_cleanly
from app.core.runtime import RuntimeState, RuntimeStatus
from app.core.tasks import TaskManager
from app.db.bootstrap import bootstrap_database
from app.db.engine import Database
from app.services.accounts import AccountService
from app.services.app_services import AppServices
from app.services.diagnostics import DiagnosticsService
from app.services.floating import FloatingService
from app.services.notifications import NotificationService
from app.services.quota import QuotaService
from app.services.refresh import SchedulerService
from app.services.retention import RetentionService
from app.services.settings import SettingsService
from app.services.summary import SummaryService
from app.services.system import SystemService
from app.services.trend import TrendService

MAINTENANCE_INTERVAL_SECONDS = 24 * 60 * 60


def _default_shutdown_callback() -> None:
    try:
        os.kill(os.getpid(), signal.SIGINT)
    except Exception:  # noqa: BLE001 - desktop shell will force terminate after timeout
        return


def _build_services(
    *,
    config: AppConfig,
    clock: Clock,
    crypto: CryptoProvider,
    database: Database,
    logging_runtime: LoggingRuntime,
    runtime: RuntimeStatus,
    event_publisher: EventPublisher,
    task_manager: TaskManager,
    registry: PlatformRegistry,
    started_at: str,
    recovery: dict[str, Any] | None,
    corrupt_file: str | None,
) -> tuple[AppServices, SystemService]:
    settings_service = SettingsService(database, clock, logging_runtime, event_publisher)
    account_service = AccountService(
        database,
        clock,
        crypto,
        registry,
        settings_service,
        event_publisher,
    )
    scheduler = SchedulerService(
        database,
        clock,
        crypto,
        registry,
        settings_service,
        event_publisher,
    )
    account_service.set_refreshing_provider(scheduler.refreshing_accounts)
    summary_service = SummaryService(database, clock)
    trend_service = TrendService(database, clock, settings_service)
    quota_service = QuotaService(database, clock, settings_service)
    notification_service = NotificationService(
        database,
        clock,
        settings_service,
        event_publisher,
    )
    floating_service = FloatingService(database, clock, settings_service, event_publisher)
    system_service = SystemService(
        database,
        config,
        clock,
        runtime,
        logging_runtime,
        scheduler,
        task_manager,
        started_at=started_at,
        recovery=recovery,
        corrupt_file=corrupt_file,
    )
    diagnostics_service = DiagnosticsService(config, clock, logging_runtime)
    retention_service = RetentionService(database, clock)

    settings_service.set_interval_listener(scheduler.set_refresh_interval)
    settings_service.set_floating_listener(floating_service.on_settings_changed)
    account_service.add_change_listener(floating_service.on_account_changed)
    account_service.add_change_listener(scheduler.on_account_changed)
    account_service.add_credential_error_listener(notification_service.evaluate_credential_error)
    account_service.add_credential_restored_listener(notification_service.on_credential_restored)
    scheduler.set_notification_evaluator(notification_service.evaluate_round)
    scheduler.add_query_finished_listener(floating_service.on_account_changed)

    services = AppServices(
        settings=settings_service,
        accounts=account_service,
        scheduler=scheduler,
        summary=summary_service,
        trend=trend_service,
        quota=quota_service,
        notifications=notification_service,
        floating=floating_service,
        system=system_service,
        diagnostics=diagnostics_service,
        retention=retention_service,
    )
    return services, system_service


def _build_lifespan(
    config_override: AppConfig | None,
    clock_override: Clock | None,
    crypto_override: CryptoProvider | None,
    registry_override: PlatformRegistry | None,
    shutdown_callback_override: Callable[[], None] | None,
) -> Any:
    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        config = config_override or AppConfig.from_env()
        clock: Clock = clock_override or SystemClock()
        crypto = crypto_override or DpapiCryptoProvider()
        registry = registry_override or default_registry(clock)
        logging_runtime = LoggingRuntime(
            config.log_dir,
            clock,
            app_version=config.app_version,
        )
        logging_runtime.install_crash_handlers()
        container: AppContainer | None = None
        marked_running = False
        try:
            outcome = bootstrap_database(
                config,
                clock,
                logging_runtime.get_logger("db"),
            )
            runtime = RuntimeStatus(outcome.state)
            database: Database | None = None
            if outcome.state == RuntimeState.OK:
                database = Database(config.db_path)
            started_at = format_utc(clock.now())
            event_publisher = EventPublisher(clock)
            task_manager = TaskManager()
            shutdown_callback = shutdown_callback_override
            if shutdown_callback is None and config.env != "test":
                shutdown_callback = _default_shutdown_callback
            container = AppContainer(
                config=config,
                clock=clock,
                crypto=crypto,
                logging_runtime=logging_runtime,
                runtime=runtime,
                event_publisher=event_publisher,
                task_manager=task_manager,
                started_at=started_at,
                database=database,
                recovery=outcome.recovery,
                platform_registry=registry,
                shutdown_callback=shutdown_callback,
                corrupt_file=outcome.corrupt_file,
            )
            application.state.container = container

            if outcome.state == RuntimeState.OK and database is not None:
                services, system_service = _build_services(
                    config=config,
                    clock=clock,
                    crypto=crypto,
                    database=database,
                    logging_runtime=logging_runtime,
                    runtime=runtime,
                    event_publisher=event_publisher,
                    task_manager=task_manager,
                    registry=registry,
                    started_at=started_at,
                    recovery=outcome.recovery,
                    corrupt_file=outcome.corrupt_file,
                )
                container.services = services
                container.system_service = system_service
                system_service.set_shutdown_callback(shutdown_callback)
                begin_run(
                    config.data_dir,
                    logging_runtime.get_logger("app"),
                    clock,
                )
                marked_running = True
                services.scheduler.start(task_manager)

                async def maintenance_loop() -> None:
                    while True:
                        try:
                            await asyncio.to_thread(
                                services.retention.cleanup_expired_snapshots
                            )
                            logging_runtime.cleanup()
                        except asyncio.CancelledError:
                            raise
                        except Exception:  # noqa: BLE001
                            logging_runtime.get_logger("maintenance").exception(
                                "后台清理任务失败",
                            )
                        await asyncio.sleep(MAINTENANCE_INTERVAL_SECONDS)

                task_manager.create_task(maintenance_loop(), name="maintenance-loop")
            else:
                system_service = SystemService(
                    None,
                    config,
                    clock,
                    runtime,
                    logging_runtime,
                    None,
                    task_manager,
                    started_at=started_at,
                    recovery=outcome.recovery,
                    corrupt_file=outcome.corrupt_file,
                )
                system_service.set_shutdown_callback(shutdown_callback)
                container.system_service = system_service
            yield
        finally:
            if marked_running and container is not None:
                end_run_cleanly(container.config.data_dir)
            if container is not None:
                await container.task_manager.cancel_all()
                if container.database is not None:
                    container.database.dispose()
            application.state.container = None
            logging_runtime.shutdown()

    return lifespan


def create_app(
    config: AppConfig | None = None,
    *,
    clock: Clock | None = None,
    crypto: CryptoProvider | None = None,
    platform_registry: PlatformRegistry | None = None,
    shutdown_callback: Callable[[], None] | None = None,
) -> FastAPI:
    """Create and configure the FastAPI application."""
    application = FastAPI(
        title="TokenQuota Backend",
        version=__version__,
        lifespan=_build_lifespan(
            config,
            clock,
            crypto,
            platform_registry,
            shutdown_callback,
        ),
    )
    application.state.container = None
    application.add_middleware(ApiGuardMiddleware)
    register_exception_handlers(application)
    application.include_router(health_router)
    application.include_router(events_router)
    application.include_router(accounts_router)
    application.include_router(platforms_router)
    application.include_router(quota_router)
    application.include_router(summary_router)
    application.include_router(refresh_router)
    application.include_router(floating_router)
    application.include_router(settings_router)
    application.include_router(system_router)
    application.include_router(diagnostics_router)
    return application


app = create_app()
