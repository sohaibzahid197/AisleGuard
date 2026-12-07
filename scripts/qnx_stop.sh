#!/bin/bash
# Stop AisleGuard on QNX (SIGTERM to the supervisor, which stops its children in order).
source "$(dirname "$0")/env.sh"
qnx_ssh "slay -f ag_supervisor 2>/dev/null; sleep 1; slay -f -s KILL ag_supervisor ag_gateway ag_sensor ag_safety 2>/dev/null; pidin -f an | grep -c 'ag_' || true"
