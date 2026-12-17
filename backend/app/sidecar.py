"""Development/production entry point for the FastAPI sidecar."""

from __future__ import annotations

import os
from collections.abc import Callable

import uvicorn

from app.adapters.registry import PlatformRegistry
from app.main import _default_shutdown_callback, create_app


def _make_shutdown_callback(
    holder: dict[str, uvicorn.Server | None],
) -> Callable[[], None]:
    def shutdown() -> None:
        server = holder.get("server")
        if server is not None:
            server.should_exit = True
            return
        _default_shutdown_callback()

    return shutdown


def create_server(platform_registry: PlatformRegistry | None = None) -> uvicorn.Server:
    """Build a uvicorn server whose graceful shutdown is driven without OS signals."""
    holder: dict[str, uvicorn.Server | None] = {"server": None}
    application = create_app(
        platform_registry=platform_registry,
        shutdown_callback=_make_shutdown_callback(holder),
    )
    config = uvicorn.Config(
        application,
        host="127.0.0.1",
        port=int(os.environ.get("TQ_PORT", "8765")),
        log_level="warning",
        access_log=False,
    )
    server = uvicorn.Server(config)
    holder["server"] = server
    return server


def main() -> None:
    """Start the sidecar on 127.0.0.1 using TQ_PORT or the default port."""
    create_server().run()


if __name__ == "__main__":
    main()
