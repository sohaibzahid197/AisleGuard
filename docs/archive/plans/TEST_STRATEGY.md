# Test strategy

| Level | What | Where it runs | Tool |
|---|---|---|---|
| Unit | `safety_core.c`: freshness, seq, plausibility, agreement, envelope math, every transition, E-stop latch, ACK rules, recovery counter | **On QNX** (binary `ag_unit`), and on the Mac for fast iteration | tiny C assert framework (ours) |
| Resource manager | open/read/write/devctl, wrong size, bad magic, bad version, out-of-range, 1000 rapid writes, concurrent readers, SIGTERM, restart | On QNX | `ag_rmtest` binary + ksh script |
| Integration | sensord ↔ safetyd ↔ supervisor ↔ bridge on QNX with the backend | QNX + Mac | Node test runner (`node --test`) |
| Scenario / fault injection | T1 to T14 (+ extras) with an expected state sequence, read from QNX events | QNX + Mac | scenario runner |
| Global invariant | For every logged tick: `auth != 0 ⇒ SR-0 true`, recomputed independently | Mac | runner post-check |
| Simulator | kinematics, ray-cast distances against known geometry, drive watchdog | Mac | `node --test` |
| UI | each control → backend call; OFFLINE/empty states; no console errors | Mac | backend API tests + browser console check |
| Regression | the full suite after each fix | both | `scripts/run_tests.sh` |
| Security | input limits, buffer sizes, `-Wall -Wextra -Werror`, `-fstack-protector-strong`, loopback binding, `npm audit`, secret scan before publishing | both | review checklist |
| Clean build | fresh clone → build.sh → deploy → tests | both | logged |

**Reporting:** `tests/reports/<suite>.md` + `.json`, one row per test: ID, description, preconditions, steps, expected, actual, PASS/FAIL/NOT RUN, log path. Results are never edited by hand.
