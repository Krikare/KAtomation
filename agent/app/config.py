"""Typed configuration for the KAtomation local agent."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import os

DEFAULT_APP_NAME = "KAtomation Local Agent"
DEFAULT_APP_VERSION = "1.0.0"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765

REPO_ROOT = Path(__file__).resolve().parents[2]
AGENT_ROOT = Path(__file__).resolve().parents[1]


def _parse_port(raw_port: str | None) -> int:
    if raw_port is None or not raw_port.strip():
        return DEFAULT_PORT
    try:
        port = int(raw_port.strip())
    except ValueError as exc:
        raise ValueError(f"Invalid KATOMATION_AGENT_PORT value: {raw_port!r}") from exc
    if not 1 <= port <= 65535:
        raise ValueError(f"Port out of valid range (1-65535): {port}")
    return port


PRODUCTION_DATA_DIR = (Path.home() / ".katomation").resolve()
FIXTURE_IDENTITY_MARKERS = (
    "ada lovelace",
    "ada.lovelace@example.com",
    "4155550199",
    "northwind labs",
)


def _data_dir() -> Path:
    override = os.getenv("KATOMATION_DATA_DIR", "").strip()
    if override:
        return Path(override).expanduser().resolve()
    return PRODUCTION_DATA_DIR


def is_production_data_dir(path: Path | None = None) -> bool:
    resolved = (path or _data_dir()).expanduser().resolve()
    return resolved == PRODUCTION_DATA_DIR


def assert_test_data_dir(path: Path) -> None:
    resolved = path.expanduser().resolve()
    if resolved == PRODUCTION_DATA_DIR:
        raise RuntimeError("Refusing to use the production KAtomation data directory for tests.")
    home = Path.home().resolve()
    if resolved == home:
        raise RuntimeError("Refusing to use the home directory as a test data directory.")


@dataclass(frozen=True, slots=True)
class AgentConfig:
    """Runtime configuration for the local FastAPI service."""

    app_name: str = DEFAULT_APP_NAME
    app_version: str = DEFAULT_APP_VERSION
    host: str = DEFAULT_HOST
    port: int = DEFAULT_PORT
    data_dir: Path = Path.home() / ".katomation"
    db_path: Path = Path.home() / ".katomation" / "katomation.db"
    model_path: Path = REPO_ROOT / "models" / "katomation_model.joblib"
    metadata_path: Path = REPO_ROOT / "models" / "model_metadata.json"
    datasets_dir: Path = REPO_ROOT / "datasets"
    log_dir: Path = Path.home() / ".katomation" / "logs"
    confidence_threshold: float = 0.42
    margin_threshold: float = 0.08
    bind_loopback_only: bool = True
    storage_kind: str = "production"


def load_config() -> AgentConfig:
    """Load local agent configuration from environment variables with safe defaults."""
    app_name = os.getenv("KATOMATION_AGENT_NAME", "").strip() or DEFAULT_APP_NAME
    app_version = os.getenv("KATOMATION_AGENT_VERSION", "").strip() or DEFAULT_APP_VERSION
    host = os.getenv("KATOMATION_AGENT_HOST", "").strip() or DEFAULT_HOST
    if host not in {"127.0.0.1", "localhost", "::1"}:
        raise ValueError("KAtomation backend must bind to a loopback address only.")
    port = _parse_port(os.getenv("KATOMATION_AGENT_PORT"))
    data_dir = _data_dir()
    model_override = os.getenv("KATOMATION_MODEL_PATH", "").strip()
    model_path = Path(model_override).expanduser().resolve() if model_override else REPO_ROOT / "models" / "katomation_model.joblib"
    metadata_path = model_path.with_name("model_metadata.json")
    threshold = float(os.getenv("KATOMATION_CONFIDENCE_THRESHOLD", "0.42"))
    margin = float(os.getenv("KATOMATION_MARGIN_THRESHOLD", "0.08"))
    return AgentConfig(
        app_name=app_name,
        app_version=app_version,
        host=host,
        port=port,
        data_dir=data_dir,
        db_path=data_dir / "katomation.db",
        model_path=model_path,
        metadata_path=metadata_path,
        datasets_dir=REPO_ROOT / "datasets",
        log_dir=data_dir / "logs",
        confidence_threshold=threshold,
        margin_threshold=margin,
        bind_loopback_only=True,
        storage_kind="production" if is_production_data_dir(data_dir) else "isolated",
    )
