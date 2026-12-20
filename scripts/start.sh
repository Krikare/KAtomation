#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# Production launcher must never inherit test isolation variables.
unset KATOMATION_DATA_DIR
unset KATOMATION_DISABLE_KEYRING
unset KATOMATION_AGENT_PORT
unset KATOMATION_ENV

mkdir -p "$HOME/.katomation/logs"
if [[ -f "$HOME/.katomation/agent.pid" ]] && kill -0 "$(cat "$HOME/.katomation/agent.pid")" 2>/dev/null; then
  echo "Backend already running with PID $(cat "$HOME/.katomation/agent.pid")"
  exit 0
fi
(
  cd "$ROOT/agent"
  nohup .venv/bin/python -m app.main > "$HOME/.katomation/logs/uvicorn.out" 2>&1 &
  echo $! > "$HOME/.katomation/agent.pid"
)
sleep 1
echo "KAtomation backend started on http://127.0.0.1:8765"
echo "Pairing page: http://127.0.0.1:8765/pair"
