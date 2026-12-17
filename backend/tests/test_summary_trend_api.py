"""Summary, trend and floating view tests (P2-06 / P2-08)."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.helpers import seed_account, seed_snapshot, update_query_status


def test_summary_scope_and_decimal_rounding(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    database = app.state.container.database
    seed_account(database, "acc_s1", name="A", created_at="2026-12-10T08:00:00Z")
    seed_account(database, "acc_s2", name="B", created_at="2026-12-11T08:00:00Z")
    seed_account(database, "acc_s3", name="Disabled", enabled=0)
    seed_account(database, "acc_s4", name="NoData")
    seed_account(
        database,
        "acc_s5",
        name="CredFail",
        credential_status="decrypt_failed",
    )
    seed_snapshot(database, "acc_s1", "2026-12-15T07:00:00Z", [("CNY", "999.00", "0", "999")])
    seed_snapshot(
        database,
        "acc_s1",
        "2026-12-15T08:00:00Z",
        [("CNY", "100.000", "0", "100"), ("USD", "5.00", "0", "5")],
    )
    seed_snapshot(
        database,
        "acc_s2",
        "2026-12-15T08:05:00Z",
        [("CNY", "20.005", "0", "20.005"), ("EUR", "1.00", "0", "1")],
    )
    seed_snapshot(database, "acc_s3", "2026-12-15T08:10:00Z", [("CNY", "500.00", "0", "500")])
    seed_snapshot(database, "acc_s5", "2026-12-15T08:11:00Z", [("CNY", "700.00", "0", "700")])
    update_query_status(
        database,
        "acc_s2",
        last_query_status="FAILED",
        last_error_type="NETWORK_ERROR",
        last_error_message="网络失败",
    )

    response = client.get("/api/v1/summary", headers=auth_headers)
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["has_data"] is True
    assert data["currencies"] == [
        {"currency": "CNY", "total_balance": "120.01"},
        {"currency": "USD", "total_balance": "5.00"},
        {"currency": "EUR", "total_balance": "1.00"},
    ]
    assert data["stats"] == {
        "total_accounts": 5,
        "enabled_accounts": 4,
        "abnormal_accounts": 2,
    }
    assert data["last_updated_at"] == "2026-12-15T08:05:00Z"


def test_summary_no_data(client: TestClient, auth_headers: dict[str, str]) -> None:
    response = client.get("/api/v1/summary", headers=auth_headers)
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["has_data"] is False
    assert data["currencies"] == []
    assert data["last_updated_at"] is None
    # Repeated calls must keep working (regression: SummaryService clock attribute).
    repeated = client.get("/api/v1/summary", headers=auth_headers)
    assert repeated.status_code == 200
    assert repeated.json()["data"]["has_data"] is False


def test_trend_raw_bucket_and_empty(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    database = app.state.container.database
    seed_account(database, "acc_t1", name="Trend")
    seed_snapshot(database, "acc_t1", "2026-12-14T08:10:00Z", [("CNY", "10.00", "0", "10")])
    seed_snapshot(database, "acc_t1", "2026-12-14T08:40:00Z", [("CNY", "11.00", "0", "11")])
    seed_snapshot(database, "acc_t1", "2026-12-14T09:10:00Z", [("CNY", "12.00", "0", "12")])
    seed_snapshot(database, "acc_t1", "2026-12-13T09:00:00Z", [("CNY", "9.00", "0", "9")])

    raw = client.get(
        "/api/v1/accounts/acc_t1/trend",
        params={"currency": "CNY", "range": "7d"},
        headers=auth_headers,
    )
    assert raw.status_code == 200
    data = raw.json()["data"]
    assert data["granularity"] == "raw"
    assert data["gap_seconds"] == 3600
    assert [p["fetched_at"] for p in data["points"]] == [
        "2026-12-13T09:00:00Z",
        "2026-12-14T08:10:00Z",
        "2026-12-14T08:40:00Z",
        "2026-12-14T09:10:00Z",
    ]
    assert data["points"][0]["total_balance"] == "9.00"

    thirty = client.get(
        "/api/v1/accounts/acc_t1/trend",
        params={"currency": "CNY", "range": "30d", "tz_offset_minutes": 480},
        headers=auth_headers,
    )
    assert thirty.status_code == 200
    hourly = thirty.json()["data"]
    assert hourly["granularity"] == "hour"
    assert hourly["gap_seconds"] == 7200
    assert [p["fetched_at"] for p in hourly["points"]] == [
        "2026-12-13T09:00:00Z",
        "2026-12-14T08:40:00Z",
        "2026-12-14T09:10:00Z",
    ]
    assert hourly["points"][1]["total_balance"] == "11.00"

    ninety = client.get(
        "/api/v1/accounts/acc_t1/trend",
        params={"currency": "CNY", "range": "90d", "tz_offset_minutes": 480},
        headers=auth_headers,
    )
    daily = ninety.json()["data"]
    assert daily["granularity"] == "day"
    assert daily["gap_seconds"] == 172800
    assert [p["total_balance"] for p in daily["points"]] == ["9.00", "12.00"]

    empty = client.get(
        "/api/v1/accounts/acc_t1/trend",
        params={"currency": "USD", "range": "7d"},
        headers=auth_headers,
    )
    assert empty.json()["data"]["points"] == []

    bad_range = client.get(
        "/api/v1/accounts/acc_t1/trend",
        params={"currency": "CNY", "range": "1y"},
        headers=auth_headers,
    )
    assert bad_range.status_code == 422
    assert bad_range.json()["code"] == 10001

    missing = client.get(
        "/api/v1/accounts/acc_missing/trend",
        params={"currency": "CNY"},
        headers=auth_headers,
    )
    assert missing.status_code == 404
    assert missing.json()["code"] == 11003


def test_trend_7d_over_2000_switches_to_hourly(
    client: TestClient,
    auth_headers: dict[str, str],
    app: FastAPI,
) -> None:
    from datetime import UTC, datetime, timedelta

    from app.models.balance_detail import BalanceDetail
    from app.models.balance_snapshot import BalanceSnapshot

    database = app.state.container.database
    seed_account(database, "acc_many", name="Many")
    start = datetime(2026, 12, 8, 12, 0, 0, tzinfo=UTC)
    with database.transaction() as session:
        for index in range(2001):
            fetched = (start + timedelta(minutes=index)).strftime("%Y-%m-%dT%H:%M:%SZ")
            snapshot = BalanceSnapshot(
                account_id="acc_many",
                fetched_at=fetched,
                trigger_source="scheduled",
                is_available=1,
                created_at=fetched,
            )
            session.add(snapshot)
            session.flush()
            session.add(
                BalanceDetail(
                    snapshot_id=snapshot.id,
                    currency="CNY",
                    total_balance=f"{index}.00",
                    granted_balance="0",
                    topped_up_balance=f"{index}.00",
                    sort_order=0,
                )
            )
    response = client.get(
        "/api/v1/accounts/acc_many/trend",
        params={"currency": "CNY", "range": "7d"},
        headers=auth_headers,
    )
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["granularity"] == "hour"
    assert len(data["points"]) <= 168
    assert data["points"]
