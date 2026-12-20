#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PYTHON_BIN="${PYTHON_BIN:-}"
if [[ -z "$PYTHON_BIN" ]]; then
  if command -v python3.13 >/dev/null 2>&1; then
    PYTHON_BIN="$(command -v python3.13)"
  else
    PYTHON_BIN="$(command -v python3)"
  fi
fi

echo "Using $PYTHON_BIN"
"$PYTHON_BIN" -m venv agent/.venv
agent/.venv/bin/pip install -U pip setuptools wheel
agent/.venv/bin/pip install -e "./agent/[dev]"
agent/.venv/bin/python -m playwright install chromium

npm install

agent/.venv/bin/python scripts/generate_dataset.py
agent/.venv/bin/python scripts/train_model.py
agent/.venv/bin/python scripts/evaluate_model.py

npm run build
echo "Setup complete. Start with ./scripts/start.sh then load dist/ as an unpacked Chrome extension."
