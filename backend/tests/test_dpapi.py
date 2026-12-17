"""Crypto provider and key helper tests."""

from __future__ import annotations

import sys

import pytest

from app.core.dpapi import (
    CryptoError,
    DpapiCryptoProvider,
    key_digest,
    key_last4,
    mask_api_key,
)
from tests.fakes import FakeCryptoProvider


def test_fake_crypto_roundtrip_and_error() -> None:
    crypto = FakeCryptoProvider()
    encrypted = crypto.encrypt("sk-test-1234")
    assert encrypted != "sk-test-1234"
    assert crypto.decrypt(encrypted) == "sk-test-1234"
    with pytest.raises(CryptoError):
        crypto.decrypt("not-base64")
    with pytest.raises(CryptoError):
        crypto.decrypt("b3RoZXI=")


def test_key_helpers() -> None:
    api_key = "sk-1234567890abcd"
    digest = key_digest(api_key)
    assert len(digest) == 64
    assert digest == key_digest(api_key)
    assert key_last4(api_key) == "abcd"
    assert key_last4("abc") == "abc"
    assert mask_api_key(api_key) == "sk-****abcd"
    assert mask_api_key("short") == "****"


@pytest.mark.skipif(sys.platform != "win32", reason="Windows DPAPI only")
def test_windows_dpapi_roundtrip_and_bad_ciphertext() -> None:
    crypto = DpapiCryptoProvider()
    ciphertext = crypto.encrypt("sk-windows-roundtrip-3f2a")
    assert isinstance(ciphertext, str)
    assert ciphertext != "sk-windows-roundtrip-3f2a"
    assert crypto.decrypt(ciphertext) == "sk-windows-roundtrip-3f2a"
    with pytest.raises(CryptoError):
        crypto.decrypt("not-valid-base64!!!")
    with pytest.raises(CryptoError):
        crypto.decrypt("ZmFrZQ==")
