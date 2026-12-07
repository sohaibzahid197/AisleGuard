# Safety state machine

Source of truth: `core_step()`, `motion_eval()`, `core_ack()`, `core_estop()`, `core_reset()`,
`core_shutdown()` in `qnx/safety/safety_core.c`. Authorisation is non-zero **only** in MOVING and SLOWDOWN.

```mermaid
stateDiagram-v2
  [*] --> INITIALIZING: controller start (BOOT)
  INITIALIZING --> IDLE: first step (VALIDATING)
  IDLE --> RECOVERY_VALIDATION: n_valid new valid frames (VALIDATED)
  RECOVERY_PENDING --> RECOVERY_VALIDATION: n_valid new valid frames (VALIDATED)
  RECOVERY_VALIDATION --> RECOVERY_PENDING: sensors invalid
  RECOVERY_VALIDATION --> READY: operator ACK, sensors valid (ACK_ACCEPTED)
  SENSOR_FAULT --> RECOVERY_PENDING: sensors valid again (VALIDATING)

  state "Motion states (motion_eval)" as MS {
    READY --> MOVING: fresh request, path clear
    READY --> SLOWDOWN: fresh request, obstacle in warning band
    MOVING --> SLOWDOWN: dmin < warn_dist
    SLOWDOWN --> MOVING: dmin >= warn_dist
    MOVING --> READY: no command / CMD_TIMEOUT / REVERSE_DENIED
    SLOWDOWN --> READY: no command / CMD_TIMEOUT / REVERSE_DENIED
    READY --> PROTECTIVE_STOP: bumper / dmin < margin / dmin < stop_dist
    MOVING --> PROTECTIVE_STOP: bumper / dmin < margin / dmin < stop_dist
    SLOWDOWN --> PROTECTIVE_STOP: bumper / dmin < margin / dmin < stop_dist
    PROTECTIVE_STOP --> READY: clear_ticks clear frames, robot stopped
    PROTECTIVE_STOP --> MOVING: clear_ticks clear frames, request fresh
    PROTECTIVE_STOP --> SLOWDOWN: clear_ticks clear frames, warning band
  }
  MS --> SENSOR_FAULT: sensor_reason != OK

  state "any state except SHUTDOWN" as ANY
  ANY --> EMERGENCY_STOP: E-stop latched (ESTOP)
  EMERGENCY_STOP --> RECOVERY_PENDING: RESET (re-validation + ACK required)
  ANY --> LOCKOUT: supervisor LOCKOUT bit (not while E-stop latched)
  LOCKOUT --> RECOVERY_PENDING: operator LOCKOUT reset (LOCKOUT_CLEARED)
  ANY --> SHUTDOWN: SIGTERM (core_shutdown)
  SHUTDOWN --> [*]
```

## Notes on the real transitions

- **Priority per step:** SHUTDOWN (no further change) > E-stop latch > supervisor LOCKOUT >
  per-state logic. With both E-stop and LOCKOUT active, E-stop wins; after RESET the state goes
  through RECOVERY_PENDING and the next step moves to LOCKOUT if the bit is still set (U53).
- **IDLE** is entered only once, from INITIALIZING. It behaves like RECOVERY_PENDING (counting
  valid frames) but invalid data in IDLE does not change the state; it resets the counter and logs
  a `VALIDATION` event.
- **Validation counter** increments only on a *new* frame (driver sequence advanced) with
  `sensor_ok`. Any invalid sample in IDLE/RECOVERY_PENDING resets it to 0.
- **RECOVERY_VALIDATION** means "valid, waiting for operator ACK". There is no separate
  acknowledgement state.
- **ACK** re-runs a step first. It is accepted only in RECOVERY_VALIDATION with `sensor_ok` and
  `valid_count ≥ n_valid`; otherwise an `ACK` event with `ACK_REJECTED_STATE` or
  `ACK_REJECTED_SENSOR` is logged. A successful ACK discards any pending request, so commands from
  before the fault never resume motion.
- **RESET** without a latched E-stop is rejected (`RESET_REJECTED`).
- **MOVE** outside motion states returns `NOT_PERMITTED`; a denied move in a motion state returns
  the state's reason (for example `OBSTACLE_PROTECTIVE`).
- The supervisor's `SENSOR_UP` going low makes `eval_sensor` return `SENSOR_LOST` immediately
  (the step runs on the pulse, not just on the next tick).

## Reason codes

`OK, BOOT, SENSOR_LOST, NO_DATA, STALE, SEQ_ERROR, INVALID, LIDAR_FROZEN, ENCODER_MISMATCH,
OBSTACLE_WARNING, OBSTACLE_PROTECTIVE, INSIDE_STOP_DIST, BUMPER, CLEAR, NO_COMMAND, CMD_TIMEOUT,
REVERSE_DENIED, ESTOP, RESET, LOCKOUT, LOCKOUT_CLEARED, VALIDATING, VALIDATED, ACK_ACCEPTED,
ACK_REJECTED_STATE, ACK_REJECTED_SENSOR, RESET_REJECTED, SENSOR_RESTARTED, NOT_PERMITTED`
(`qnx/common/ag_names.c`; `CLEAR` is defined but not currently emitted).
