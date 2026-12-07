#!/bin/bash
# Copy the built binaries and the demo configuration to the QNX VM (/data/aisleguard).
set -euo pipefail
source "$(dirname "$0")/env.sh"
OUT="$AG_ROOT/qnx/build/$AG_ARCH"
"$(dirname "$0")/qnx_stop.sh" >/dev/null 2>&1 || true   # running binaries cannot be overwritten
qnx_ssh "mkdir -p $QNX_DIR/bin $QNX_DIR/logs"
qnx_scp "$OUT"/ag_sensor "$OUT"/ag_safety "$OUT"/ag_supervisor "$OUT"/ag_gateway "$OUT"/ag_ctl "$OUT"/ag_unit "$OUT"/ag_rmtest "$OUT"/ag_spoof \
  "$QNX_SSH_HOST:$QNX_DIR/bin/"
# fresh shared link token on every deploy (gitignored, mode 600; never printed). The bridge re-reads it per connection.
mkdir -p "$AG_ROOT/artifacts"
( umask 077; openssl rand -hex 32 > "$AG_ROOT/artifacts/link.token" )
qnx_scp "$AG_ROOT/artifacts/link.token" "$QNX_SSH_HOST:$QNX_DIR/link.token"
qnx_ssh "chmod 600 $QNX_DIR/link.token"
qnx_scp "$AG_ROOT/qnx/config/aisleguard.conf" "$QNX_SSH_HOST:$QNX_DIR/aisleguard.conf"
qnx_ssh "chmod 755 $QNX_DIR/bin/*; ls -l $QNX_DIR/bin"
echo "DEPLOY OK -> $QNX_DIR"
