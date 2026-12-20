"""AppConfig tests."""

from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import ValidationError

from app.core.config import AppConfig, default_data_dir


def test_paths_are_derived_from_data_dir(tmp_path: Path) -> None:
    config = AppConfig(env="test", session_token="tok", data_dir=tmp_path)
    assert config.db_path == tmp_path / "tokenquota.db"
    assert config.log_dir == tmp_path / "logs"
    assert config.backup_dir == tmp_path / "backups"


def test_from_env_reads_all_values(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("TQ_ENV", "test")
    monkeypatch.setenv("TQ_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("TQ_PORT", "9000")
    monkeypatch.setenv("TQ_SESSION_TOKEN", "secret-token")
    monkeypatch.setenv("TQ_APP_VERSION", "9.9.9")

    config = AppConfig.from_env()

    assert config.env == "test"
    assert config.data_dir == tmp_path
    assert config.port == 9000
    assert config.session_token == "secret-token"
    assert config.app_version == "9.9.9"


def test_from_env_production_uses_localappdata(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setenv("TQ_ENV", "production")
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))
    monkeypatch.delenv("TQ_DATA_DIR", raising=False)
    monkeypatch.setenv("TQ_SESSION_TOKEN", "secret-token")

    config = AppConfig.from_env()

    assert config.data_dir == tmp_path / "TokenQuota"
    assert config.app_version == "0.3.0"


def test_test_mode_requires_data_dir(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TQ_ENV", "test")
    monkeypatch.delenv("TQ_DATA_DIR", raising=False)
    monkeypatch.setenv("TQ_SESSION_TOKEN", "secret-token")

    with pytest.raises(ValueError, match="TQ_DATA_DIR"):
        AppConfig.from_env()


def test_invalid_env_port_and_blank_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TQ_ENV", "staging")
    monkeypatch.setenv("TQ_SESSION_TOKEN", "secret-token")
    monkeypatch.setenv("TQ_DATA_DIR", "C:/tmp/tokenquota")
    with pytest.raises(ValueError, match="TQ_ENV"):
        AppConfig.from_env()

    monkeypatch.setenv("TQ_ENV", "test")
    monkeypatch.setenv("TQ_PORT", "70000")
    with pytest.raises(ValidationError):
        AppConfig.from_env()

    with pytest.raises(ValidationError):
        AppConfig(env="test", session_token="   ", data_dir=Path("C:/tmp/tokenquota"))


def test_default_data_dir_without_localappdata(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("LOCALAPPDATA", raising=False)
    path = default_data_dir()
    assert path.name == "TokenQuota"
    assert path.parts[-3:] == ("AppData", "Local", "TokenQuota")
