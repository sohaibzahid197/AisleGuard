#!/bin/bash
# Shared settings for AisleGuard scripts. Override any value from the environment.
AG_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Machine-specific overrides (not committed): put e.g. QNX_HACK=... in scripts/env.local.sh
[ -f "$AG_ROOT/scripts/env.local.sh" ] && . "$AG_ROOT/scripts/env.local.sh"
# Set QNX_HACK to your shared QNX environment folder (holds the VM and its SSH key).
QNX_HACK="${QNX_HACK:-$HOME/QNX_Hackathon}"     # shared QNX environment (not modified)
QNX_CONTAINER="${QNX_CONTAINER:-qnx-build}"                     # Docker container with QNX SDP 8.0 + licence
QNX_SDP_ENV="${QNX_SDP_ENV:-/work/qnx800/qnxsdp-env.sh}"        # path inside the container
QNX_SSH_KEY="${QNX_SSH_KEY:-$QNX_HACK/.ssh-qnx/id_ed25519}"
QNX_SSH_PORT="${QNX_SSH_PORT:-2222}"
QNX_SSH_HOST="${QNX_SSH_HOST:-root@localhost}"
QNX_DIR="${QNX_DIR:-/data/aisleguard}"
AG_ARCH="${AG_ARCH:-x86_64}"
AG_LINK_PORT="${AG_LINK_PORT:-7600}"
AG_HTTP_PORT="${AG_HTTP_PORT:-7601}"
SSH_OPTS=(-q -i "$QNX_SSH_KEY" -p "$QNX_SSH_PORT" -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new -o BatchMode=yes)
SCP_OPTS=(-q -i "$QNX_SSH_KEY" -P "$QNX_SSH_PORT" -o ConnectTimeout=10 -o StrictHostKeyChecking=accept-new -o BatchMode=yes)
qnx_ssh() { ssh "${SSH_OPTS[@]}" "$QNX_SSH_HOST" "$@"; }
qnx_scp() { scp "${SCP_OPTS[@]}" "$@"; }
