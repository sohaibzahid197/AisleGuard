#!/bin/bash
# Check that the shared QNX 8.0 QEMU VM is reachable. This script never starts, stops or modifies the VM.
source "$(dirname "$0")/env.sh"
if out=$(qnx_ssh 'uname -a' 2>/dev/null); then echo "QNX VM reachable: $out"; exit 0; fi
echo "QNX VM not reachable on ssh port $QNX_SSH_PORT."
echo "Start it in its own terminal (shared environment, not part of this repo):"
echo "  cd \"$QNX_HACK/vm\" && ./run-qnx-x86_64.sh"
exit 1
