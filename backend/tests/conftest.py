"""Shared pytest fixtures for backend tests."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.config import AppConfig
from app.main import create_app
from tests.fakes import FakeAdapter, FakeClock, FakeCryptoProvider, make_registry

TEST_TOKEN = "test-session-token"


@pytest.fixture
def fake_clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def test_config(tmp_path: Path) -> AppConfig:
    return AppConfig(
        env="test",
        port=8765,
        session_token=TEST_TOKEN,
        data_dir=tmp_path / "data",
        app_version="0.1.0-test",
    )


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {TEST_TOKEN}"}


@pytest.fixture
def fake_adapter(fake_clock: FakeClock) -> FakeAdapter:
    return FakeAdapter(clock=fake_clock)


@pytest.fixture
def app(
    test_config: AppConfig,
    fake_clock: FakeClock,
    fake_adapter: FakeAdapter,
) -> FastAPI:
    return create_app(
        config=test_config,
        clock=fake_clock,
        crypto=FakeCryptoProvider(),
        platform_registry=make_registry(fake_adapter),
    )


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client
