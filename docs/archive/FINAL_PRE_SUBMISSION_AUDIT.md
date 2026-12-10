# AisleGuard: pre-submission audit (7 December 2026)

**Verdict: READY FOR VIDEO RECORDING, with disclosed limitations.** After the video is uploaded as Public on YouTube and its link is added, the submission is ready. Nothing was recorded, pushed, uploaded or submitted for you.

This audit builds on `FINAL_RELEASE_AUDIT.md`. Raw evidence:
- `tests/reports/runs/presub-cycle1`, `presub-cycle2`: before this audit's fix
- `postfix-cycle1` to `postfix-cycle4`: after it

## Environment, rechecked today
| Item | Status |
|---|---|
| QNX VM | `QNX qnxdemo 8.0.0 x86pc x86_64`, reachable by SSH; shared, not restarted |
| Toolchain | `qnx-build` container, QNX SDP 8.0 qcc (gcc 12.2.0 `gcc_ntox86_64`); clean `-Wall -Wextra -Werror` build in every cycle |
| Mac | Node.js v24.23.0, 12 GB free disk, Ollama with `llama3.2` |
| Shared VM | Another project (SafeDose) also uses this VM and ran its own tests during post-fix cycle 2. Nothing of it was touched |

## Feature test matrix
Environment key:
- **QNX** = real QNX runtime
- **INT** = Mac host plus real QNX
- **BR** = real browser interaction against the live system
- **MAC** = Mac host test
- **UNIT** = automated unit test on QNX

"API" means the call was sent through the dashboard's own HTTP API from the browser page.

| Feature | Expected | Actual test | Env | Result | Evidence |
|---|---|---|---|---|---|
| QNX build | All 8 binaries compile | Clean qcc build, 6 cycles | QNX toolchain | PASS | `runs/*/03_build_qnx.txt` |
| Sensor resource manager `/dev/robot_sensors` | Frames published, invalid writes refused | ag_rmtest + R17/R18 | QNX | 18/18 | `runs/*/rm_qnx.txt` |
| Safety core logic | Envelope, validation, faults, lag, HMAC | ag_unit U01–U4B | UNIT on QNX | 53/53 | `runs/*/unit_qnx.txt` |
| Start-up validation | No motion until 20 valid frames + ACK | Fresh start → RECOVERY_VALIDATION 20/20 → ACK → READY with auth 0 | BR | PASS | this audit |
| Patrol / authorisation cap | MOVING, auth ≤ 0.70 m/s | Start patrol | BR | PASS (0.60) | this audit |
| Over-speed request | QNX clamps | API request 1.5 m/s → QNX auth 0.702 | BR+API | PASS | this audit |
| Reverse request | Denied (no rear sensing) | API v = −1 → auth 0 | BR+API | PASS | this audit |
| Invalid request values | Rejected | v = 99, "abc", unknown action, malformed JSON → HTTP 400 | BR+API | PASS | this audit |
| Manual move timeout | Stops when the request expires | 0.5 m/s for 1.5 s → READY, v 0 | BR | PASS | this audit |
| Person ahead | SLOWDOWN → PROTECTIVE_STOP, no contact | Place ahead; robot held 0.55 m away (0.50 m margin), auth 0 at once, speed 0 within ~0.1 s, bumper clear | BR | PASS | this audit, T-tests |
| Worker crossing | Slow/stop | Worker crossing → SLOWDOWN | BR | PASS | this audit |
| Obstacle cleared | Resume | Clear → MOVING | BR | PASS | this audit |
| Sensor stall | SENSOR_FAULT (STALE), auth 0 | fault_mode stall | BR | PASS | this audit |
| Corrupt frames | SENSOR_FAULT (INVALID) | fault_mode corrupt | BR | PASS | this audit |
| Frozen LiDAR | LIDAR_FROZEN while moving | freeze_lidar while patrolling | BR | PASS; not detected at standstill, by design | this audit, limitations |
| Encoder stuck at 0 | ENCODER_MISMATCH while moving | encoder_zero while patrolling (in QNX event log) | BR | PASS; not detected at standstill, by design | this audit, limitations |
| Sensor process crash | SENSOR_FAULT, new pid, no auto-resume | Crash sensor: pid changed, patrol stopped, 20/20, ACK, READY with auth 0 | BR+QNX | PASS | this audit, T-tests |
| Restart that fails | Counted as a failure, retried | Fail next restart + crash: failures = 2, next restart OK | BR+QNX | PASS | this audit |
| Crash loop | LOCKOUT after 4 failures in 60 s, sensor not restarted | Repeated crash ×4 → LOCKOUT, sensor pid −1 | BR+QNX | PASS | this audit, R19 |
| ACK during LOCKOUT | Refused | Button disabled; API ACK → `ACK_REJECTED_STATE` from QNX | BR+QNX | PASS | this audit |
| LOCKOUT persisted | Latch file on QNX disk | `lockout.latched` present during LOCKOUT, gone after reset | QNX | PASS | this audit, R19–R21 |
| LOCKOUT reset | Validation + ACK required | Reset → RECOVERY_VALIDATION → ACK → READY | BR | PASS | this audit |
| Supervisor restart | LOCKOUT survives, no duplicate children | R20, R21, R24 | QNX | PASS (see R24 note) | `runs/*/proc_qnx.txt` |
| Controller crash | Restart, validation, no READY by itself | Crash safety → new boot id → RECOVERY_VALIDATION | BR+QNX | PASS | this audit |
| Gateway crash | Fail closed, restart, re-authenticate | Crash gateway → link down → STALE → SENSOR_FAULT → new gateway pid, re-authenticated → validation | BR+QNX | PASS | this audit |
| Comm loss | Drive watchdog brakes; UI shows OFFLINE; QNX faults | Comm loss → plant v 0, "QNX OFFLINE" badge, QNX `CMD_TIMEOUT` then `STALE` → validation | BR+QNX | PASS | this audit |
| TCP drop | Reconnect + re-authenticate | Drop TCP link → connects = 2, READY | BR | PASS | this audit |
| Impostor host | Refused by the real gateway | G01–G02 | QNX+MAC | 2/2 | `runs/*/06b_gateway_auth.txt` |
| Local trust | Only the gateway may MOVE/ACK/RESET; E-stop open | R22, R23, R26 | QNX | PASS | `runs/*/proc_qnx.txt` |
| E-stop | Immediate, latched, ACK refused until reset | E-STOP while moving → EMERGENCY_STOP, ACK rejected, reset → validation → ACK | BR | PASS | this audit, R27 |
| Patrol after recovery | Never resumes by itself | After every ACK: auth 0, autopilot off | BR | PASS | this audit |
| Audit log | Every QNX decision listed; filters work | 108 events; severity and text filters | BR | PASS | this audit |
| Audit gap after outage | Must not vanish silently | **Found:** QNX events lost during the simulated comm loss were missing from the host log with no marker. **Fixed:** `AUDIT_GAP` entry, live in the Audit tab | BR + MAC (H10) | PASS after fix | `host/backend/test/audit_gap.test.ts` |
| Incident replay | Watermark, step, play | REPLAY watermark; step ▶, ◀ step, ⏮, ▶ play | BR | PASS | this audit |
| Deterministic summary | Chronological | E-stop and LOCKOUT incidents, H09 | BR+MAC | PASS | this audit |
| Local AI analyst | Advisory, local, no control path | llama3.2 replied in 3.9 s and 8.7 s with the "Advisory" label; mostly accurate (once said "controller" where it is the supervisor) | BR | VERIFIED WITH LIMITATIONS | this audit, H20–H23 |
| AI unavailable | Rest works | H23 | MAC | PASS | host tests |
| Tests & QNX proof tab | Generated summary, 0 fail | Rows read from `summary.json` | BR | PASS | this audit |
| HTTP security | Allowlist, size and origin checks | H30–H38 | MAC | PASS | host tests |
| Live invariants | No motion without fresh QNX auth | T1–T17 + sampler, about 830–858 samples per cycle | INT | 16/16 | `runs/*/09_live.txt` |
| Demo sequence | Every safety response present | `demo_sequence.mjs --fast`, every cycle (15.5–16.2 s) | INT | PASS | `runs/*/10_demo.txt` |
| Clean shutdown | Nothing left running | Every cycle | QNX+MAC | PASS | `runs/*/11_stop.txt` |
| Browser console | No unexpected errors | Only the 400s from the deliberately invalid requests | BR | PASS | this audit |

## Regression cycles
| Cycle | Checks | Pass | Fail | Skipped / not run |
|---|---|---|---|---|
| presub-cycle1 | 127 | 127 | 0 | 0 |
| presub-cycle2 | 127 | 127 | 0 | 0 |
| postfix-cycle1 | 128 | 128 | 0 | 0 |
| postfix-cycle2 | 128 | **127** | **1 (R24)** | 0 |
| postfix-cycle3 | 128 | 128 | 0 | 0 |
| postfix-cycle4 | 128 | 128 | 0 | 0 |

**R24 failure, kept and not hidden.** After the supervisor was killed and started again, the check saw `supervisor=0 sensor=1 safety=1 gateway=1`. The new supervisor had attached its name and started all three children, then disappeared without logging "stopped".

What I checked:
- 20 of 20 isolated repeats on the VM passed.
- The two following full cycles passed.
- The other project's test script kills only its own process names, so it cannot have killed `ag_supervisor` directly.

The cause is not established. It is an intermittent fault in the supervisor-restart path, possibly linked to load from the other project on the shared VM. The safety behaviour was unaffected: no duplicate children, and LOCKOUT persistence (R20, R21) passed in that same cycle.

R24 now prints the process list and the supervisor log when it fails, so a recurrence can be diagnosed. Listed in `docs/KNOWN_LIMITATIONS.md`.

## Changes in this audit (local, not pushed)
- `host/backend/src/incidents.ts`, `host/backend/src/app.ts`: `AUDIT_GAP` marker. New test `test/audit_gap.test.ts` (H10).
- `scripts/run_qnx_tests.sh`: R24 diagnostics on failure only; pass criteria unchanged.
- `demo/*`: measured timing, two-click buttons, the incident's actual name, how to get a fresh slate, and the Public YouTube rule.
- `submission/DEVPOST_TEXT.md`: category, test evidence, limitations, Node 24. New `submission/DEVPOST_CHECKLIST.md`.
- `docs/KNOWN_LIMITATIONS.md`, `FINAL_TEST_RESULTS.md`, `HANDOVER_REPORT.md`.
- Home-directory paths in the new run logs were replaced with `<repo>`.

## Official rules (read from https://qnx.devpost.com/rules on 7 Dec 2026)
- **Deadline:** 15 Dec 2026, 2:00 pm ET.
- **QNX 8.0 on QEMU:** explicitly allowed.
- **Repository:** public, with an open-source licence visible in the About section. Apache-2.0 is detected.
- **README:** must state the QNX version, target and toolchain. It does.
- **Video:** under 3 minutes, on YouTube, **publicly visible**, showing the project working. No third-party trademarks or copyrighted music.
- **Description:** must show how QNX is used, pointing to files. The mechanism table does this.
- **Categories:** one only. Robotics & Medical fits.
- **Performance figures and OS comparisons:** the hackathon rules do not mention them. The QNX licence agreement was not read. Keep avoiding both, as the demo script already does.

## Potential disqualification and submission risks
1. **Video visibility:** Unlisted may not count as "publicly visible". Upload as Public.
2. **Video length:** over 3:00 risks the end not being watched. The rehearsal took 2:08.
3. **Pushed repository is out of date:** this audit's fix, the new test and the updated docs are local only. Push them before submitting, or judges see the older state.
4. **Logos:** the dashboard uses its own AisleGuard mark only. Do not show the QNX logo, browser or OS branding, or other companies' marks prominently, and keep notifications off.
5. **Personal data on screen:** terminals show your home path. Keep them out of the recording.
6. **AI claims:** present the AI as advisory only. It can be wrong; one small inaccuracy was seen today.
7. **Shared VM:** another project uses the same VM. Avoid running its tests while recording.
8. **Eligibility:** age, country and affiliation are yours to answer. Not assessed here.
9. **QNX licence terms:** not read in this audit. The demo states no QNX performance numbers or OS comparisons.

## Verdicts
| Area | Status |
|---|---|
| QNX-native implementation | VERIFIED |
| Safety controller | VERIFIED WITH LIMITATIONS (simulated plant; motion-dependent fault checks) |
| Supervisor | VERIFIED WITH LIMITATIONS (intermittent R24; supervisor itself unwatched) |
| Sensor resource manager | VERIFIED |
| Gateway | VERIFIED WITH LIMITATIONS (authenticated, not encrypted) |
| Host bridge | VERIFIED |
| Warehouse simulator | VERIFIED (simulation by design) |
| Dashboard | VERIFIED |
| AI analyst | VERIFIED WITH LIMITATIONS |
| Security | VERIFIED WITH LIMITATIONS (root on QNX) |
| Integration | VERIFIED |
| Automated testing | VERIFIED (1 intermittent failure disclosed) |
| Manual / browser testing | VERIFIED |
| Demo startup | VERIFIED |
| Demo rehearsal | VERIFIED (2:08) |
| Video timing | VERIFIED by rehearsal; the actual video is NOT TESTED until you record it |
| GitHub readiness | INCOMPLETE until you push the local changes |
| Devpost readiness | INCOMPLETE until the YouTube link exists |
| Competition compliance | VERIFIED WITH LIMITATIONS (eligibility and licence terms are yours to confirm) |
