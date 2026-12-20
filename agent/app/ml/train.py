"""Reproducible training, hyperparameter selection, and atomic model promotion."""

from __future__ import annotations

import json
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.metrics import accuracy_score, f1_score

from app.config import REPO_ROOT, load_config
from app.ml.dataset import detect_duplicates, load_jsonl, texts_and_labels, validate_rows
from app.ml.pipeline import build_pipeline

MODEL_VERSION_PREFIX = "katomation-qclf"


def _metrics(y_true: list[str], y_pred: list[str]) -> dict[str, float]:
    return {
        "accuracy": float(accuracy_score(y_true, y_pred)),
        "macro_f1": float(f1_score(y_true, y_pred, average="macro", zero_division=0)),
    }


def select_hyperparameters(
    train_texts: list[str],
    train_labels: list[str],
    val_texts: list[str],
    val_labels: list[str],
) -> dict[str, Any]:
    candidates = [
        {"c_value": 2.0, "word_ngram": (1, 2), "char_ngram": (3, 5), "calibrate": True},
        {"c_value": 4.0, "word_ngram": (1, 2), "char_ngram": (3, 5), "calibrate": True},
        {"c_value": 6.0, "word_ngram": (1, 2), "char_ngram": (3, 5), "calibrate": True},
        {"c_value": 4.0, "word_ngram": (1, 3), "char_ngram": (3, 5), "calibrate": True},
        {"c_value": 4.0, "word_ngram": (1, 2), "char_ngram": (2, 5), "calibrate": True},
        {"c_value": 4.0, "word_ngram": (1, 2), "char_ngram": (3, 5), "calibrate": False},
    ]
    scored: list[dict[str, Any]] = []
    for params in candidates:
        pipeline = build_pipeline(**params)
        pipeline.fit(train_texts, train_labels)
        pred = pipeline.predict(val_texts)
        metrics = _metrics(val_labels, list(pred))
        scored.append({**params, **metrics})
    scored.sort(key=lambda item: (item["macro_f1"], item["accuracy"]), reverse=True)
    return {"best": scored[0], "candidates": scored}


def train_and_save(
    *,
    promote: bool = True,
    regression_tolerance: float = 0.02,
) -> dict[str, Any]:
    config = load_config()
    datasets = config.datasets_dir
    train_rows = load_jsonl(datasets / "training" / "questions.jsonl")
    val_rows = load_jsonl(datasets / "validation" / "questions.jsonl")
    test_rows = load_jsonl(datasets / "training" / "heldout_test.jsonl")
    for rows in (train_rows, val_rows, test_rows):
        validate_rows(rows)
        dupes = detect_duplicates(rows)
        if dupes:
            raise ValueError(f"Duplicate normalized texts detected: {dupes[:5]}")

    train_texts, train_labels = texts_and_labels(train_rows)
    val_texts, val_labels = texts_and_labels(val_rows)
    test_texts, test_labels = texts_and_labels(test_rows)

    search = select_hyperparameters(train_texts, train_labels, val_texts, val_labels)
    best = search["best"]
    pipeline = build_pipeline(
        c_value=float(best["c_value"]),
        word_ngram=tuple(best["word_ngram"]),
        char_ngram=tuple(best["char_ngram"]),
        calibrate=bool(best["calibrate"]),
    )
    started = time.perf_counter()
    pipeline.fit(train_texts + val_texts, train_labels + val_labels)
    train_seconds = time.perf_counter() - started

    test_pred = list(pipeline.predict(test_texts))
    test_metrics = _metrics(test_labels, test_pred)

    models_dir = REPO_ROOT / "models"
    models_dir.mkdir(parents=True, exist_ok=True)
    candidate_path = models_dir / "katomation_model.candidate.joblib"
    joblib.dump(pipeline, candidate_path)

    version = f"{MODEL_VERSION_PREFIX}-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}"
    metadata = {
        "model_version": version,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "algorithm": "TF-IDF word+char + LogisticRegression",
        "calibration": bool(best["calibrate"]),
        "hyperparameters": {
            "C": best["c_value"],
            "word_ngram": list(best["word_ngram"]),
            "char_ngram": list(best["char_ngram"]),
        },
        "search": search,
        "dataset": {
            "train": len(train_rows),
            "validation": len(val_rows),
            "heldout_test": len(test_rows),
            "categories": len(set(train_labels)),
        },
        "heldout_test_metrics": test_metrics,
        "train_seconds": train_seconds,
        "confidence_threshold": config.confidence_threshold,
        "margin_threshold": config.margin_threshold,
        "artifact": str(config.model_path.name),
    }

    active_metrics = None
    if config.metadata_path.exists() and config.model_path.exists():
        try:
            active_meta = json.loads(config.metadata_path.read_text(encoding="utf-8"))
            active_metrics = active_meta.get("heldout_test_metrics")
        except json.JSONDecodeError:
            active_metrics = None

    promoted = False
    rejected_reason = None
    if promote:
        if active_metrics:
            drop = float(active_metrics.get("macro_f1", 0)) - test_metrics["macro_f1"]
            if drop > regression_tolerance:
                rejected_reason = (
                    f"Candidate macro F1 {test_metrics['macro_f1']:.4f} regressed "
                    f"from {active_metrics.get('macro_f1'):.4f} beyond {regression_tolerance}."
                )
        if rejected_reason is None:
            previous = models_dir / "katomation_model.previous.joblib"
            previous_meta = models_dir / "model_metadata.previous.json"
            if config.model_path.exists():
                shutil.copy2(config.model_path, previous)
            if config.metadata_path.exists():
                shutil.copy2(config.metadata_path, previous_meta)
            shutil.move(str(candidate_path), str(config.model_path))
            config.metadata_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
            promoted = True
        else:
            candidate_path.unlink(missing_ok=True)
    else:
        config.metadata_path.with_name("model_metadata.candidate.json").write_text(
            json.dumps(metadata, indent=2), encoding="utf-8"
        )

    metadata["promoted"] = promoted
    metadata["rejected_reason"] = rejected_reason
    metadata["active_metrics_before"] = active_metrics
    return metadata


def rollback_model() -> bool:
    config = load_config()
    previous = config.model_path.with_name("katomation_model.previous.joblib")
    previous_meta = config.metadata_path.with_name("model_metadata.previous.json")
    if not previous.exists():
        return False
    shutil.copy2(previous, config.model_path)
    if previous_meta.exists():
        shutil.copy2(previous_meta, config.metadata_path)
    return True
