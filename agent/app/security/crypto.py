"""Fernet encryption for sensitive SQLite payloads."""

from __future__ import annotations

from cryptography.fernet import Fernet, InvalidToken

from app.security.keychain import get_or_create_fernet_key


class Encryptor:
    def __init__(self, key: bytes | None = None) -> None:
        self._fernet = Fernet(key or get_or_create_fernet_key())

    def encrypt_text(self, plaintext: str) -> str:
        return self._fernet.encrypt(plaintext.encode("utf-8")).decode("utf-8")

    def decrypt_text(self, token: str) -> str:
        try:
            return self._fernet.decrypt(token.encode("utf-8")).decode("utf-8")
        except InvalidToken as exc:
            raise ValueError("Unable to decrypt stored payload.") from exc
