"""Container for business services assembled at application startup."""

from __future__ import annotations

from dataclasses import dataclass

from app.services.accounts import AccountService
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


@dataclass
class AppServices:
    settings: SettingsService
    accounts: AccountService
    scheduler: SchedulerService
    summary: SummaryService
    trend: TrendService
    quota: QuotaService
    notifications: NotificationService
    floating: FloatingService
    system: SystemService
    diagnostics: DiagnosticsService
    retention: RetentionService
