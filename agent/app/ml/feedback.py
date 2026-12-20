"""Verified feedback storage. Predictions are never treated as labels."""

from __future__ import annotations

from app.ml.categories import CATEGORY_SET
from app.storage.db import Database, utc_now


class FeedbackService:
    def __init__(self, db: Database) -> None:
        self.db = db

    def already_recorded(self, question: str, category: str) -> bool:
        with self.db.connection() as conn:
            row = conn.execute(
                "SELECT 1 FROM feedback WHERE question = ? AND category = ? AND verified = 1 LIMIT 1",
                (question, category),
            ).fetchone()
        return row is not None

    def record(self, question: str, category: str, previous_category: str = "", verified: bool = True, answer: str = "") -> None:
        if not verified:
            raise ValueError("Unverified predictions cannot be stored as training labels.")
        if category not in CATEGORY_SET:
            raise ValueError(f"Unknown category: {category}")
        if self.already_recorded(question, category):
            return
        with self.db.connection() as conn:
            conn.execute(
                """
                INSERT INTO feedback(question, category, previous_category, verified, created_at)
                VALUES (?, ?, ?, 1, ?)
                """,
                (question, category, previous_category, utc_now()),
            )
            conn.execute(
                """
                INSERT INTO approved_mappings(question, category, answer, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (question, category, answer, utc_now()),
            )

    def verified_examples(self) -> list[dict[str, str]]:
        with self.db.connection() as conn:
            rows = conn.execute(
                "SELECT question, category FROM feedback WHERE verified = 1"
            ).fetchall()
        return [{"text": row["question"], "label": row["category"], "group_id": f"feedback:{row['question']}", "source": "feedback"} for row in rows]
