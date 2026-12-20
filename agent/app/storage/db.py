"""SQLite database access with encrypted sensitive columns."""

from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from app.security.crypto import Encryptor

SCHEMA = """
CREATE TABLE IF NOT EXISTS kv_store (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    encrypted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
    id TEXT PRIMARY KEY,
    company_name TEXT,
    job_title TEXT,
    job_reference_id TEXT,
    job_url TEXT,
    platform TEXT,
    application_identifier TEXT,
    cv_identifier TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    status TEXT NOT NULL,
    confirmation TEXT,
    errors TEXT,
    model_version TEXT,
    payload TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    tab_id INTEGER,
    origin TEXT,
    state TEXT NOT NULL,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question TEXT NOT NULL,
    category TEXT,
    previous_category TEXT,
    verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS approved_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question TEXT NOT NULL,
    category TEXT NOT NULL,
    answer TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_applications_url ON applications(job_url);
CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);
"""


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Database:
    def __init__(self, path: Path, encryptor: Encryptor | None = None) -> None:
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._encryptor = encryptor or Encryptor()
        self._lock = threading.RLock()
        self._init()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        return conn

    def _init(self) -> None:
        with self._lock:
            conn = self._connect()
            try:
                conn.executescript(SCHEMA)
                conn.commit()
            finally:
                conn.close()

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            conn = self._connect()
            try:
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def set_json(self, key: str, value: Any, encrypted: bool = True) -> None:
        payload = json.dumps(value, ensure_ascii=False)
        stored = self._encryptor.encrypt_text(payload) if encrypted else payload
        with self.connection() as conn:
            conn.execute(
                """
                INSERT INTO kv_store(key, value, encrypted, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                    value=excluded.value,
                    encrypted=excluded.encrypted,
                    updated_at=excluded.updated_at
                """,
                (key, stored, 1 if encrypted else 0, utc_now()),
            )

    def get_json(self, key: str, default: Any = None) -> Any:
        with self.connection() as conn:
            row = conn.execute("SELECT value, encrypted FROM kv_store WHERE key = ?", (key,)).fetchone()
        if row is None:
            return default
        raw = row["value"]
        if row["encrypted"]:
            raw = self._encryptor.decrypt_text(raw)
        return json.loads(raw)

    def delete_key(self, key: str) -> None:
        with self.connection() as conn:
            conn.execute("DELETE FROM kv_store WHERE key = ?", (key,))
