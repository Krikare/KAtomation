"""Application history and duplicate detection."""

from __future__ import annotations

import json
from typing import Any
from uuid import uuid4

from app.automation.states import APPLICATION_STATUSES
from app.storage.db import Database, utc_now


class HistoryService:
    def __init__(self, db: Database) -> None:
        self.db = db

    def list(self) -> list[dict[str, Any]]:
        with self.db.connection() as conn:
            rows = conn.execute(
                "SELECT * FROM applications ORDER BY created_at DESC"
            ).fetchall()
        return [dict(row) for row in rows]

    def find_duplicate(self, job_url: str, company: str, job_title: str) -> dict[str, Any] | None:
        with self.db.connection() as conn:
            row = conn.execute(
                """
                SELECT * FROM applications
                WHERE status IN ('SUBMITTED', 'UNCONFIRMED')
                  AND (
                    (job_url != '' AND job_url = ?)
                    OR (company_name = ? AND job_title = ? AND company_name != '' AND job_title != '')
                  )
                ORDER BY created_at DESC LIMIT 1
                """,
                (job_url, company, job_title),
            ).fetchone()
        return dict(row) if row else None

    def upsert(self, payload: dict[str, Any]) -> dict[str, Any]:
        status = payload.get("status") or "IN_PROGRESS"
        if status not in APPLICATION_STATUSES:
            raise ValueError(f"Invalid application status: {status}")
        if status == "SUBMITTED" and not payload.get("confirmation"):
            status = "UNCONFIRMED"
        app_id = payload.get("id") or f"app_{uuid4()}"
        now = utc_now()
        record = {
            "id": app_id,
            "company_name": payload.get("company_name") or "",
            "job_title": payload.get("job_title") or "",
            "job_reference_id": payload.get("job_reference_id") or "",
            "job_url": payload.get("job_url") or "",
            "platform": payload.get("platform") or "",
            "application_identifier": payload.get("application_identifier") or "",
            "cv_identifier": payload.get("cv_identifier") or "",
            "created_at": payload.get("created_at") or now,
            "updated_at": now,
            "status": status,
            "confirmation": payload.get("confirmation") or "",
            "errors": payload.get("errors") or "",
            "model_version": payload.get("model_version") or "",
            "payload": json.dumps(payload.get("payload") or {}),
        }
        with self.db.connection() as conn:
            conn.execute(
                """
                INSERT INTO applications(
                    id, company_name, job_title, job_reference_id, job_url, platform,
                    application_identifier, cv_identifier, created_at, updated_at, status,
                    confirmation, errors, model_version, payload
                ) VALUES (
                    :id, :company_name, :job_title, :job_reference_id, :job_url, :platform,
                    :application_identifier, :cv_identifier, :created_at, :updated_at, :status,
                    :confirmation, :errors, :model_version, :payload
                )
                ON CONFLICT(id) DO UPDATE SET
                    company_name=excluded.company_name,
                    job_title=excluded.job_title,
                    job_reference_id=excluded.job_reference_id,
                    job_url=excluded.job_url,
                    platform=excluded.platform,
                    application_identifier=excluded.application_identifier,
                    cv_identifier=excluded.cv_identifier,
                    updated_at=excluded.updated_at,
                    status=excluded.status,
                    confirmation=excluded.confirmation,
                    errors=excluded.errors,
                    model_version=excluded.model_version,
                    payload=excluded.payload
                """,
                record,
            )
        return record
