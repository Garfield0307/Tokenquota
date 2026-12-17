"""Default values for persisted application settings (20 keys)."""

from __future__ import annotations

import json
from typing import Any

DEFAULT_SETTINGS: dict[str, Any] = {
    "refresh_interval_minutes": 30,
    "auto_start": False,
    "start_minimized": True,
    "close_to_tray": True,
    "first_close_hint_shown": False,
    "notif_master": True,
    "notif_low_balance": True,
    "notif_balance_unavailable": True,
    "notif_query_failure": True,
    "notif_credential_error": True,
    "threshold_cny": "10.00",
    "threshold_usd": "0.00",
    "quota_alert_enabled": True,
    "quota_alert_remaining_percent": 20,
    "theme": "system",
    "floating_visible": False,
    "floating_account": "auto",
    "floating_position": None,
    "detailed_log": False,
    "main_window_state": None,
}


def encoded_default_settings() -> dict[str, str]:
    """Return default settings serialized as JSON text for app_settings.value."""
    return {key: json.dumps(value, ensure_ascii=False) for key, value in DEFAULT_SETTINGS.items()}
