# Acceptance criteria

Every mandatory item has a check, and the evidence goes in `tests/reports/`.

| Req | Acceptance test | Evidence |
|---|---|---|
| M1 | On QNX: `ls -l /dev/robot_sensors` shows the device; `cat` prints a snapshot; a wrong-size write returns `EINVAL`; devctl snapshot round-trip in a test binary | `tests/reports/rm_*.txt` (terminal log from the VM) |
| M2 | Unit tests for validation, envelope and transitions **run on QNX**: 100% pass | `unit_qnx.txt` |
| M3 | `kill` sensord → restarted within backoff; restart count shown; 4th crash in 60 s → LOCKOUT | `T6`, `T7`, `T13` reports |
| M4 | Unplug (stop backend) → bridge reconnects automatically; controller denies motion meanwhile | `T11` |
| M5 | Robot follows waypoints when authorised; stops when authorisation is 0 | sim tests + screenshot |
| M6 | Every button triggers its backend action (integration test). OFFLINE state shown when QEMU is stopped. No console errors. | Playwright-free check: backend API tests + manual browser log |
| M7 | T1 to T14 each produce the expected state sequence, read back from QNX events | `scenarios.json` + `scenarios.md` |
| M8 | Replay of a recorded incident shows ≥ 10 events, each with timestamp, id, sensor condition, state, decision, reason, supervisor action and recovery result | screenshot + events.jsonl |
| M9 | `scripts/run_all_tests.sh <label>` runs all suites and writes reports; failures are listed honestly | reports dir |
| M10 | A fresh clone builds with the documented commands; README links to evidence; video < 3:00 | `clean_build.txt`, video duration |

## Scenario expectations (T1 to T14)
| ID | Expected outcome on QNX |
|---|---|
| T1 | MOVING, authorised = requested |
| T2 | SLOWDOWN, authorised v ≤ v_slow |
| T3 | PROTECTIVE_STOP, authorised 0 |
| T4 | SENSOR_FAULT (stale), authorised 0 |
| T5 | SENSOR_FAULT (disagreement), authorised 0 |
| T6 | supervisor logs the exit; SENSOR_FAULT; authorised 0 |
| T7 | RECOVERY_PENDING after restart, authorised 0 |
| T8 | stays RECOVERY_PENDING while frames are invalid |
| T9 | RECOVERY_VALIDATION after n_valid frames, still 0 |
| T10 | ACK → READY only if valid; an ACK while invalid is rejected with a reason |
| T11 | link loss → authorised 0 (cmd timeout + staleness); reconnect → recovery path |
| T12 | controller restart → INITIALIZING/IDLE, authorised 0 until ACK |
| T13 | 4 crashes → LOCKOUT, never non-zero authorisation during the sequence |
| T14 | E-stop latched; ACK alone fails; RESET + ACK with valid sensors → READY |

**Global check:** across every scenario run, the test harness asserts that no tick ever authorised a non-zero velocity while SR-0 was false (computed independently from the logged inputs).
