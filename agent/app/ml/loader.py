"""Trusted local model loader. The pipeline is loaded once per process."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import joblib

from app.config import REPO_ROOT, AgentConfig, load_config

_PIPELINE = None
_METADATA: dict[str, Any] | None = None
_LOADED_PATH: Path | None = None


def _assert_trusted(path: Path) -> Path:
    resolved = path.resolve()
    models_root = (REPO_ROOT / "models").resolve()
    if resolved.parent != models_root:
        raise ValueError(f"Untrusted model path: {resolved}")
    if resolved.name not in {"katomation_model.joblib", "katomation_model.previous.joblib"}:
        raise ValueError(f"Untrusted model artifact name: {resolved.name}")
    if not resolved.exists():
        raise FileNotFoundError(f"Model artifact not found: {resolved}")
    return resolved


def load_metadata(config: AgentConfig | None = None) -> dict[str, Any]:
    cfg = config or load_config()
    if not cfg.metadata_path.exists():
        return {}
    return json.loads(cfg.metadata_path.read_text(encoding="utf-8"))


def load_pipeline(config: AgentConfig | None = None, *, force: bool = False):
    global _PIPELINE, _METADATA, _LOADED_PATH
    cfg = config or load_config()
    path = _assert_trusted(cfg.model_path)
    if _PIPELINE is not None and _LOADED_PATH == path and not force:
        return _PIPELINE
    _PIPELINE = joblib.load(path)
    _METADATA = load_metadata(cfg)
    _LOADED_PATH = path
    return _PIPELINE


def model_available(config: AgentConfig | None = None) -> bool:
    cfg = config or load_config()
    try:
        _assert_trusted(cfg.model_path)
        return True
    except (ValueError, FileNotFoundError):
        return False


def reset_loader() -> None:
    global _PIPELINE, _METADATA, _LOADED_PATH
    _PIPELINE = None
    _METADATA = None
    _LOADED_PATH = None
