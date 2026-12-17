"""Application configuration loaded from TQ_* environment variables."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app import __version__

DEFAULT_PORT = 8765
EnvMode = Literal["production", "development", "test"]


def default_data_dir() -> Path:
    """Resolve %LOCALAPPDATA%\\TokenQuota without hardcoding a user name."""
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        return Path(local_app_data) / "TokenQuota"
    return Path.home() / "AppData" / "Local" / "TokenQuota"


class AppConfig(BaseModel):
    """Validated runtime configuration for one backend process."""

    model_config = ConfigDict(frozen=True)

    env: EnvMode = "development"
    port: int = Field(default=DEFAULT_PORT, ge=1, le=65535)
    session_token: str = Field(min_length=1)
    data_dir: Path
    app_version: str = __version__

    @field_validator("session_token")
    @classmethod
    def _token_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("TQ_SESSION_TOKEN 不能为空")
        return value

    @field_validator("data_dir")
    @classmethod
    def _data_dir_not_blank(cls, value: Path) -> Path:
        if str(value).strip() == "":
            raise ValueError("TQ_DATA_DIR 不能为空")
        return value

    @property
    def db_path(self) -> Path:
        return self.data_dir / "tokenquota.db"

    @property
    def log_dir(self) -> Path:
        return self.data_dir / "logs"

    @property
    def backup_dir(self) -> Path:
        return self.data_dir / "backups"

    @classmethod
    def from_env(cls) -> AppConfig:
        """Build configuration from process environment variables."""
        env_raw = os.environ.get("TQ_ENV", "development")
        if env_raw not in ("production", "development", "test"):
            raise ValueError(f"不支持的 TQ_ENV: {env_raw}")
        env: EnvMode = env_raw  # type: ignore[assignment]

        data_dir_raw = os.environ.get("TQ_DATA_DIR")
        if not data_dir_raw:
            if env == "test":
                raise ValueError("test 模式必须设置 TQ_DATA_DIR")
            data_dir = default_data_dir()
        else:
            data_dir = Path(data_dir_raw)

        port_raw = os.environ.get("TQ_PORT", str(DEFAULT_PORT))
        try:
            port = int(port_raw)
        except ValueError as exc:
            raise ValueError(f"TQ_PORT 不是有效端口: {port_raw}") from exc

        return cls(
            env=env,
            port=port,
            session_token=os.environ.get("TQ_SESSION_TOKEN", ""),
            data_dir=data_dir,
            app_version=os.environ.get("TQ_APP_VERSION", __version__),
        )
