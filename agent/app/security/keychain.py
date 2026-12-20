"""macOS Keychain access via keyring, with a locked-down local fallback for tests."""

from __future__ import annotations

import os
import secrets
from pathlib import Path

SERVICE_NAME = "KAtomation"
TOKEN_ACCOUNT = "api-token"
FERNET_ACCOUNT = "fernet-key"


def _fallback_dir() -> Path:
    override = os.getenv("KATOMATION_DATA_DIR", "").strip()
    base = Path(override).expanduser() if override else Path.home() / ".katomation"
    path = base / "secrets"
    path.mkdir(parents=True, exist_ok=True)
    os.chmod(path, 0o700)
    return path


def _fallback_get(account: str) -> str | None:
    path = _fallback_dir() / account
    if not path.exists():
        return None
    return path.read_text(encoding="utf-8").strip() or None


def _fallback_set(account: str, value: str) -> None:
    path = _fallback_dir() / account
    path.write_text(value, encoding="utf-8")
    os.chmod(path, 0o600)


def get_secret(account: str) -> str | None:
    if os.getenv("KATOMATION_DISABLE_KEYRING", "").strip() == "1":
        return _fallback_get(account)
    try:
        import keyring

        value = keyring.get_password(SERVICE_NAME, account)
        if value:
            return value
    except Exception:
        pass
    return _fallback_get(account)


def set_secret(account: str, value: str) -> None:
    if os.getenv("KATOMATION_DISABLE_KEYRING", "").strip() == "1":
        _fallback_set(account, value)
        return
    try:
        import keyring

        keyring.set_password(SERVICE_NAME, account, value)
        return
    except Exception:
        _fallback_set(account, value)


def get_or_create_api_token() -> str:
    existing = get_secret(TOKEN_ACCOUNT)
    if existing:
        return existing
    token = secrets.token_urlsafe(32)
    set_secret(TOKEN_ACCOUNT, token)
    return token


def get_or_create_fernet_key() -> bytes:
    existing = get_secret(FERNET_ACCOUNT)
    if existing:
        return existing.encode("utf-8")
    from cryptography.fernet import Fernet

    key = Fernet.generate_key()
    set_secret(FERNET_ACCOUNT, key.decode("utf-8"))
    return key
