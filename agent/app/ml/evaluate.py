"""Evaluate the trained classifier on held-out and independently authored benchmarks."""

from __future__ import annotations

import json
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
)

from app.config import REPO_ROOT, load_config
from app.ml.categories import UNKNOWN_LABEL
from app.ml.dataset import load_jsonl, texts_and_labels, validate_rows
from app.ml.inference import QuestionClassifier


def _safe_load_model(path: Path):
    resolved = path.resolve()
    models_root = (REPO_ROOT / "models").resolve()
    if models_root not in resolved.parents and resolved.parent != models_root:
        raise ValueError("Refusing to load a model outside the trusted models directory.")
    if resolved.suffix != ".joblib":
        raise ValueError("Only .joblib artifacts are supported.")
    return joblib.load(resolved)


def evaluate_split(classifier: QuestionClassifier, rows: list[dict[str, Any]]) -> dict[str, Any]:
    validate_rows(rows)
    texts, labels = texts_and_labels(rows)
    started = time.perf_counter()
    predictions = [classifier.predict_one(text) for text in texts]
    elapsed = time.perf_counter() - started
    y_pred = [item.category if not item.abstained else UNKNOWN_LABEL for item in predictions]
    y_raw = [item.raw_category for item in predictions]
    report = classification_report(labels, y_raw, output_dict=True, zero_division=0)
    labels_sorted = sorted(set(labels) | set(y_raw))
    matrix = confusion_matrix(labels, y_raw, labels=labels_sorted).tolist()
    unknown_true = [i for i, label in enumerate(labels) if label == UNKNOWN_LABEL]
    unknown_rejected = sum(1 for i in unknown_true if predictions[i].abstained or predictions[i].category == UNKNOWN_LABEL)
    in_scope = [i for i, label in enumerate(labels) if label != UNKNOWN_LABEL]
    false_abstain = sum(1 for i in in_scope if predictions[i].abstained)
    return {
        "count": len(rows),
        "accuracy_raw": float(accuracy_score(labels, y_raw)),
        "accuracy_with_abstention": float(accuracy_score(labels, y_pred)),
        "precision_macro": float(precision_score(labels, y_raw, average="macro", zero_division=0)),
        "recall_macro": float(recall_score(labels, y_raw, average="macro", zero_division=0)),
        "macro_f1": float(f1_score(labels, y_raw, average="macro", zero_division=0)),
        "per_category": {
            label: {
                "precision": float(values["precision"]),
                "recall": float(values["recall"]),
                "f1": float(values["f1-score"]),
                "support": int(values["support"]),
            }
            for label, values in report.items()
            if isinstance(values, dict) and label not in {"accuracy", "macro avg", "weighted avg"}
        },
        "confusion_labels": labels_sorted,
        "confusion_matrix": matrix,
        "unknown_rejection": {
            "unknown_examples": len(unknown_true),
            "rejected_or_unknown": unknown_rejected,
            "rejection_rate": (unknown_rejected / len(unknown_true)) if unknown_true else None,
            "in_scope_false_abstain": false_abstain,
            "in_scope_false_abstain_rate": (false_abstain / len(in_scope)) if in_scope else None,
        },
        "latency_ms_per_question": (elapsed / max(len(rows), 1)) * 1000.0,
        "total_seconds": elapsed,
    }


def evaluate_all() -> dict[str, Any]:
    config = load_config()
    classifier = QuestionClassifier.load(config)
    heldout = load_jsonl(config.datasets_dir / "training" / "heldout_test.jsonl")
    benchmark = load_jsonl(config.datasets_dir / "benchmark" / "unseen.jsonl")
    model_size = config.model_path.stat().st_size if config.model_path.exists() else 0
    # Warmup + latency sample
    sample = [row["text"] for row in heldout[:50]]
    started = time.perf_counter()
    for text in sample:
        classifier.predict_one(text)
    latency = ((time.perf_counter() - started) / max(len(sample), 1)) * 1000.0
    result = {
        "model_path": str(config.model_path),
        "model_size_bytes": model_size,
        "model_size_kb": round(model_size / 1024.0, 2),
        "sample_latency_ms": latency,
        "heldout_test": evaluate_split(classifier, heldout),
        "independent_benchmark": evaluate_split(classifier, benchmark),
    }
    out = REPO_ROOT / "models" / "evaluation_report.json"
    out.write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result
