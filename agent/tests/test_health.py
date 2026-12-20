"""Tests for the FastAPI health-check endpoint and default agent configuration."""

import os

from fastapi.testclient import TestClient

from app.config import DEFAULT_APP_NAME, DEFAULT_APP_VERSION, DEFAULT_HOST, DEFAULT_PORT, load_config
from app.main import create_app

os.environ.setdefault("KATOMATION_DISABLE_KEYRING", "1")


def test_health_endpoint_returns_ok_json() -> None:
    """GET /health returns HTTP 200 with valid JSON indicating the agent is running."""
    client = TestClient(create_app())

    response = client.get("/health")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/json")

    payload = response.json()
    assert payload == {
        "status": "ok",
        "service": DEFAULT_APP_NAME,
        "version": DEFAULT_APP_VERSION,
    }


def test_default_config_binds_loopback_only() -> None:
    """Default host binds strictly to 127.0.0.1 and configured port 8765."""
    cfg = load_config()

    assert cfg.host == DEFAULT_HOST
    assert cfg.host == "127.0.0.1"
    assert cfg.port == DEFAULT_PORT
    assert cfg.port == 8765
