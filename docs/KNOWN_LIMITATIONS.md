# Known limitations

## Scope

- **Not a certified safety system.** No hazard analysis, safety case or standard compliance. All
  thresholds are demonstration parameters. QNX 8.0 general-purpose OS is used, not QNX OS for Safety.
- **Simulation only.** The robot, LiDAR, encoders, bumper and warehouse are simulated on the Mac.
  No real hardware driver exists.
- **Single VM, no hardware.** QNX runs in one QEMU x86_64 VM. Timing values are parameters of this code,
  not measurements of QNX.

## Safety logic

- Forward travel corridor only: reverse motion is always denied (no rear sensing). Turning-in-place and
  lateral clearance are not modelled.
- **Beam resolution.** 15-beam planar LiDAR (12.9° apart). `v_max` is clamped at start to the speed at which
  an object ≥ 0.30 m wide is guaranteed to be seen in time (about 0.70 m/s with 0.10 s extra latency).
  **Objects narrower than 0.30 m can still be missed between beams**, and nothing above/below the plane is seen.
- Stopping model uses assumed `t_react` (0.15 s) and `a_brake` (1.5 m/s²), not measured values.
- Disagreement detection is heuristic: bit-identical LiDAR frames while moving (8 frames) and
  encoder vs authorised motion (14 frames).
- **Encoder mismatch needs motion.** Once stopped, wheel speed and authorisation are both zero, so a
  stuck-at-zero encoder is not detectable at standstill: the controller can reach RECOVERY_VALIDATION while
  the simulated fault is still active. It is detected again within ~14 frames of motion being authorised, so
  the robot stops again; an operator could ACK once before the fault re-appears.
- **Transport lag window.** QNX compares frame arrival with the host capture clock over a 10–20 s sliding
  minimum and flags growth beyond `stale_ms`. A delay that is already present when the window starts (or
  re-arms after a driver restart or a forward jump > 200 frames) cannot be seen.
- `cmd_timeout_ms`, `t_react`, `a_brake`, `hyst`, `w_max`, `clear_ticks`, `frozen_frames`, `enc_frames`
  are compile-time defaults, not configurable.
- A single controller instance; no redundancy or diverse second channel.

## Platform and process

- **Root on QNX can defeat local trust.** The controller and supervisor only accept commands from the
  supervised gateway, but any root process can still kill or `ptrace` processes, replace binaries, open
  `/dev/robot_sensors` or write the latch files.
- **`/dev/robot_sensors` write path is not sender-restricted.** Any local process able to open the device
  (mode 0660, root) can write frames.
- **The supervisor itself is not restarted.** If `ag_supervisor` dies, motion is denied at once (its state notices stop) and
  the controller exits after 2 s without supervisor notices (test R28), so the robot stays stopped until an operator
  restarts the stack. Supervision by `procnto`/init (or `slm`) would be the next step.
- **Demo test hooks.** `scripts/qnx_start.sh` passes `-T` by default so crash scenarios can be shown
  (`--no-test-hooks` disables them).
- Custom supervisor instead of QNX `slm`. One robot, one gateway connection.
- Event log on QNX is a text file rotated to `events.log.1` at 1 MB; in-memory ring of 512 events (64 for
  the supervisor). The log writer can drop events if it falls behind (the drop count is logged).
- `scripts/env.sh` assumes a local layout (container name, SSH key location); override via env.

- **Intermittent supervisor-restart test failure (R24).** In 1 of 6 cycles on 7 Dec 2026 the restarted supervisor
  vanished within 3 s after starting its children (no duplicates). Cause not established; 20 isolated repeats
  and later cycles passed. The shared VM was busy with another project's tests at the time. R24 now prints
  diagnostics on failure.

## Host and link

- **Link is not encrypted.** The handshake authenticates both ends, but status and commands are visible to
  anyone who can read loopback/NAT traffic on the Mac. No replay protection beyond per-connection nonces and
  strictly increasing command ids. The key is a plain file readable by root on both machines.
- No authentication on the local HTTP API (see [SECURITY_REVIEW.md](SECURITY_REVIEW.md)).
- Incidents and events are kept in memory (last 5000 events, 200 incidents) plus a JSONL log per run.
- **The AI analyst can be wrong.** It is advisory only. Its explanations can contain factual errors; one
  observed run stated that the supervisor killed the sensor, when the sensor was killed and the supervisor
  detected it. The deterministic incident summary is the reference.

- **Host audit trail can miss events during an outage.** QNX's own `events.log` is complete. When messages are
  lost in transit without a TCP reconnect (the dashboard's simulated "Comm loss" does exactly this), the host
  copy misses those events. Since the pre-submission audit the host inserts an explicit `AUDIT_GAP` entry naming
  the missing QNX event ids (H10); the missing events themselves are not fetched back. A real TCP reconnect
  replays history and fills the gap.
- **Frozen-LiDAR and encoder faults need motion.** Both checks compare against movement, so the
  `freeze_lidar` and `encoder_zero` fault modes are only detected while the robot is moving (verified in the
  browser: LIDAR_FROZEN and ENCODER_MISMATCH while patrolling; neither at standstill).

## Resolved in final audit

- Dashboard build script added (`scripts/build_dashboard.sh`).
- Frame backlog / transport lag now detected from the host capture clock (U47, U48, U49, U4B).
- Beam gaps at full speed: `v_max` clamped to the beam-resolution limit (U45, U46, T16).
- Pulse and message sender checks on QNX (R22, R23, R26).
- LOCKOUT persisted across supervisor restart (R19, R20, R21); E-stop restored after full restart (R27).
- Event logging moved out of the control thread to a separate RR10 writer thread (R25).
- First local connection is no longer trusted as the gateway: mutual HMAC link authentication (H40–H46,
  G01–G02, U4A).
- Silent gaps in the host audit trail after a link outage are now marked `AUDIT_GAP` (H10; pre-submission audit).
