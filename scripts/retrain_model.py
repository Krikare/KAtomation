#!/usr/bin/env python3
"""Retrain using verified feedback only, then promote if regression checks pass."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "agent"))

from app.config import load_config  # noqa: E402
from app.ml.feedback import FeedbackService  # noqa: E402
from app.ml.train import train_and_save  # noqa: E402
from app.security.crypto import Encryptor  # noqa: E402
from app.storage.db import Database  # noqa: E402


def main() -> None:
    config = load_config()
    db = Database(config.db_path, Encryptor())
    extras = FeedbackService(db).verified_examples()
    train_path = config.datasets_dir / "training" / "questions.jsonl"
    if extras:
        with train_path.open("a", encoding="utf-8") as handle:
            for row in extras:
                handle.write(json.dumps(row) + "\n")
    metadata = train_and_save(promote=True)
    print(json.dumps({"feedback_examples": len(extras), "promoted": metadata.get("promoted"), "metrics": metadata.get("heldout_test_metrics")}, indent=2))


if __name__ == "__main__":
    main()
