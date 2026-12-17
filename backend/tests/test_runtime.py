"""RuntimeStatus state and access-control tests."""

from __future__ import annotations

from app.core.runtime import RuntimeState, RuntimeStatus


def test_ok_allows_every_api_path() -> None:
    status = RuntimeStatus(RuntimeState.OK)
    assert status.check_path("/api/v1/accounts") is None
    assert status.check_path("/api/health") is None


def test_repair_state_allows_only_health_repair_and_shutdown() -> None:
    status = RuntimeStatus(RuntimeState.REPAIR_REQUIRED)

    assert status.check_path("/api/health") is None
    assert status.check_path("/api/v1/system/repair") is None
    assert status.check_path("/api/v1/system/shutdown") is None
    denial = status.check_path("/api/v1/accounts")
    assert denial is not None
    assert denial[0] == 503
    assert denial[1] == 13005


def test_incompatible_state_returns_13004() -> None:
    status = RuntimeStatus(RuntimeState.INCOMPATIBLE)
    denial = status.check_path("/api/v1/summary")
    assert denial is not None
    assert denial[:2] == (503, 13004)
    assert status.check_path("/api/v1/system/repair") is None


def test_maintenance_states_block_business_paths() -> None:
    for state in (
        RuntimeState.CLEARING,
        RuntimeState.CLEAR_FAILED,
        RuntimeState.SHUTTING_DOWN,
        RuntimeState.RESTART_PENDING,
        RuntimeState.INITIALIZING,
    ):
        status = RuntimeStatus(state)
        denial = status.check_path("/api/v1/accounts")
        assert denial is not None
        if state in (RuntimeState.CLEARING, RuntimeState.CLEAR_FAILED):
            assert denial[0] == 409
            assert denial[1] == 16004
        elif state == RuntimeState.INITIALIZING:
            assert denial[0] == 503
        else:
            assert denial[0] == 409
            assert denial[1] == 16004


def test_clear_failed_can_retry_clear_and_shutdown() -> None:
    status = RuntimeStatus(RuntimeState.CLEAR_FAILED)
    assert status.check_path("/api/v1/data/clear") is None
    assert status.check_path("/api/v1/system/shutdown") is None
    assert status.check_path("/api/v1/accounts") is not None
