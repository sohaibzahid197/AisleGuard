# Robot simulator (Mac)

The warehouse, the robot and all its hardware are **simulated on the Mac** in `host/backend/src/plant.ts`
and driven by `app.ts`. The simulator contains **no safety logic**: it never decides whether motion is
allowed. Those decisions are made on QNX.

## World

- Floor 24 × 14 m with walls; six shelf racks (8 × 1.2 m) forming two long aisles and a cross aisle.
- Patrol route: a loop (2, 4.9) → (22, 4.9) → (22, 9.1) → (2, 9.1).
- Obstacles are circles (`person`, `pallet`, `box`), static or moving; a crossing worker walks at 0.9 m/s
  and stops after crossing.

## Robot

- Differential drive, body radius 0.35 m, wheel base 0.5 m.
- Acceleration 1.0 m/s², drive braking 2.5 m/s², angular rate change 3.0 rad/s².
- Collision with a wall, shelf or obstacle sets the **bumper** and stops the robot.

## Sensors

- **LiDAR:** 15 beams over 180° (−90° to +90°, beam 7 ahead), range 0.05–8.0 m, measured from the body
  edge, ray-cast against walls, shelves and obstacles, plus ±5 mm deterministic pseudo-noise so frames
  are never bit-identical.
- **Encoders:** left/right wheel speeds derived from the actual v and w.
- **Bumper:** contact flag.

## Loop (`app.ts`)

- 20 Hz: step physics with the current drive command, scan, read encoders, send an `F` frame with a
  monotonic sequence (derived from wall-clock time in 50 ms units, so it keeps increasing across
  backend restarts).
- 10 Hz: if the autopilot or a manual request is active, send an `M` movement **request**.
- The autopilot (pure-pursuit style, cruise 0.6 m/s by default, range 0.1–1.0) only produces requests. QNX clamps
  every request to its configured `v_max` (itself limited at start to the beam-resolution speed, about 0.70 m/s).
- A fault, E-stop, LOCKOUT or recovery state (`HALT_PATROL` in `app.ts`: SENSOR_FAULT, EMERGENCY_STOP, LOCKOUT,
  RECOVERY_PENDING, RECOVERY_VALIDATION, INITIALIZING, IDLE, SHUTDOWN) ends the patrol. After the operator ACK
  the robot is READY and stationary; the patrol must be started again (live test T17).

## Authority rule

The drive command is the latest authorisation received from QNX (status or move reply):

| Condition | Drive command |
|---|---|
| Link down, simulated outage, no authorisation yet, or controller reported unreachable | none → watchdog braking |
| Authorisation older than 300 ms | none → watchdog braking |
| QNX state not MOVING/SLOWDOWN | v = w = 0 |
| Otherwise | QNX `auth_v`, `auth_w` |

Older out-of-order decisions (lower controller tick) are ignored unless the current one is > 200 ms old
(e.g. after a controller restart resets its tick).

## Operator / test actions (`actions.ts`)

| Group | Actions |
|---|---|
| drive | `autopilot_start {cruise}`, `autopilot_stop`, `request_move {v, w, duration_ms}`, `reset_robot` |
| world | `obstacle_ahead {distance, kind}`, `obstacle_at {x, y}`, `worker_crossing {distance}`, `remove_obstacle {id}`, `clear_obstacles` |
| operator | `ack`, `estop`, `reset_estop`, `lockout_reset` |
| fault (simulated) | `fault_mode {mode: none/stall/corrupt/freeze_lidar/encoder_zero}`, `crash {child}`, `fail_next_restart`, `repeated_crash {count}`, `comm_loss {duration_ms}`, `drop_link` |

`comm_loss` blackholes the host side of the link (no frames, no requests, incoming messages ignored).
`drop_link` closes the TCP connection; the gateway reconnects.
