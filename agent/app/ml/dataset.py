"""Dataset loading, schema validation, and duplicate detection."""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path
from typing import Any

from app.ml.categories import CATEGORY_SET
from app.ml.normalize import normalize_text

REQUIRED_FIELDS = ("text", "label")


class DatasetError(ValueError):
    pass


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        raise DatasetError(f"Dataset not found: {path}")
    rows: list[dict[str, Any]] = []
    with path.open(encoding="utf-8") as handle:
        for line_no, line in enumerate(handle, start=1):
            line = line.strip()
            if not line:
                continue
            try:
                item = json.loads(line)
            except json.JSONDecodeError as exc:
                raise DatasetError(f"Invalid JSON on line {line_no} of {path}") from exc
            rows.append(item)
    return rows


def validate_rows(rows: list[dict[str, Any]]) -> None:
    if not rows:
        raise DatasetError("Dataset is empty.")
    for index, row in enumerate(rows):
        for field in REQUIRED_FIELDS:
            if field not in row or not str(row[field]).strip():
                raise DatasetError(f"Row {index} missing {field}.")
        if row["label"] not in CATEGORY_SET:
            raise DatasetError(f"Row {index} has unknown label {row['label']!r}.")


def detect_duplicates(rows: list[dict[str, Any]]) -> list[str]:
    counts = Counter(normalize_text(str(row["text"])) for row in rows)
    return [text for text, count in counts.items() if count > 1]


def texts_and_labels(rows: list[dict[str, Any]]) -> tuple[list[str], list[str]]:
    return [str(row["text"]) for row in rows], [str(row["label"]) for row in rows]
