#!/usr/bin/env python3
"""Train the local KAtomation question classifier."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "agent"))

from app.ml.train import train_and_save  # noqa: E402


def main() -> None:
    metadata = train_and_save(promote=True)
    print(json.dumps({k: metadata[k] for k in metadata if k != "search"}, indent=2, default=str))


if __name__ == "__main__":
    main()
