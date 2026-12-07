# Implementation roadmap (7 to 15 Dec 2026)

Each day ends with a gate. If a gate fails, the next optional item is cut, never a mandatory one.

| Day | Date | Work | Gate (evidence) |
|---|---|---|---|
| 0 | Sun 7 Dec | Phase 0 research + plans (done) → **owner approval** | approval |
| 1 | Mon 8 Dec | Repo skeleton, `ag_proto.h`, build/deploy scripts (tar → container → scp), `ag_sensord` resmgr with read/write/devctl, test client | `/dev/robot_sensors` works on QNX; rm tests pass |
| 2 | Tue 9 Dec | `safety_core.c` (validation, envelope, state machine), unit tests running **on QNX**, `ag_safetyd` service + tick | unit_qnx all pass |
| 3 | Wed 10 Dec | `ag_supervisor` (spawn, waitpid, backoff, budget, pulses), `ag_bridge` (TCP, NDJSON), backend link server + CLI | kill/restart on QNX; Mac sees live status |
| 4 | Thu 11 Dec | Plant simulator + scenario engine; T1 to T14 runner against real QNX; event log + global SR-0 checker | scenario report generated |
| 5 | Fri 12 Dec | Command Center UI (map, panels, fault panel, replay) | all buttons work; OFFLINE handling |
| 6 | Sat 13 Dec | Polish UI, AI analyst (O1) if green, README, docs, QNX mapping, clean-build test, security review, screenshots | clean_build pass; docs complete |
| 7 | Sun 14 Dec | Record + edit video (< 3:00), Devpost text, final checklist → **owner approval to publish & submit** | submitted |
| buffer | Mon 15 Dec | until 14:00 ET (24:00 PKT): fixes only | - |

Order of cutting if late: O3 codelab → O2 secpol → O1 AI (deterministic summary stays) → replay animation polish → moving-obstacle scenario.
