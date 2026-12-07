#!/bin/bash
# One complete clean verification cycle (stop -> clean -> build -> deploy -> start -> all tests -> demo -> shutdown).
#   scripts/run_all_tests.sh <label>        logs go to tests/reports/runs/<label>/
# The shared QNX QEMU VM is required but is NOT started, stopped or reset here (it is shared infrastructure);
# instead the project's own directory on QNX (/data/aisleguard) is wiped and redeployed each cycle.
# SPDX-License-Identifier: Apache-2.0
set -uo pipefail
S="$(cd "$(dirname "$0")" && pwd)"; source "$S/env.sh"
LABEL="${1:-run-$(date -u +%Y%m%dT%H%M%SZ)}"
R="$AG_ROOT/tests/reports/runs/$LABEL"; mkdir -p "$R"
SUM="$R/SUMMARY.txt"; : > "$SUM"
step() { echo "== $1"; echo "== $1 ($(date -u +%H:%M:%SZ))" >> "$SUM"; }
res()  { echo "$1" | tee -a "$SUM"; }
fail=0

step "0 environment"
"$S/qnx_vm_check.sh" | tee "$R/00_vm.txt" | tee -a "$SUM" || { res "BLOCKED: QNX VM not reachable"; exit 2; }
docker exec "$QNX_CONTAINER" bash -c "source $QNX_SDP_ENV >/dev/null && qcc -V 2>&1 | head -3" > "$R/00_qcc.txt" 2>&1; head -2 "$R/00_qcc.txt" >> "$SUM"
node --version >> "$SUM"

step "1 stop all project processes"
"$S/bridge_stop.sh"; "$S/qnx_stop.sh" > "$R/01_stop.txt" 2>&1

step "2 clean generated artifacts (project only)"
rm -rf "$AG_ROOT/qnx/build" "$AG_ROOT/host/dashboard/dist"
qnx_ssh "rm -rf $QNX_DIR" ; res "removed qnx/build, host/dashboard/dist, QNX:$QNX_DIR"

step "3 clean build of every QNX component (qcc, QNX SDP 8.0, in the build container)"
if "$S/build_qnx.sh" > "$R/03_build_qnx.txt" 2>&1; then res "QNX build: OK ($(ls "$AG_ROOT/qnx/build/$AG_ARCH" | tr '\n' ' '))"; else res "QNX build: FAILED"; fail=1; fi
cp "$AG_ROOT/evidence/build/qnx_build_x86_64.log" "$R/03_build_qnx_full.log" 2>/dev/null
file "$AG_ROOT/qnx/build/$AG_ARCH/ag_safety" >> "$R/03_build_qnx.txt" 2>&1

step "4 dashboard build"
if "$S/build_dashboard.sh" > "$R/04_build_dashboard.txt" 2>&1; then res "dashboard build: OK"; else res "dashboard build: FAILED"; fail=1; fi

step "5 deploy to QNX"
if "$S/deploy_qnx.sh" > "$R/05_deploy.txt" 2>&1; then res "deploy: OK"; else res "deploy: FAILED"; fail=1; fi
qnx_ssh "ls -l $QNX_DIR/bin; file $QNX_DIR/bin/ag_safety 2>/dev/null; uname -a" >> "$R/05_deploy.txt" 2>&1

step "6 on-target QNX tests (unit + resource manager + process/persistence)"
"$S/run_qnx_tests.sh" > "$R/06_qnx_tests.txt" 2>&1
cp "$AG_ROOT"/tests/reports/qnx/*.txt "$R/" 2>/dev/null
res "QNX tests: $(tail -1 "$R/06_qnx_tests.txt")"; grep -q 'fail: 0' "$R/06_qnx_tests.txt" || fail=1

step "6b real QNX gateway vs impostor host bridge (system stopped)"
if node "$S/test_gateway_auth.mjs" > "$R/06b_gateway_auth.txt" 2>&1; then res "gateway auth (G01-G02): PASS"; else res "gateway auth (G01-G02): FAIL"; fail=1; fi

step "7 host offline tests (Mac, node --test)"
(cd "$AG_ROOT/host/backend" && node --test test/*.test.ts) > "$R/07_host_offline.txt" 2>&1
res "host offline: $(grep -E '^ℹ (tests|pass|fail|skipped|todo)' "$R/07_host_offline.txt" | tr '\n' ' ')"; grep -q '^ℹ fail 0' "$R/07_host_offline.txt" || fail=1

step "8 start QNX system + host bridge"
"$S/qnx_start.sh" > "$R/08_qnx_start.txt" 2>&1; cat "$R/08_qnx_start.txt" >> "$SUM"
"$S/bridge_start.sh" > "$R/08_bridge_start.txt" 2>&1; cat "$R/08_bridge_start.txt" >> "$SUM"
for i in $(seq 1 60); do curl -s "http://127.0.0.1:$AG_HTTP_PORT/api/state" | grep -q '"connected":true' && break; sleep 0.5; done
curl -s "http://127.0.0.1:$AG_HTTP_PORT/api/state" > "$R/08_state.json"
grep -q '"connected":true' "$R/08_state.json" && res "QNX gateway connected to bridge: yes" || { res "QNX gateway connected to bridge: NO"; fail=1; }
curl -s -o /dev/null -w "dashboard GET / -> %{http_code}\n" "http://127.0.0.1:$AG_HTTP_PORT/" | tee -a "$SUM"

step "9 live integration scenarios vs real QNX (T1-T16 + invariant sampler)"
(cd "$AG_ROOT/host/backend" && node --test --test-concurrency=1 test/live/scenarios.live.ts) > "$R/09_live.txt" 2>&1
res "live: $(grep -E '^ℹ (tests|pass|fail|skipped|todo)' "$R/09_live.txt" | tr '\n' ' ')"; grep -q '^ℹ fail 0' "$R/09_live.txt" || fail=1
grep 'samples=' "$R/09_live.txt" >> "$SUM"

step "10 demo sequence (fast)"
if node "$S/demo_sequence.mjs" --fast > "$R/10_demo.txt" 2>&1; then res "demo sequence: OK"; else res "demo sequence: FAILED"; fail=1; fi
tail -3 "$R/10_demo.txt" >> "$SUM"
# the demo performed an operator LOCKOUT reset through the authenticated gateway: the disk latch must be gone
if qnx_ssh "[ ! -e $QNX_DIR/lockout.latched ]"; then res "LOCKOUT latch cleared by authorised reset: yes"; else res "LOCKOUT latch cleared by authorised reset: NO"; fail=1; fi

step "11 shutdown"
"$S/bridge_stop.sh"; "$S/qnx_stop.sh" > "$R/11_stop.txt" 2>&1
left=$(qnx_ssh "pidin -f a 2>/dev/null | grep -c 'aisleguard/bin/ag_'" 2>/dev/null | tr -d '[:space:]')
if [ "${left:-0}" = "0" ] && ! lsof -nP -iTCP:"$AG_HTTP_PORT" -sTCP:LISTEN >/dev/null 2>&1; then res "shutdown: clean (0 AisleGuard processes on QNX, bridge port closed)"; else res "shutdown: NOT clean (QNX procs=$left)"; fail=1; fi

step "12 publish this cycle's raw outputs to tests/reports and regenerate summary.json from them"
mkdir -p "$AG_ROOT/tests/reports/host"
cp "$R/07_host_offline.txt" "$AG_ROOT/tests/reports/host/host_offline.txt"; cp "$R/09_live.txt" "$AG_ROOT/tests/reports/live_scenarios.txt"; cp "$R/06b_gateway_auth.txt" "$AG_ROOT/tests/reports/gateway_auth.txt"
node "$S/make_summary.mjs" | tee -a "$SUM" || fail=1
cp "$AG_ROOT/tests/reports/summary.json" "$R/summary.json"

res "CYCLE RESULT: $([ $fail = 0 ] && echo PASS || echo FAIL)"
exit $fail
