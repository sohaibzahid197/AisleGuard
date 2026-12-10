# AisleGuard: final test results

## Latest clean cycle, 11 Dec 2026: `final-cycle-r29` and `final-r3`, 130 / 130 PASS each
Two on-target tests were added: **R28** (supervisor killed and not restarted: motion denied, and the controller logs "supervisor gone, exiting" and exits) and
**R29** (lower-priority load on every CPU, load processes checked alive: the controller still denies motion, and a killed
sensor is reported as SENSOR_LOST and is still restarted; a pass/fail test of AisleGuard, not a QNX benchmark). Writing R28 exposed a real bug: the controller's "parent gone" check never fired on
QNX 8.0, so it kept running (motion was still denied). It now also exits after 2 s without supervisor notices.

| Suite | Runs on | Result |
|---|---|---|
| Unit tests `ag_unit` | QNX | 53/53 |
| Resource manager + R17/R18 | QNX | 18/18 |
| Process, persistence, local trust, lost supervisor, lower-priority load (R19–R29) | QNX | 11/11 |
| Gateway vs impostor host (G01–G02) | QNX + Mac | 2/2 |
| Host offline (H01–H10, H20–H23, H30–H38, H40–H46) | Mac | 30/30 |
| Live scenarios T1–T17 + invariants | Mac + real QNX | 16/16 |

Raw outputs: `tests/reports/runs/final-cycle-r29/`. The sections below are the earlier history.


Every number on this page comes from an actual execution. The raw outputs are in:
- `tests/reports/runs/final-cycle1/`
- `tests/reports/runs/final-cycle2/`
- `tests/reports/` (copies of the latest cycle; `summary.json` is generated from them by `scripts/make_summary.mjs`)

Each cycle (`scripts/run_all_tests.sh <label>`) runs these steps in order:
1. Stop everything.
2. Delete `qnx/build`, `host/dashboard/dist` and the QNX install directory `/data/aisleguard`.
3. Do a clean qcc build (QNX SDP 8.0, gcc 12.2.0 `gcc_ntox86_64`).
4. Build the dashboard.
5. Deploy, which also generates a fresh link key.
6. Run the on-target tests.
7. Run the gateway-vs-impostor test.
8. Run the Mac offline tests.
9. Start the system.
10. Run the live scenarios against the real QNX.
11. Run the demo sequence.
12. Shut down and check that nothing is left running.

The shared QEMU VM itself was not restarted; it is shared infrastructure and was started by the owner. Target: `QNX qnxdemo 8.0.0 x86pc x86_64`.

| Suite | Where it executes | Cycle 1 | Cycle 2 |
|---|---|---|---|
| Unit tests `ag_unit` (U01–U4B) | **QNX runtime** (binary compiled with qcc, run on the VM) | 53/53 | 53/53 |
| Resource manager `ag_rmtest` + R17/R18 | **QNX runtime** | 18/18 | 18/18 |
| Process, persistence and local-trust tests R19–R27 | **QNX runtime** | 9/9 | 9/9 |
| G01–G02: real gateway refuses an impostor host | **QNX runtime** + Mac | 2/2 | 2/2 |
| Host offline tests (H01–H09, H20–H23, H30–H38, H40–H46) | Mac (`node --test`) | 29/29 | 29/29 |
| Live integration (T1–T17, T11b, global invariants) | Mac host + **real QNX** | 16/16 (831 samples) | 16/16 (829 samples) |
| Demo sequence (`demo_sequence.mjs --fast`) | Mac host + **real QNX** | OK, 15.7 s | OK, 16.2 s |
| LOCKOUT latch cleared after an authorised reset | QNX | yes | yes |
| Clean shutdown | QNX + Mac | yes | yes |

**Totals per cycle (these earlier cycles):** 127 automated checks, all PASS. 0 fail, 0 skipped, 0 blocked, 0 not run.

The QNX-compiled category means the qcc build of all 8 binaries; it succeeded in both cycles with `-Wall -Wextra -Werror`.

## Pre-submission audit, 7 Dec 2026
Six more clean cycles: `presub-cycle1`, `presub-cycle2` (127 checks, all pass), then after the AUDIT_GAP fix `postfix-cycle1` to `postfix-cycle4` (128 checks: host offline now 30 with H10).

| Cycle | Pass | Fail | Not run |
|---|---|---|---|
| presub-cycle1 | 127 | 0 | 0 |
| presub-cycle2 | 127 | 0 | 0 |
| postfix-cycle1 | 128 | 0 | 0 |
| postfix-cycle2 | 127 | **1 (R24, intermittent; see `docs/archive/FINAL_PRE_SUBMISSION_AUDIT.md`)** | 0 |
| postfix-cycle3 | 128 | 0 | 0 |
| postfix-cycle4 | 128 | 0 | 0 |

`tests/reports/` and the dashboard's Tests tab hold postfix-cycle4. Every dashboard control was clicked against the live system; the feature matrix is in `docs/archive/FINAL_PRE_SUBMISSION_AUDIT.md`. A paced demo rehearsal took 2:08.

## Browser and manual checks (not automated)
Done once, in the built-in browser at 1920×1080, against the live system:
- Every Live-tab control was used.
- PROTECTIVE_STOP shows a warning chip.
- E-stop and reset work.
- During a link loss the dashboard shows QNX OFFLINE with stale values, and it never shows a false READY.
- Incident replay shows the REPLAY watermark.
- Audit log and Tests tab were checked.
- "Explain with local AI" took about 8 s and is labelled advisory.
- The only console errors came from page loads while the bridge was deliberately stopped.

## Historical failures (kept, not hidden)
- **R23 false PASS:** `ag_spoof` had not been deployed. Fixed, and R23 now requires positive evidence.
- **R24 and R25 test bugs:** fixed.
- **First R20 run of this audit:** FAIL. The cause was a test parser bug (pid field name), not a product bug. The output is in that run's `proc_qnx.txt` history in the session.
- **First live run with the transport-lag check:** permanently STALE because the wrong sequence field was used. The product was fixed.
- **T16:** 0.702 vs 0.7 rounding. Fixed.
- **Final cycle, first attempt:** did not run because the script was not executable. See `artifacts/final_cycles_attempt0_not_executable.log`.
