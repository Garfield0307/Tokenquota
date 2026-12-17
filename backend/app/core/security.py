"""Security helpers shared by middleware and services."""

from __future__ import annotations

import secrets

MAX_BODY_BYTES = 1024 * 1024


def verify_bearer_token(authorization: str | None, expected_token: str) -> bool:
    """Validate an Authorization: Bearer header using constant-time comparison."""
    if not authorization or not authorization.startswith("Bearer "):
        return False
    provided = authorization[len("Bearer ") :].strip()
    if not provided:
        return False
    return secrets.compare_digest(provided, expected_token)
