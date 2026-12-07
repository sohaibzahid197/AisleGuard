#!/bin/bash
# Stop the host bridge started by bridge_start.sh (by its own PID file only). SPDX-License-Identifier: Apache-2.0
source "$(dirname "$0")/env.sh"
PIDF="$AG_ROOT/artifacts/bridge.pid"
[ -f "$PIDF" ] || exit 0
P=$(cat "$PIDF")
if ps -p "$P" -o command= 2>/dev/null | grep -q "node src/main.ts"; then kill "$P"; for i in 1 2 3 4 5 6 7 8; do ps -p "$P" >/dev/null || break; sleep 0.25; done; fi
rm -f "$PIDF"
