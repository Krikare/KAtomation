"""Persisted automation session state."""

from __future__ import annotations

import json
from typing import Any
from uuid import uuid4

from app.automation.states import STATES
from app.storage.db import Database, utc_now


class SessionService:
    def __init__(self, db: Database) -> None:
        self.db = db

    def create(self, payload: dict[str, Any]) -> dict[str, Any]:
        session_id = payload.get("id") or f"sess_{uuid4()}"
        state = payload.get("state") or "IDLE"
        if state not in STATES:
            raise ValueError(f"Invalid state: {state}")
        record = {
            "id": session_id,
            "tab_id": payload.get("tab_id"),
            "origin": payload.get("origin") or "",
            "state": state,
            "payload": json.dumps(payload.get("payload") or {}),
            "updated_at": utc_now(),
        }
        with self.db.connection() as conn:
            conn.execute(
                """
                INSERT INTO sessions(id, tab_id, origin, state, payload, updated_at)
                VALUES (:id, :tab_id, :origin, :state, :payload, :updated_at)
                ON CONFLICT(id) DO UPDATE SET
                    tab_id=excluded.tab_id,
                    origin=excluded.origin,
                    state=excluded.state,
                    payload=excluded.payload,
                    updated_at=excluded.updated_at
                """,
                record,
            )
        record["payload"] = json.loads(record["payload"])
        return record

    def get(self, session_id: str) -> dict[str, Any] | None:
        with self.db.connection() as conn:
            row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
        if not row:
            return None
        data = dict(row)
        data["payload"] = json.loads(data["payload"])
        return data

    def update_state(self, session_id: str, state: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        current = self.get(session_id) or {"id": session_id, "payload": {}}
        merged = dict(current.get("payload") or {})
        if payload:
            merged.update(payload)
        return self.create(
            {
                "id": session_id,
                "tab_id": current.get("tab_id"),
                "origin": current.get("origin"),
                "state": state,
                "payload": merged,
            }
        )
