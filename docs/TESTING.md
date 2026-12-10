# Testing

Six suites. This page lists what each test checks and how to run it.
**Results: see `tests/reports/`** (this document does not state outcomes).

## 1. Unit tests on QNX — `ag_unit` (`qnx/tests/ag_unit.c`)

Compiled with `qcc` and executed on the QNX VM. Exercises `safety_core.c` and `gw_parse.c` with
simulated time and inputs. 53 tests (U01–U4B).

| ID | Check |
|---|---|
| U01 | stopping distance formula |
| U02 | v_cap is the inverse of stopping distance |
| U03 | LiDAR beam geometry |
| U10 | boot: INITIALIZING → IDLE, motion denied |
| U11 | recovery needs n_valid new frames then ACK |
| U12 | ACK rejected outside RECOVERY_VALIDATION |
| U13 | ACK rejected when data is stale at ACK time |
| U14 | repeated (cached) frame does not count toward recovery |
| U15 | invalid frame resets the validation counter |
| U16 | stale frame resets the validation counter |
| U17 | losing validity in RECOVERY_VALIDATION returns to RECOVERY_PENDING |
| U20 | clear path: MOVING, authorised = requested |
| U21 | speed request above v_max is clamped |
| U2A | side shelving outside the travel corridor is ignored; corridor obstacle is not |
| U22 | warning zone: SLOWDOWN capped at v_slow and v_cap |
| U23 | protective zone: PROTECTIVE_STOP, move rejected |
| U24 | obstacle inside stopping distance at speed: PROTECTIVE_STOP |
| U25 | leaving PROTECTIVE_STOP needs hysteresis + clear_ticks |
| U26 | bumper contact: PROTECTIVE_STOP |
| U27 | reverse motion denied (no rear coverage) |
| U28 | command timeout: authorisation drops to 0 |
| U29 | NaN command is never authorised |
| U30 | stale LiDAR: SENSOR_FAULT |
| U31 | stale between ticks: move request denied |
| U32 | missing driver: SENSOR_FAULT |
| U33 | NaN reading: SENSOR_FAULT INVALID |
| U34 | out-of-range readings: SENSOR_FAULT |
| U35 | sequence going backwards: SEQ_ERROR |
| U36 | frozen LiDAR while encoders move: LIDAR_FROZEN |
| U37 | identical frames while stationary are accepted |
| U38 | encoder reports no motion while authorised: ENCODER_MISMATCH |
| U39 | wheels turning with no authorisation: ENCODER_MISMATCH |
| U40 | supervisor reports sensor lost: SENSOR_FAULT |
| U41 | restarted sensor is not a recovered sensor |
| U42 | silent supervisor: sensor untrusted, motion denied |
| U43 | frozen LiDAR picture cannot pass recovery validation |
| U44 | zero encoder does not shrink the stopping distance |
| U45 | v_max clamped to what the beam pattern can protect |
| U46 | 0.30 m object sweep: every unseen position still allows a stop |
| U47 | transport backlog (frames queued 400 ms) is treated as stale |
| U48 | constant delay is not flagged; 25 ms jitter does not trip |
| U49 | driver restart resets the lag window |
| U4A | SHA-256 / HMAC-SHA-256 known-answer vectors (FIPS 180-4, RFC 4231) |
| U4B | capture clock going backwards fails closed (SEQ_ERROR) |
| U50 | E-stop latches; RESET then validation + ACK required |
| U51 | RESET without E-stop rejected |
| U52 | LOCKOUT blocks motion; only operator reset clears it |
| U53 | E-stop has priority, LOCKOUT persists after E-stop reset |
| U60 | event log ids, ordering and ring wrap |
| U70 | gateway parser accepts valid commands |
| U71 | gateway parser rejects malformed/unknown/injection input |
| U72 | NaN sensor values pass transport for downstream rejection |
| U90 | SR-0 invariant holds over 200000 randomized steps |

## 2. Resource-manager tests on QNX — `ag_rmtest` + script (R01–R18, 18 tests)

`ag_rmtest` runs against a live `ag_sensor` with no other writer. R17/R18 are shell checks in
`scripts/run_qnx_tests.sh`.

| ID | Check |
|---|---|
| R01 | device path registered as character device |
| R02 | open + devctl GET_SNAPSHOT |
| R03 | write frame is published in snapshot |
| R04 | read() returns human-readable snapshot |
| R05 | wrong-size write rejected EINVAL |
| R06 | bad magic rejected EINVAL |
| R07 | bad protocol version rejected EINVAL |
| R08 | duplicate frame rejected EALREADY |
| R09 | implausible frame flagged AG_H_INVALID |
| R10 | 1000-frame burst all accepted in order |
| R11 | invalid fault mode rejected |
| R12 | simulated STALL freezes publication; clear resumes |
| R13 | simulated CORRUPT publishes flagged invalid data |
| R14 | unknown devctl rejected |
| R15 | snapshot devctl with undersized buffer rejected |
| R16 | 4 concurrent readers x 200 snapshots |
| R17 | device path removed when the driver is killed |
| R18 | restarted driver re-registers the device |

## 3. Process tests on QNX — `scripts/run_qnx_tests.sh` (R19–R29, 11 tests)

Run the real supervisor, controller and `ag_spoof` (a non-gateway local process) on the VM.

| ID | Check |
|---|---|
| R19 | LOCKOUT entered and persisted to disk after 4 real SIGKILLs of the sensor |
| R20 | LOCKOUT restored after the supervisor is killed and restarted; sensor stays down |
| R21 | controller reports LOCKOUT after the supervisor restart |
| R22 | LOCKOUT reset refused from a non-gateway process; disk latch stays |
| R23 | spoofed SUPSTATE / HEARTBEAT pulses from an unrelated process are ignored |
| R24 | no duplicate children after a supervisor restart |
| R25 | event log written by a separate SCHED_RR priority 10 thread; control thread is SCHED_FIFO |
| R26 | non-gateway MOVE / ACK / RESET refused (`NOT_PERMITTED`) while E-stop stays open |
| R27 | E-stop latch restored after a full restart |
| R28 | Supervisor killed and not restarted: motion stays denied, the controller logs "supervisor gone, exiting" and exits within about 2 s (fail closed) |
| R29 | every CPU kept busy by lower-priority (FIFO 15) work: the controller keeps ticking, the load processes are confirmed alive, a killed sensor is seen as SENSOR_LOST and is still restarted, motion stays denied. The load stops itself after 6 s and the test runs above it, so it cannot lock the target. Pass/fail only: a functional test of AisleGuard, not a QNX benchmark; no timing figures are published |

Run all QNX suites (stops any running AisleGuard instance first):

```sh
scripts/run_qnx_tests.sh
```

Writes `tests/reports/qnx/unit_qnx.txt`, `rm_qnx.txt` and `proc_qnx.txt` (one `PASS`/`FAIL` line per
test plus `SUMMARY`), each headed with the QNX `uname -a` and a UTC timestamp.

## 4. Host tests — `node --test` (`host/backend/test/*.test.ts`)

Numbering is grouped; 30 tests: H01–H10, H20–H23, H30–H38, H40–H46.

| ID | File | Check |
|---|---|---|
| H01 | protocol | valid status parses |
| H02 | protocol | unknown state rejected |
| H03 | protocol | non-finite / missing authorisation rejected |
| H04 | protocol | wrong beam count rejected |
| H05 | protocol | garbage lines rejected |
| H06 | protocol | reply with bad state rejected |
| H07 | protocol | move builder clamps and refuses non-finite |
| H08 | protocol | frame builder validates seq and beams, NaN encoded |
| H09 | summary_order | incident summary is chronological (LOCKOUT reset before the accepted ACK) |
| H10 | audit_gap | a gap in QNX event ids is reported as AUDIT_GAP in the incident log |
| H20 | ai_isolation | `ai.ts` imports only the incident module |
| H21 | ai_isolation | `incidents.ts` does not import control modules |
| H22 | ai_isolation | AI output never reaches an action/command path |
| H23 | ai_unavailable | Ollama down ⇒ explicit "unavailable" result, no exception |
| H30 | http_security | foreign Host header rejected (DNS rebinding) |
| H31 | http_security | cross-origin POST rejected |
| H32 | http_security | non-JSON POST rejected |
| H33 | http_security | oversized body rejected with 400 |
| H34 | http_security | unknown action / prototype names rejected |
| H35 | http_security | out-of-range parameters rejected |
| H36 | http_security | commands fail cleanly without QNX; no fake state invented |
| H37 | http_security | no QNX ⇒ plant never moves even with autopilot requesting |
| H38 | http_security | path traversal on static files blocked |
| H40 | link_auth | impostor without hello is dropped and never adopted |
| H41 | link_auth | gateway with the wrong key is rejected |
| H42 | link_auth | idle squatter does not block the real gateway; mutual proof verifies |
| H43 | link_auth | key never crosses the link or reaches the API view |
| H44 | link_auth | no key file ⇒ every gateway refused (fail closed) |
| H45 | link_auth | old-style hello carrying a token is refused |
| H46 | link_auth | `linkMac` matches the RFC 4231 test case 2 construction |

```sh
cd host/backend && npm test
```

These need no QNX.

## 5. Gateway authentication on QNX — `scripts/test_gateway_auth.mjs` (G01–G02)

Runs the **real** `ag_gateway` on QNX against an impostor host bridge that does not hold the key
(`node scripts/test_gateway_auth.mjs`; output in `tests/reports/gateway_auth.txt`).

| ID | Check |
|---|---|
| G01 | the gateway never sends the link key |
| G02 | the gateway sends nothing but `hello` to an unauthenticated host and disconnects |

## 6. Live scenarios — `host/backend/test/live/scenarios.live.ts` (16 node tests: T1–T17 incl. T11b + INV)

T6, T7, T9 and T10 run as one test (one sensor crash followed through restart, validation and ACK), so 19 labels make 16 tests.

Run against the **real QNX system** through the running bridge (`AG_URL`, default
http://127.0.0.1:7601). Requires QNX started **with test hooks** and the backend running.

| Test | Scenario |
|---|---|
| T1 | normal patrol: MOVING, authorised = requested |
| T2 | obstacle in warning zone: SLOWDOWN, auth ≤ v_slow |
| T3 | obstacle reaches stop distance: PROTECTIVE_STOP, auth 0, robot stops |
| T4 | stale sensor (driver stall): SENSOR_FAULT, auth 0 |
| T5 | encoder/LiDAR disagreement: SENSOR_FAULT, auth 0 |
| T6+T7+T9+T10 | sensor process crash → supervisor restart → validation → ACK (an early ACK is rejected) |
| T8 | corrupt frames keep the robot out of validation |
| T11 | host↔QNX communication loss: plant stops; recovery path after reconnect |
| T12 | safety controller crash: restart, starts non-moving, needs ACK |
| T13 | four sensor crashes within 60 s → LOCKOUT; auth stays 0; operator reset |
| T14 | E-stop latches; ACK alone fails; RESET + ACK → READY |
| T11b | TCP link drop: gateway reconnects, no motion without fresh authorisation |
| T15 | E-stop latch survives a safety controller crash |
| T16 | QNX clamps requests above its beam-resolution speed limit |
| T17 | no surprise resume: a fault ends the patrol; ACK gives READY, not motion |
| INV | global invariants held for the whole run |

A background sampler polls `/api/state` every ~50 ms and records violations of:

- **I-A** the plant drive command never exceeds the most recent QNX authorisation (+0.05 m/s slack);
- **I-B** if QNX has not been in MOVING/SLOWDOWN for > 1.2 s, the plant speed is ≤ 0.02 m/s;
- **I-C** outside MOVING/SLOWDOWN the QNX authorisation is exactly 0.

```sh
scripts/deploy_qnx.sh                      # creates the link key
scripts/qnx_start.sh                       # test hooks on
scripts/bridge_start.sh
cd host/backend && node --test --test-concurrency=1 test/live/scenarios.live.ts
```

Between tests the suite returns to READY only through the legitimate path (clear faults, reset
E-stop/LOCKOUT, wait for validation, ACK).

## Full clean cycle

```sh
scripts/run_all_tests.sh <label>
```

Stop → clean → build → deploy → start → all suites → demo → shutdown. Logs go to
`tests/reports/runs/<label>/` with a `SUMMARY.txt`; raw outputs are copied to `tests/reports/` and
`summary.json` is regenerated from them by `scripts/make_summary.mjs`.

## Reports

Results: see `tests/reports/`. The dashboard shows `tests/reports/summary.json` through `GET /api/tests`
when that file exists.
