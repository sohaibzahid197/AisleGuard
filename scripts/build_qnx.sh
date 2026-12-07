#!/bin/bash
# Build all AisleGuard QNX binaries with the QNX SDP 8.0 toolchain inside the existing qnx-build
# container. Sources are streamed in with tar (the container only mounts the shared QNX folder),
# binaries and the build log are copied back to qnx/build/<arch>/ and evidence/build/.
set -euo pipefail
source "$(dirname "$0")/env.sh"
OUT="$AG_ROOT/qnx/build/$AG_ARCH"
LOG="$AG_ROOT/evidence/build/qnx_build_$AG_ARCH.log"
mkdir -p "$OUT" "$(dirname "$LOG")"
STAGE=/tmp/aisleguard-build
docker exec "$QNX_CONTAINER" rm -rf "$STAGE"
COPYFILE_DISABLE=1 tar -C "$AG_ROOT/qnx" --exclude build -cf - Makefile common safety sensor supervisor gateway tools tests \
  | docker exec -i "$QNX_CONTAINER" bash -c "mkdir -p $STAGE && tar -xf - -C $STAGE 2>/dev/null"
{
  echo "# AisleGuard QNX build  $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  docker exec "$QNX_CONTAINER" bash -c "source $QNX_SDP_ENV >/dev/null && cd $STAGE && qcc -V 2>&1 | head -3 && make ARCH=$AG_ARCH clean all 2>&1"
} | tee "$LOG"
for b in ag_sensor ag_safety ag_supervisor ag_gateway ag_ctl ag_unit ag_rmtest ag_spoof; do
  docker exec "$QNX_CONTAINER" cat "$STAGE/build/$AG_ARCH/$b" > "$OUT/$b"
  chmod +x "$OUT/$b"
done
docker exec "$QNX_CONTAINER" bash -c "source $QNX_SDP_ENV >/dev/null && cd $STAGE/build/$AG_ARCH && ntox86_64-readelf -h ag_safety | grep -E 'Class|Machine|OS/ABI' ; file ag_* 2>/dev/null || true" | tee -a "$LOG"
( cd "$OUT" && shasum -a 256 ag_* ) | tee -a "$LOG"
echo "BUILD OK -> $OUT"
