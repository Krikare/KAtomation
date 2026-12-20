"""Shared pytest fixtures."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

os.environ["KATOMATION_DISABLE_KEYRING"] = "1"


@pytest.fixture(autouse=True)
def isolate_from_production(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    data_dir = tmp_path / "data"
    monkeypatch.setenv("KATOMATION_DATA_DIR", str(data_dir))
    monkeypatch.setenv("KATOMATION_DISABLE_KEYRING", "1")
    from app.config import assert_test_data_dir

    assert_test_data_dir(data_dir)
    return data_dir


@pytest.fixture()
def data_dir(isolate_from_production: Path) -> Path:
    return isolate_from_production


@pytest.fixture()
def client(data_dir: Path) -> TestClient:
    from app.config import load_config
    from app.main import create_app
    from app.security.keychain import get_or_create_api_token

    app = create_app(load_config())
    test_client = TestClient(app)
    test_client.headers.update({"Authorization": f"Bearer {get_or_create_api_token()}"})
    return test_client
