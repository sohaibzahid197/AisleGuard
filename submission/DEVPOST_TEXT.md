# AisleGuard — Devpost text (draft; you submit it yourself)

**Category:** Robotics & Medical

**Tagline:** Every movement has a safety boundary. Every failure has a controlled response.

## Inspiration
Warehouse robots share aisles with people. When a sensor dies, a process crashes or the network hiccups, the one thing that must not happen is motion nobody authorised. We wanted to show how a real-time OS can keep that guarantee when individual parts fail.

## What it does
AisleGuard is a safety controller for a simulated warehouse robot. The decisions run on **QNX 8.0**:
- **ag_sensor** is a resource manager that publishes the LiDAR and encoder frames at `/dev/robot_sensors`.
- **ag_safety** is a FIFO-priority controller on a 50 ms pulse timer. It validates every frame and computes the stopping envelope, and it alone authorises motion through a state machine:
  - READY, MOVING, SLOWDOWN and PROTECTIVE_STOP
  - SENSOR_FAULT, then RECOVERY_PENDING and RECOVERY_VALIDATION
  - LOCKOUT
  - EMERGENCY_STOP
- **ag_supervisor** spawns and watches every process. It restarts a crashed driver, but a restart never restores motion: QNX requires 20 consecutive valid frames plus an operator ACK. After four failures in 60 s it latches LOCKOUT, which is persisted to disk and survives a supervisor restart.
- **ag_gateway** is the only networked process. It authenticates the host bridge with a mutual HMAC-SHA-256 challenge-response and relays only allowlisted commands.

A Mac-side simulator, the plant, sends only *requests*. The robot moves solely on fresh QNX authorisation; stale authorisation makes the drive watchdog brake. A React command centre shows live state, fault injection labelled SIMULATED, incident replay and an audit log. An optional local LLM (Ollama) writes **advisory** incident explanations. It has no path to the controls, and its text can be wrong.

## How we built it
C11 on QNX SDP 8.0 (qcc, x86_64), running in the QNX 8.0 QEMU VM. Each QNX mechanism has a specific job:

| QNX mechanism | Where | What it does |
|---|---|---|
| `resmgr_attach` / `iofunc` | `qnx/sensor/ag_sensor.c` | The sensor device |
| `name_attach`, `MsgReceive` / `MsgReply` | `qnx/safety/ag_safety.c` | The controller service |
| Pulses and timers | `ag_safety.c` | The 50 ms control loop |
| `posix_spawn` + child-exit pulses | `qnx/supervisor/ag_supervisor.c` | Supervision and restarts |
| `ConnectClientInfo`, `MsgInfo` + `/proc` (`DCMD_PROC_INFO`) | `ag_safety.c`, `ag_supervisor.c` | Only the processes the supervisor started can report status or command motion; E-stop stays open to everyone |
| `pthread` priorities | `ag_safety.c` | A low-priority log-writer thread keeps file I/O out of the control thread |

Host side: Node.js 24 (TypeScript run directly by node) for the bridge and plant, React + Vite for the dashboard.

## Challenges
- Making every failure fail closed. Examples:
  - a silent supervisor
  - a frozen LiDAR picture
  - a frame backlog in transport
  - a capture clock that goes backwards
  - a latch file that cannot be read
  - a spoofed pulse
  - an impostor bridge

  Each of these has a test that runs **on QNX**.
- Limiting speed to what the beam spacing can actually protect. The configured 1.0 m/s is clamped to about 0.70 m/s for objects 0.30 m wide or wider.

## Accomplishments
- Every safety decision is made on QNX 8.0, and every fault in the demo is a real fault on QNX: the LiDAR driver process is really killed, and the supervisor really restarts it.
- Our own test suites run on the QNX 8.0 VM and the Mac in repeated clean build-deploy-test cycles. Each cycle runs 128 automated checks:
  - 53 unit tests compiled with qcc and run on QNX
  - 18 resource-manager tests and 9 process, persistence and local-trust tests on QNX
  - 2 tests where the real QNX gateway refuses an impostor host
  - 30 host tests
  - 16 live scenarios against the running QNX system
- We clicked every dashboard control in a browser against the live system and checked each response against the state QNX reported.
- Raw outputs are in `tests/reports/runs/`, summarised in `FINAL_TEST_RESULTS.md`, including the failures we hit and fixed.

## Limitations (honest list)
- A demonstrator, **not certified**; the robot, sensors and warehouse are simulated.
- Root on QNX can defeat the local process checks; the host link is authenticated but not encrypted.
- Objects narrower than 0.30 m can fall between LiDAR beams; the supervisor itself is not watched.
- The AI explanation is advisory and can be wrong. Full list: `docs/KNOWN_LIMITATIONS.md`.

## What we learned
A restart is not a recovery. Validation, operator intent and persisted latches matter as much as detection.

## What's next
- Watch the supervisor itself.
- Encrypt the link.
- Run on real hardware with a real LiDAR.
- Pursue a proper safety case. AisleGuard is a demonstrator and is **not certified**.

## Built with
qnx, c, node.js, typescript, react, vite, qemu, ollama

## Links (you fill these in)
- Repository: https://github.com/sohaibzahid197/AisleGuard
- Video (under 3 min, YouTube): <URL after you upload>
