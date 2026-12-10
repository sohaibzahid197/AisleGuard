# AisleGuard — Devpost text (draft; you submit it yourself)

**Category:** Robotics & Medical

**Tagline:** A restart is not a recovery. A QNX 8.0 safety controller that keeps warehouse robots still until failed software has proved itself again.

## The one idea
Most fault-tolerant demos stop at "the process crashed and was restarted". AisleGuard treats that as the dangerous moment: a freshly restarted LiDAR driver is an *untrusted* driver. On QNX, motion stays denied until the new driver delivers 20 fresh, valid frames **and** an operator acknowledges. Even then the robot does not drive off on its own. A driver that keeps failing (4 times in 60 s) is locked out. The lockout is written to disk, so a supervisor restart cannot lift it; only an explicit operator reset can.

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
- **ag_supervisor** spawns and watches the other three processes. It restarts a crashed driver, but a restart never restores motion: QNX requires 20 consecutive valid frames plus an operator ACK. After four sensor failures (crashes or failed restarts) within 60 s it latches LOCKOUT, which is persisted to disk and survives a supervisor restart.
- **ag_gateway** is the only networked process. It authenticates the host bridge with a mutual HMAC-SHA-256 challenge-response and relays only allowlisted commands.

The Mac-side simulator (the plant) only sends *requests*. The robot moves solely on fresh QNX authorisation; stale authorisation makes the drive watchdog brake. A React command centre shows live state, fault injection labelled SIMULATED, incident replay and an audit log. An optional local LLM (Ollama) writes **advisory** incident explanations. It has no path to the controls, and its text can be wrong.

## How we built it
C11 on QNX SDP 8.0 (qcc, x86_64), running in the QNX 8.0 QEMU VM. Each QNX mechanism has a specific job:

| QNX mechanism | Where | What it does |
|---|---|---|
| `resmgr_attach` / `iofunc` | `qnx/sensor/ag_sensor.c` | The sensor device |
| `name_attach`, `MsgReceive` / `MsgReply` | `qnx/safety/ag_safety.c` | The controller service |
| Pulses and timers | `ag_safety.c` | The 50 ms control loop |
| `posix_spawn` + child-exit pulses | `qnx/supervisor/ag_supervisor.c` | Supervision and restarts |
| `ConnectClientInfo`, `MsgInfo` + `/proc` (`DCMD_PROC_INFO`) | `ag_safety.c`, `ag_supervisor.c` | Motion, ACK and RESET are accepted only from the gateway the supervisor spawned, and supervisor-state pulses only from the real supervisor; E-stop and status reads stay open to every local process |
| `pthread` priorities | `ag_safety.c` | A low-priority log-writer thread keeps file I/O out of the control thread |

Host side: Node.js 24 (TypeScript run directly by node) for the bridge and plant, React + Vite for the dashboard.

## Challenges we ran into
- Making every failure fail closed. Examples:
  - a silent supervisor
  - a frozen LiDAR picture
  - a frame backlog in transport
  - a capture clock that goes backwards
  - a latch file that cannot be read
  - a spoofed pulse
  - an impostor bridge

  Each of these has an automated test that runs on the QNX target (the impostor-bridge test uses the real QNX gateway with a Mac-side impostor).
- Testing our priority design, not just describing it: an automated pass/fail test (R29) runs lower-priority load on every CPU and checks that AisleGuard's controller still denies motion and that a killed sensor driver is still restarted. This is a functional test of our application, not a QNX benchmark, and no timing figures are published.
- Finding our own bug: the controller was meant to stop itself if its supervisor disappeared, but the parent check never fired on QNX 8.0. Motion stayed denied, so it still failed safe, but we added a second trigger (silence from the supervisor) and an on-target test (R28).
- Limiting speed to what the beam spacing can actually protect. The configured 1.0 m/s is clamped to about 0.70 m/s for objects 0.30 m wide or wider.

## Accomplishments that we're proud of
- Every safety decision is made on QNX 8.0, and the key fault is real: the LiDAR driver process is really killed on QNX, and the supervisor really restarts it. Other faults (bad frames, link loss) are injected by the test tools.
- Our own test suites run on the QNX 8.0 VM and the Mac in clean build-deploy-test cycles. The latest cycles ran 130 automated checks each, all passing, 84 of them on the QNX target:
  - 53 unit tests compiled with qcc and run on QNX
  - 18 resource-manager tests and 11 process, persistence, local-trust, lost-supervisor and lower-priority-load tests on QNX
  - 2 tests where the real QNX gateway refuses an impostor host
  - 30 host tests
  - 16 live scenarios against the running QNX system
- We manually clicked every dashboard control in a browser against the live system and compared each response with the state QNX reported (a manual check, not part of the automated count).
- Raw outputs are in `tests/reports/runs/`, summarised in `FINAL_TEST_RESULTS.md`, including the failures we hit and fixed.

## Limitations (honest list)
- A demonstrator, **not certified**; the robot, sensors and warehouse are simulated.
- Root on QNX can defeat the local process checks; the host link is authenticated but not encrypted.
- Objects narrower than 0.30 m can fall between LiDAR beams; the supervisor itself is not restarted (if it dies, motion is denied and the controller exits after 2 s, test R28).
- The AI explanation is advisory and can be wrong. Full list: `docs/KNOWN_LIMITATIONS.md`.

## What we learned
A restart is not a recovery. Validation, operator intent and persisted latches matter as much as detection.

## Why it matters
People and robots increasingly share the same warehouse aisles. The hard part of robot safety is not the happy path but the moments when software fails: a crashed driver, a stale sensor, a dropped link. AisleGuard shows a pattern for those moments that any mobile robot could use: a small, separately supervised safety authority on a real-time OS that owns the right to move, and that never hands it back just because a process came back to life.

## What's next
- Restart the supervisor itself from the OS (procnto/`slm`).
- A real LiDAR driver behind the same `/dev/robot_sensors` interface, and a ROS 2 bridge.
- Work towards the industry safety standards for driverless industrial trucks.
- Encrypt the link.
- Run on real hardware with a real LiDAR.
- A proper safety case. AisleGuard is a demonstrator and is **not certified**.

## Built with
qnx, c, node.js, typescript, react, vite, qemu, ollama

## Links (you fill these in)
- Repository: https://github.com/sohaibzahid197/AisleGuard
- Video (under 3 min, YouTube): https://youtu.be/htidhXj9XJQ
