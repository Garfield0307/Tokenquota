"""Decimal money utility tests."""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.core.money import (
    format_money,
    is_valid_decimal,
    parse_decimal,
    quantize_half_up,
    sum_decimals,
)


def test_parse_and_validate_decimal_strings() -> None:
    assert parse_decimal("110.00") == Decimal("110.00")
    assert parse_decimal("-0.50") == Decimal("-0.50")
    assert parse_decimal("+3.1") == Decimal("3.1")
    assert is_valid_decimal("0")
    for bad in ("", "  ", "1e3", "NaN", "Infinity", "12.3.4", "abc", "--1"):
        assert is_valid_decimal(bad) is False
        with pytest.raises(ValueError):
            parse_decimal(bad)


def test_sum_and_round_half_up() -> None:
    total = sum_decimals(["0.10", "0.20", "110.00"])
    assert total == Decimal("110.30")
    assert quantize_half_up(Decimal("1.005")) == Decimal("1.01")
    assert quantize_half_up(Decimal("2.675")) == Decimal("2.68")
    assert quantize_half_up(Decimal("-1.005")) == Decimal("-1.01")


def test_format_money_preserves_precision_and_groups() -> None:
    assert format_money("1234.5") == "1,234.50"
    assert format_money("1234.5678") == "1,234.5678"
    assert format_money("0") == "0.00"
    assert format_money("-1234.5") == "-1,234.50"
    assert format_money("1234.50", thousands=False) == "1234.50"
    assert format_money(Decimal("1000000")) == "1,000,000.00"
