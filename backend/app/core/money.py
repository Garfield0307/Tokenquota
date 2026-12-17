"""Decimal money helpers; binary floating point is never used for amounts."""

from __future__ import annotations

import re
from collections.abc import Iterable
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

_DECIMAL_RE = re.compile(r"^[+-]?\d+(?:\.\d+)?$")


def parse_decimal(text: str) -> Decimal:
    """Parse a validated decimal string; reject NaN, Infinity, exponents and blanks."""
    if not isinstance(text, str):
        raise ValueError("金额必须是十进制字符串")
    stripped = text.strip()
    if not _DECIMAL_RE.match(stripped):
        raise ValueError(f"非法金额格式: {text!r}")
    try:
        value = Decimal(stripped)
    except InvalidOperation as exc:
        raise ValueError(f"非法金额格式: {text!r}") from exc
    if not value.is_finite():
        raise ValueError(f"非法金额格式: {text!r}")
    return value


def is_valid_decimal(text: str) -> bool:
    try:
        parse_decimal(text)
    except ValueError:
        return False
    return True


def sum_decimals(values: Iterable[str]) -> Decimal:
    total = Decimal("0")
    for value in values:
        total += parse_decimal(value)
    return total


def quantize_half_up(value: Decimal, places: int = 2) -> Decimal:
    """Round a Decimal using ROUND_HALF_UP for summary display."""
    exponent = Decimal(1).scaleb(-places)
    return value.quantize(exponent, rounding=ROUND_HALF_UP)


def format_money(
    value: str | Decimal,
    *,
    min_places: int = 2,
    thousands: bool = True,
) -> str:
    """Format money without scientific notation, preserving extra precision."""
    decimal_value = value if isinstance(value, Decimal) else parse_decimal(value)
    if not decimal_value.is_finite():
        raise ValueError("金额必须是有限数值")
    negative = decimal_value < 0
    absolute = -decimal_value if negative else decimal_value
    text = format(absolute, "f")
    if "." in text:
        integer_part, fraction_part = text.split(".", 1)
    else:
        integer_part, fraction_part = text, ""
    if len(fraction_part) < min_places:
        fraction_part = fraction_part.ljust(min_places, "0")
    if thousands:
        integer_part = f"{int(integer_part):,}"
    sign = "-" if negative and decimal_value != 0 else ""
    return f"{sign}{integer_part}.{fraction_part}"
