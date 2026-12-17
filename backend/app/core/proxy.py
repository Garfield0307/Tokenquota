"""Windows system proxy discovery helpers."""

from __future__ import annotations

import urllib.request
from collections.abc import Callable


def system_proxies() -> dict[str, str]:
    """Return proxy URLs configured in the current user's system settings."""
    try:
        proxies = urllib.request.getproxies()
    except Exception:  # noqa: BLE001 - proxy discovery must not crash the app
        return {}
    return {
        key: str(value)
        for key, value in proxies.items()
        if key in {"http", "https"} and value
    }


def proxy_for_url(url: str, provider: Callable[[], dict[str, str]] = system_proxies) -> str | None:
    """Select the proxy matching a URL scheme, or None when no proxy applies."""
    proxies = provider()
    scheme = url.split("://", 1)[0].lower()
    if scheme == "https":
        return proxies.get("https") or proxies.get("http")
    return proxies.get("http")
