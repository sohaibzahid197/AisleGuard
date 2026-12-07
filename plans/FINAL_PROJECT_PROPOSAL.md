# AisleGuard: final project proposal (Phase 0)

**AisleGuard: a QNX-powered autonomous robot safety and resilience system.** Category: Robotics & Medical. Bonus target: Best use of QNX-specific technologies.

## 1. Idea and problem
Warehouse AMRs share aisles with people. Scanners stop the robot when something is in their field. The software around them must still decide whether the sensor data can be trusted, contain crashed components, and control when motion may safely resume. AisleGuard is a QNX 8.0-native supervisor that does this for a simulated warehouse robot, and explains every decision. Details: `research/problem_validation.md`.

## 2. Target users
Robotics/controls engineers building on QNX, and safety/test engineers. Operators benefit indirectly.

## 3. Scope
Mandatory M1 to M10, optional O1 to O3, future and excluded items: see `docs/requirements.md`. Thresholds are demo parameters. **Not certified.**

## 4. Competitors
The closest software analogue is the Nav2 Collision Monitor (not certified; no supervised restart or ACK interlock). Hardware analogues are safety scanners (closed). Our contribution: a QNX-native architecture + safe-resume interlock + explainable replay. See `research/competitor_analysis.md`.

## 5. Feasibility (verified today)
- Resmgr built with `qcc` and **run on the QNX VM**.
- QNX → Mac TCP works through QEMU NAT.
- All needed APIs are present in the SDK headers.
- Ollama + llama3.2 are already installed, so nothing needs downloading.

See `research/architecture_feasibility.md` and `research/qnx_technical_feasibility.md`.

## 6. QNX API mapping
| Feature | API |
|---|---|
| Sensor device | resmgr_attach, iofunc_*, io_read, io_write, io_devctl |
| Controller service | name_attach, MsgReceive, MsgReply |
| Tick | timer_create + SIGEV_PULSE |
| Events | MsgSendPulse |
| Supervisor | posix_spawn, waitpid |
| Priorities | SCHED_FIFO |

## 7. Architecture, communication, simulator, dashboard, AI
See `plans/SYSTEM_ARCHITECTURE.md` (diagrams + state machine).

## 8. Tests
See `plans/TEST_STRATEGY.md`. Unit tests run on QNX, T1 to T14, plus a global invariant check.

## 9. Risks
See `docs/risk_register.md`. Top three: deadline (R10), disk (R9), UI slip (R7).

## 10. Deadline
7 working days. The schedule fits when only mandatory scope is built and optional items are cut first (`plans/IMPLEMENTATION_ROADMAP.md`).

## 11. Judging and submission
See `plans/JUDGING_STRATEGY.md`. Publish + submit only after owner approval, target 14 Dec.

## 12. Excluded
3D, real hardware, path planning, cloud, paid APIs, certification claims, QNX benchmarks.

## 13. Alternatives considered (honest)
| | AisleGuard | SafeDose (infusion-pump controller) | mqttfs (MQTT as a filesystem) |
|---|---|---|---|
| Technical potential | High: 4 processes, many QNX primitives | High: same primitives | Medium: one resmgr |
| Originality | Medium-high (interlock + replay) | High (no medical entry seen) | Medium-high |
| Product experience / demo | **Strongest visual**: a robot stopping for a person | Good but abstract (numbers on a pump) | Weak visually |
| Impact story | Strong; QNX robotics push in 2026 | Strong; medical is a core QNX market | Moderate |
| QNX relevance | Very high | Very high | High (resmgr showcase) |
| Solo + deadline | Feasible with discipline | Slightly easier (no 2D sim) | Easiest |
| Risk | UI/sim effort | Medical-claims sensitivity | Lower ceiling for the Grand Prize |

**Challenge to AisleGuard:** SafeDose is ~20% less work and equally QNX-heavy. AisleGuard wins on demo impact and the Design criterion, which judges see in the video. The architecture is the same, so if Day 4 slips badly, the simulator can be simplified to a single aisle without changing the QNX core.

## 14. Go / no-go
**GO for AisleGuard**, with the conditions:
1. Mandatory scope only until Day 5's gate passes.
2. Strict honesty rules (no certification, no QNX timing).
3. The shared QNX environment is reused untouched (tar-streamed builds).
4. Before 13 Dec, the owner confirms which Devpost account submits.
