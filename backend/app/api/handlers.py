"""Unified FastAPI exception handlers."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.errors import DomainError, field_errors

logger = logging.getLogger("tokenquota.api")


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(DomainError)
    async def handle_domain_error(_request: Request, exc: DomainError) -> JSONResponse:
        return JSONResponse(status_code=exc.http_status, content=exc.envelope())

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        fields: list[tuple[str, str]] = []
        for error in exc.errors():
            location = ".".join(str(part) for part in error.get("loc", ()))
            fields.append((location or "request", str(error.get("msg", "参数非法"))))
        content: dict[str, Any] = {
            "code": 10001,
            "message": "参数校验失败",
            "data": field_errors(fields),
        }
        return JSONResponse(status_code=422, content=content)

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        _request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        status_code = exc.status_code
        if status_code == 404:
            code, message = 10002, "资源不存在"
        elif status_code == 405:
            code, message = 10004, "请求方法不允许"
        elif status_code == 401:
            code, message = 10000, "未认证或会话令牌无效"
        else:
            code, message = 50000, str(exc.detail)
        return JSONResponse(
            status_code=status_code,
            content={"code": code, "message": message, "data": None},
        )

    @app.exception_handler(IntegrityError)
    async def handle_integrity_error(_request: Request, exc: IntegrityError) -> JSONResponse:
        detail = str(exc.orig) if getattr(exc, "orig", None) is not None else str(exc)
        if "accounts.api_key_hash" in detail:
            return JSONResponse(
                status_code=409,
                content={"code": 11002, "message": "该 API Key 已存在", "data": None},
            )
        logger.error(
            "数据库约束冲突",
            extra={"event": "db_integrity_error", "fields": {"result": "failed"}},
        )
        return JSONResponse(
            status_code=500,
            content={"code": 13001, "message": "数据库或存储内部错误", "data": None},
        )

    @app.exception_handler(SQLAlchemyError)
    async def handle_sqlalchemy_error(_request: Request, exc: SQLAlchemyError) -> JSONResponse:
        logger.error(
            "数据库操作失败",
            extra={"event": "db_error", "fields": {"result": "failed"}},
        )
        return JSONResponse(
            status_code=500,
            content={"code": 13001, "message": "数据库或存储内部错误", "data": None},
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception(
            "未处理异常",
            exc_info=exc,
            extra={"event": "unhandled_exception", "fields": {"result": "failed"}},
        )
        return JSONResponse(
            status_code=500,
            content={"code": 50000, "message": "服务内部错误", "data": None},
        )
