#!/usr/bin/env bash
set -euo pipefail
PID_FILE="$HOME/.katomation/agent.pid"
if [[ -f "$PID_FILE" ]]; then
  PID="$(cat "$PID_FILE")"
  if kill -0 "$PID" 2>/dev/null; then
    kill "$PID"
    echo "Stopped backend PID $PID"
  fi
  rm -f "$PID_FILE"
else
  echo "No PID file found."
fi
