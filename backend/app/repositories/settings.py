"""App settings repository."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.app_setting import AppSetting


class SettingsRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get(self, key: str) -> str | None:
        row = self._session.get(AppSetting, key)
        return row.value if row is not None else None

    def get_all(self) -> dict[str, str]:
        rows = self._session.scalars(select(AppSetting).order_by(AppSetting.key)).all()
        return {row.key: row.value for row in rows}

    def upsert(self, key: str, value: str, updated_at: str) -> None:
        row = self._session.get(AppSetting, key)
        if row is None:
            self._session.add(AppSetting(key=key, value=value, updated_at=updated_at))
        else:
            row.value = value
            row.updated_at = updated_at

    def delete(self, key: str) -> None:
        row = self._session.get(AppSetting, key)
        if row is not None:
            self._session.delete(row)
