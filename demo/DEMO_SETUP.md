# Demo setup (clean start)

Everything below is local: a Mac and the QNX 8.0 x86_64 QEMU VM. Nothing is uploaded.

## Prerequisites
- QNX VM running and reachable by SSH (`scripts/qnx_vm_check.sh` prints `QNX VM reachable`). The VM is shared infrastructure: start it the usual way in your own terminal. The AisleGuard scripts never start, stop or reset it.
- The `qnx-build` Docker container is running (it holds the QNX SDP 8.0 toolchain).
- Node.js 24 or newer on the Mac (the backend runs TypeScript directly).
- Optional: Ollama with `llama3.2`, used only for the advisory "Explain with local AI" button. Without it the button shows "unavailable"; nothing else changes.

## Clean start (about 2 minutes)
```bash
cd <PROJECT_DIR>
scripts/bridge_stop.sh; scripts/qnx_stop.sh      # nothing of ours left running
scripts/build_qnx.sh                             # qcc, QNX SDP 8.0, x86_64
scripts/deploy_qnx.sh                            # binaries + fresh link key (must run before the bridge)
scripts/build_dashboard.sh
scripts/qnx_start.sh                             # supervisor starts sensor, safety controller, gateway
scripts/bridge_start.sh                          # Mac bridge + dashboard on http://127.0.0.1:7601
```
Open http://127.0.0.1:7601. Within about 2 s the state badge leaves "QNX OFFLINE". It then shows RECOVERY_VALIDATION once 20 valid frames have arrived. Press **Operator ACK** to reach READY.

## Fresh slate right before you press Record (about 20 s)
A rehearsal leaves incidents behind, and the gateway replays QNX's event history after a bridge restart. To start the video with an empty incident list, restart the QNX processes too (this does not touch the VM):
```bash
cd <PROJECT_DIR>
scripts/bridge_stop.sh; scripts/qnx_stop.sh; scripts/qnx_start.sh; scripts/bridge_start.sh
```
Reload http://127.0.0.1:7601, wait for RECOVERY_VALIDATION (20/20), click **Operator ACK** → READY. Then start recording.

Rehearse once with `node scripts/demo_sequence.mjs --fast`. It needs about 20 s and exits 0 only if every expected QNX safety response appeared. It ends in READY with no latch files left behind.

## What the demo uses
- `scripts/qnx_start.sh` starts the supervisor with test hooks (`-T`) so the dashboard's SIMULATED FAULT buttons work. With `--no-test-hooks` those buttons are refused by QNX. Say this on camera if asked: fault injection is a demo feature and is labelled SIMULATED in the UI.
- The robot, warehouse, LiDAR and encoders are simulated on the Mac. The safety decisions, process supervision, restart and LOCKOUT logic run on QNX.

## Backup plan if QEMU or the link fails on recording day
1. `scripts/qnx_vm_check.sh` fails: restart the VM from your own terminal. AisleGuard's on-QNX state is in `/data/aisleguard` and survives a VM reboot. Note that a persisted E-stop or LOCKOUT will be restored on start; that is intended. Then rerun `scripts/qnx_start.sh`.
2. Dashboard stuck on "QNX OFFLINE": `scripts/bridge_stop.sh && scripts/deploy_qnx.sh && scripts/qnx_start.sh && scripts/bridge_start.sh`. Redeploying regenerates the shared key on both sides.
3. QNX cannot be brought up in time: do NOT present a Mac-only run as QNX. Use the recorded evidence instead:
   - `tests/reports/runs/final-cycle1/` and `final-cycle2/`, which hold the raw on-target outputs.
   - `evidence/build/qnx_build_x86_64.log`.

   Any footage from an earlier session must carry an on-screen caption: "Recorded earlier on QNX 8.0 VM — fallback footage". The dashboard itself refuses to show READY without live QNX status.
