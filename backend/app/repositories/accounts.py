"""Account and query-status repositories."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.account import Account
from app.models.query_status import QueryStatus


class AccountRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get_by_id(self, account_id: str) -> Account | None:
        return self._session.get(Account, account_id)

    def get_by_platform_and_hash(
        self,
        platform: str,
        api_key_hash: str,
        data_mode: str = "balance",
    ) -> Account | None:
        statement = select(Account).where(
            Account.platform == platform,
            Account.data_mode == data_mode,
            Account.api_key_hash == api_key_hash,
        )
        return self._session.scalars(statement).first()

    def count(self) -> int:
        statement = select(func.count()).select_from(Account)
        return int(self._session.scalar(statement) or 0)

    def list_all(self) -> list[Account]:
        statement = select(Account).order_by(Account.created_at.desc(), Account.id.desc())
        return list(self._session.scalars(statement).all())

    def add(self, account: Account) -> None:
        self._session.add(account)


class QueryStatusRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get(self, account_id: str) -> QueryStatus | None:
        return self._session.get(QueryStatus, account_id)

    def add(self, status: QueryStatus) -> None:
        self._session.add(status)
