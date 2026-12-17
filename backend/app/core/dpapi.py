"""API Key protection via Windows DPAPI and related key helpers."""

from __future__ import annotations

import base64
import ctypes
import hashlib
import sys
from ctypes import wintypes
from typing import Any, Protocol


class CryptoError(Exception):
    """Raised when encrypting or decrypting a credential fails."""


class CryptoProvider(Protocol):
    def encrypt(self, plaintext: str) -> str:
        """Encrypt plaintext into a Base64 ciphertext string."""
        ...

    def decrypt(self, ciphertext: str) -> str:
        """Decrypt a Base64 ciphertext string into plaintext."""
        ...


class _DataBlob(ctypes.Structure):
    _fields_ = [
        ("cbData", wintypes.DWORD),
        ("pbData", ctypes.POINTER(ctypes.c_char)),
    ]


class DpapiCryptoProvider:
    """DPAPI current-user provider implemented with ctypes."""

    _DESCRIPTION = "TokenQuota API Key"

    def encrypt(self, plaintext: str) -> str:
        if not plaintext:
            raise CryptoError("待加密内容为空")
        raw = self._protect(plaintext.encode("utf-8"))
        return base64.b64encode(raw).decode("ascii")

    def decrypt(self, ciphertext: str) -> str:
        if not ciphertext:
            raise CryptoError("密文为空")
        try:
            raw = base64.b64decode(ciphertext, validate=True)
        except Exception as exc:  # noqa: BLE001 - normalize all decoding failures
            raise CryptoError("密文不是有效的 Base64") from exc
        plain = self._unprotect(raw)
        try:
            return plain.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise CryptoError("解密结果不是有效的 UTF-8") from exc

    def _protect(self, data: bytes) -> bytes:
        return self._call_dpapi(data, encrypt=True)

    def _unprotect(self, data: bytes) -> bytes:
        return self._call_dpapi(data, encrypt=False)

    def _call_dpapi(self, data: bytes, *, encrypt: bool) -> bytes:
        if sys.platform != "win32":
            raise CryptoError("当前系统不支持 Windows DPAPI")
        crypt32: Any = ctypes.WinDLL("crypt32", use_last_error=True)
        kernel32: Any = ctypes.WinDLL("kernel32", use_last_error=True)

        buffer = ctypes.create_string_buffer(data, len(data))
        blob_in = _DataBlob(
            cbData=len(data),
            pbData=ctypes.cast(buffer, ctypes.POINTER(ctypes.c_char)),
        )
        blob_out = _DataBlob()
        if encrypt:
            ok = crypt32.CryptProtectData(
                ctypes.byref(blob_in),
                self._DESCRIPTION,
                None,
                None,
                None,
                0,
                ctypes.byref(blob_out),
            )
        else:
            ok = crypt32.CryptUnprotectData(
                ctypes.byref(blob_in),
                None,
                None,
                None,
                None,
                0,
                ctypes.byref(blob_out),
            )
        if not ok:
            error_code = ctypes.get_last_error()
            raise CryptoError(f"DPAPI 调用失败，错误码 {error_code}")
        try:
            return ctypes.string_at(blob_out.pbData, blob_out.cbData)
        finally:
            if blob_out.pbData:
                kernel32.LocalFree(blob_out.pbData)


def key_digest(api_key: str) -> str:
    """Return the lowercase SHA-256 hex digest used for duplicate detection."""
    return hashlib.sha256(api_key.encode("utf-8")).hexdigest()


def key_last4(api_key: str) -> str:
    """Return the last four characters for masked display."""
    return api_key[-4:] if len(api_key) >= 4 else api_key


def mask_api_key(api_key: str) -> str:
    """Mask an API Key according to the M2 display rules."""
    if len(api_key) < 8:
        return "****"
    return f"{api_key[:3]}****{api_key[-4:]}"
