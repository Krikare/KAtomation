#!/usr/bin/env python3
"""Evaluate the local KAtomation question classifier."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "agent"))

from app.ml.evaluate import evaluate_all  # noqa: E402


def main() -> None:
    result = evaluate_all()
    summary = {
        "model_size_kb": result["model_size_kb"],
        "sample_latency_ms": result["sample_latency_ms"],
        "heldout_accuracy": result["heldout_test"]["accuracy_raw"],
        "heldout_macro_f1": result["heldout_test"]["macro_f1"],
        "benchmark_accuracy": result["independent_benchmark"]["accuracy_raw"],
        "benchmark_macro_f1": result["independent_benchmark"]["macro_f1"],
        "heldout_unknown_rejection": result["heldout_test"]["unknown_rejection"],
        "benchmark_unknown_rejection": result["independent_benchmark"]["unknown_rejection"],
    }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
