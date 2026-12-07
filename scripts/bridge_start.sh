#!/bin/bash
# Start the Mac host bridge (QNX link 127.0.0.1:7600, dashboard/API http://127.0.0.1:7601) in the background.
# Tracks its own PID in artifacts/bridge.pid; never touches other node processes. SPDX-License-Identifier: Apache-2.0
set -euo pipefail
source "$(dirname "$0")/env.sh"
PIDF="$AG_ROOT/artifacts/bridge.pid"; LOG="$AG_ROOT/artifacts/bridge.log"
mkdir -p "$AG_ROOT/artifacts"
"$(dirname "$0")/bridge_stop.sh" >/dev/null 2>&1 || true
if lsof -nP -iTCP:"$AG_LINK_PORT" -sTCP:LISTEN >/dev/null 2>&1 || lsof -nP -iTCP:"$AG_HTTP_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $AG_LINK_PORT or $AG_HTTP_PORT is in use by another process; not starting (will not kill it)"; exit 1
fi
cd "$AG_ROOT/host/backend"
nohup node src/main.ts > "$LOG" 2>&1 &
echo $! > "$PIDF"
for i in $(seq 1 40); do curl -sf "http://127.0.0.1:$AG_HTTP_PORT/api/state" >/dev/null && break; sleep 0.25; done
echo "bridge pid $(cat "$PIDF"), log $LOG, dashboard http://127.0.0.1:$AG_HTTP_PORT"
