"""Test-only sidecar entry point with the deterministic mock DeepSeek adapter."""

from __future__ import annotations

import os

from app.adapters.registry import PlatformRegistry
from app.sidecar import create_server
from app.testing.mock_adapter import register_mock_adapters


def main() -> None:
    if os.environ.get("TQ_ENV") != "test":
        raise SystemExit("mock sidecar is only available when TQ_ENV=test")
    registry = PlatformRegistry()
    register_mock_adapters(registry)
    create_server(platform_registry=registry).run()


if __name__ == "__main__":
    main()
