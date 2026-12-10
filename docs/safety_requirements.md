# Safety requirements (demonstration design rules, not a certified safety case)

**SR-0 (master invariant):** No non-zero movement is authorised unless **all** of the following pass on the current tick:
- the sensor snapshot is fresh;
- `seq` is advancing;
- the data is plausible;
- LiDAR and encoders agree;
- the envelope is clear for the requested speed;
- the state is READY, MOVING or SLOWDOWN;
- no latch is active (E-stop, fault, lockout);
- the command is fresh.

| ID | Requirement |
|---|---|
| SR-1 | Default deny: on start-up, on any error path and on any unknown input, authorised velocity = 0. |
| SR-2 | Sensor stale (> `stale_ms`) or `seq` not advancing → SENSOR_FAULT, motion denied. |
| SR-3 | Obstacle in the warning zone → speed capped at `v_slow` (SLOWDOWN). |
| SR-4 | Obstacle in the protective zone → PROTECTIVE_STOP, motion denied. Leaving it requires the obstacle to be clear for `clear_ticks` consecutive ticks (hysteresis). |
| SR-5 | LiDAR/encoder disagreement beyond tolerance for `n` ticks → SENSOR_FAULT. |
| SR-6 | Sensor process lost → SENSOR_FAULT. Restart → RECOVERY_PENDING, **never** directly to READY. |
| SR-7 | RECOVERY_PENDING → RECOVERY_VALIDATION only after `n_valid` consecutive valid frames (default 20 ≈ 1 s). Any invalid frame resets the count. |
| SR-8 | RECOVERY_VALIDATION → READY only on operator ACK **and** all SR-0 conditions still holding at ACK time. |
| SR-9 | E-stop latches EMERGENCY_STOP. Leaving it requires RESET then ACK with valid sensors. |
| SR-10 | Controller restart → INITIALIZING → IDLE. Motion needs validation + ACK. |
| SR-11 | Restart budget exceeded → LOCKOUT. Manual intervention only (documented command). |
| SR-12 | AI analyst has no path to send MOVE/ACK/RESET. It is a separate read-only module on the Mac with no QNX connection. |
| SR-13 | The plant must not move without a fresh authorisation (drive watchdog, 300 ms). |
| SR-14 | Every state change and every denial writes an event with a reason. |
| SR-15 | Thresholds are read-only at runtime and shown in the UI as "demo parameters". |
