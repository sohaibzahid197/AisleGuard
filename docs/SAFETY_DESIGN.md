# Safety design

> Engineering demonstrator, not a certified safety system. Every value below is a **demonstration
> parameter** taken from `core_default_cfg()` in `qnx/safety/safety_core.c` and
> `qnx/config/aisleguard.conf`. None is a validated safety limit.

## Principles

1. **Single authority.** Only `ag_safety` (via `safety_core.c`) computes an authorisation. The gateway,
   the Mac backend, the dashboard and the AI analyst cannot produce one.
2. **Default deny.** Every `core_step()` starts with `auth_v = auth_w = 0`; only `motion_eval()` can grant
   motion, and only in READY/MOVING/SLOWDOWN/PROTECTIVE_STOP with trusted sensors. Unknown surroundings
   (`sensor_ok == 0`) are treated as an obstacle at distance 0.
3. **Restart is not recovery.** A restarted sensor or controller never resumes motion by itself:
   new valid frames must be counted and an operator must ACK.
4. **Pure, testable core.** `safety_core.c` has no I/O and no clocks; time and inputs are passed in,
   so the same code runs in the controller and in the on-target unit tests.

## Parameters

| Parameter | Default | Configurable in `aisleguard.conf` (accepted range) |
|---|---|---|
| `margin` (protective clearance at standstill) | 0.50 m | yes (0.1, 3) |
| `warn_extra` (warning band beyond stopping distance) | 1.00 m | yes [0, 5) |
| `v_max` | 1.00 m/s configured; clamped at start to the beam-resolution limit (about 0.70 m/s) | yes (0, 2] |
| `v_slow` (cap in warning band) | 0.35 m/s, never above the effective `v_max` | yes (0, 1] |
| `min_obj_w` (smallest object the beam pattern must catch) | 0.30 m | no |
| `extra_lat` (extra latency allowance added to `t_react` in the resolution limit) | 0.10 s | no |
| `t_react` | 0.15 s | no |
| `a_brake` | 1.50 m/s² | no |
| `hyst` (extra clearance to leave PROTECTIVE_STOP) | 0.20 m | no |
| `w_max` | 1.20 rad/s | no |
| `robot_radius` | 0.35 m | yes (0.1, 1.5) |
| `corridor_half` (half-width of travel corridor) | 0.50 m | yes (0.2, 2) |
| `stale_ms` | 300 ms | yes [100, 2000] |
| `cmd_timeout_ms` | 300 ms | no |
| `n_valid` (new valid frames for recovery) | 20 | yes [5, 200] |
| `clear_ticks` (clear frames to leave PROTECTIVE_STOP) | 10 | no |
| `frozen_frames` (LiDAR/encoder disagreement) | 8 | no |
| `enc_frames` (encoder/authorisation mismatch) | 14 | no |
| Control tick | 50 ms | no (`TICK_NS` in `ag_safety.c`) |

**Beam-resolution clamp** (`core_v_resolution`): with 15 beams 12.9° apart, an object at least `min_obj_w`
wide is certainly hit by some beam only within a certain range. `v_max` is lowered at start to the highest
speed whose margin + reaction (incl. `extra_lat`) + braking distance fits inside that range, and `v_slow`
is capped at the result. Narrower objects can still be missed (see [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md)).

The file is read once at start-up; out-of-range or unknown keys are ignored with a message.
There is no runtime path to change parameters. They are reported read-only in every status reply.

## Sensor trust (`eval_sensor`)

Checked in order; the first failure becomes `sensor_reason`:

| Reason | Condition |
|---|---|
| `SENSOR_LOST` | supervisor reports `SENSOR_UP` cleared, or `devctl` to the driver fails |
| `NO_DATA` | driver has never received a frame |
| `SEQ_ERROR` | driver sequence went backwards (same driver pid), or the host capture clock (`plant_seq`) went backwards; sticky until a newer frame or a driver restart (U4B) |
| `STALE` | snapshot age (QNX `CLOCK_MONOTONIC` receive time to now) > `stale_ms`, or transport lag grew by more than `stale_ms` (see below) |
| `INVALID` | any range not finite or outside [0.05, 8.0] m, wheel speed not finite or > 3.0 m/s, or driver flagged `AG_H_INVALID` |
| `LIDAR_FROZEN` | ≥ 8 consecutive new frames with bit-identical LiDAR while encoders report > 0.10 m/s |
| `ENCODER_MISMATCH` | ≥ 14 consecutive new frames where authorised v > 0.20 but encoders < 0.02, or authorised v < 0.01 but encoders > 0.30 m/s |

**Transport lag.** The host stamps each frame's `plant_seq` from a 50 ms capture clock. QNX tracks arrival
minus capture time over a two-bucket sliding minimum (10–20 s); growth beyond `stale_ms` above that minimum
is `STALE`, so a backlog of queued frames is caught (U47). A forward jump of more than 200 frames or a driver
restart re-arms the window (U49). A delay already present when the window starts cannot be seen (U48).

A new driver pid starts a new sequence stream. A frame counts as "new" only when the driver sequence
advances, so cached snapshots never count toward recovery.

## Envelope

- Beam `i` of 15 covers −90°..+90° (beam 7 straight ahead).
- **Travel corridor:** each hit is projected into robot coordinates; only hits with lateral offset
  ≤ `corridor_half` count, at their forward distance from the robot front. `dmin` is the minimum.
- `stop_dist(v) = margin + v·t_react + v²/(2·a_brake)` evaluated at the measured encoder speed.
- `warn_dist = stop_dist(max(v_req, v_now)) + warn_extra`.
- `v_cap(d)` = largest speed whose stopping distance fits in `d` (0 if `d ≤ margin`).

## Decision (`motion_eval`)

1. A request is fresh if it is ≤ `cmd_timeout_ms` old; otherwise v = w = 0.
2. Negative v is **denied entirely** (`REVERSE_DENIED`: no rear coverage). v is clamped to `v_max`,
   w to ±`w_max`. Non-finite values become 0.
3. **Protective** if bumper, `dmin < margin` or `dmin < stop_dist` → PROTECTIVE_STOP, authorisation 0.
   Leaving it needs `clear_ticks` consecutive new frames with `dmin ≥ margin + hyst` and measured speed
   < 0.05 m/s.
4. Stale request → READY, `CMD_TIMEOUT`.
5. `dmin < warn_dist` → SLOWDOWN: `v = min(v_req, v_cap, v_slow)`, `w = w_req / 2`.
6. Otherwise MOVING: `v = min(v_req, v_cap)`, `w = w_req`.
7. No request → READY, `NO_COMMAND`.

## Latches and priorities (highest first)

1. SHUTDOWN (SIGTERM): motion denied permanently for this instance.
2. EMERGENCY_STOP: latched by `E` (open to every local process); only `R` (reset, gateway only) clears the
   latch, then re-validation + ACK.
3. LOCKOUT: while the supervisor reports `LOCKOUT`. Clearing it (operator `L`, gateway only) leads to
   RECOVERY_PENDING.
4. Sensor fault in any motion state → SENSOR_FAULT.

**Persistence.** The E-stop latch (`/data/aisleguard/estop.latched`) and the LOCKOUT latch
(`/data/aisleguard/lockout.latched`) are written with `fsync` of the file and the directory. On start, a
latch file that exists, or that cannot be checked (`stat` error other than `ENOENT`), counts as latched
(fail closed). The in-memory latch is set before the disk write, so stopping is never delayed by disk I/O;
a failed write is logged. A reset clears the disk latch first; if that fails the reset is refused and the
latch stays (R19–R22, R27, T15).

## SR-0 invariant

`core_invariant_ok()` re-checks, independently of the decision code, that any non-zero authorisation
implies: state MOVING or SLOWDOWN; sensors OK; no E-stop; no LOCKOUT; sensor up; data age ≤ `stale_ms`;
no bumper; `0 ≤ auth_v ≤ v_max`; `auth_v ≤ v_cap(dmin)`; `dmin ≥ margin`; SLOWDOWN ⇒ `auth_v ≤ v_slow`;
`auth_v ≤ req_v`. Unit test U90 exercises it over randomised steps; the live suite samples related
invariants on the running system (see [TESTING.md](TESTING.md)).

## Supervisor policy (`ag_supervisor.c`)

- Sensor failure = exit or failed restart. Failures are counted in a 60 s window.
- Backoff before restart: 1 s, 2 s, 4 s for failure 1, 2, 3 in the window.
- More than 3 failures in the window → LOCKOUT: no further sensor restarts until an operator
  `LOCKOUT_RESET`, which clears the count, restarts the sensor and still requires validation + ACK.
- Controller or gateway exit: restart after 1 s (retry after 2 s if spawn fails).
- Controller heartbeat watchdog: 1.5 s → SIGKILL + restart. Heartbeat pulses count only from the spawned
  controller; the controller accepts `SUPSTATE` only from its parent (`ConnectClientInfo`, R23).
- LOCKOUT is persisted and restored after a supervisor restart (R19–R21). The supervisor itself is not
  supervised.

## Host-side drive watchdog

The simulated drive (`app.ts`) uses an authorisation only if it is ≤ 300 ms old (`AUTH_MAX_AGE_MS`),
the link is up and no simulated outage is active. Otherwise it gets no command and decelerates at
2.5 m/s². This models a motor drive whose command stream stops; it is plant behaviour, not a safety
decision. A fault, E-stop, LOCKOUT or recovery state also ends the autopilot patrol (`HALT_PATROL`), so after
an ACK the robot is READY and stationary (T17).

## Events

Every state change, ACK, E-stop, reset, supervisor notice, denied move (edge-triggered) and validation
counter reset is an event with id, QNX `CLOCK_REALTIME` timestamp, from/to state, reason, `dmin`,
authorisation, encoder speed, sensor seq/reason, supervisor bits and validation count. Events live in a
512-entry ring. They are appended to `/data/aisleguard/events.log` (rotated to `events.log.1` at 1 MB) by a
separate detached log-writer thread (SCHED_RR priority 10, bounded queue of 256, drops counted and logged),
not by the SCHED_FIFO control thread (R25).
