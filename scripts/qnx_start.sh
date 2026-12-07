#!/bin/bash
# Start AisleGuard on QNX: ag_supervisor starts ag_sensor, ag_safety and ag_gateway.
# Usage: qnx_start.sh [--no-test-hooks]
set -euo pipefail
source "$(dirname "$0")/env.sh"
HOOKS="-T"; [ "${1:-}" = "--no-test-hooks" ] && HOOKS=""
"$(dirname "$0")/qnx_stop.sh" >/dev/null 2>&1 || true
qnx_ssh "rm -f $QNX_DIR/events.log; $QNX_DIR/bin/ag_supervisor -D $HOOKS -b $QNX_DIR/bin -H 10.0.2.2 -p $AG_LINK_PORT"
sleep 2
qnx_ssh "pidin -f an | grep -E 'ag_(supervisor|sensor|safety|gateway)' ; ls -l /dev/robot_sensors"
