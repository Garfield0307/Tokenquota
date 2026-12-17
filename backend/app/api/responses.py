"""Helpers for building the unified response envelope."""

from __future__ import annotations

from typing import Any


def success(data: Any = None, message: str = "ok") -> dict[str, Any]:
    return {"code": 0, "message": message, "data": data}
