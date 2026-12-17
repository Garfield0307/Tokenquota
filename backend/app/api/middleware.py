"""Pure ASGI guard middleware: bearer auth, body limit and runtime-state gating."""

from __future__ import annotations

from typing import Any

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.container import AppContainer
from app.core.security import MAX_BODY_BYTES, verify_bearer_token


def _json_error(status_code: int, code: int, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"code": code, "message": message, "data": None},
    )


class ApiGuardMiddleware:
    """Apply authentication and runtime-state checks without buffering bodies."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path = str(scope.get("path", ""))
        if not path.startswith("/api/"):
            await self.app(scope, receive, send)
            return

        app_obj: Any = scope.get("app")
        container: AppContainer | None = None
        state = getattr(app_obj, "state", None)
        if state is not None:
            container = getattr(state, "container", None)
        if container is None:
            response = _json_error(503, 13005, "后端服务尚未初始化")
            await response(scope, receive, send)
            return

        headers = Headers(scope=scope)
        if not verify_bearer_token(
            headers.get("authorization"),
            container.config.session_token,
        ):
            response = _json_error(401, 10000, "未认证或会话令牌无效")
            await response(scope, receive, send)
            return

        content_length = headers.get("content-length")
        if content_length is not None:
            try:
                if int(content_length) > MAX_BODY_BYTES:
                    response = _json_error(413, 10005, "请求体过大")
                    await response(scope, receive, send)
                    return
            except ValueError:
                pass

        denial = container.runtime.check_path(path)
        if denial is not None:
            status_code, code, message = denial
            response = _json_error(status_code, code, message)
            await response(scope, receive, send)
            return

        await self.app(scope, receive, send)


async def _send_message(send: Send, message: Message) -> None:
    await send(message)
