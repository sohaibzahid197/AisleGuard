# Architecture feasibility: the 10 questions

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | Can a native QNX resource manager expose the sensor interface? | **Yes** | A probe resmgr registered `/dev/ag_probe` on the VM and served `cat` (environment_audit.md, probe 2). |
| 2 | Can the controller receive sensor data reliably? | **Yes, by design** | Controller calls `devctl(DCMD_AG_GET_SNAPSHOT)` on each 50 ms tick. Each snapshot carries `seq` + monotonic timestamp, so staleness and duplicates are detected. *Verified in Phase 2.* |
| 3 | Can the supervisor detect process failure? | **Yes** | Supervisor is the parent (`posix_spawn`), so `waitpid()` returns on death with the exit status or signal. Backup: controller's `devctl` fails with `EBADF`, so it goes to SENSOR_FAULT on its own. |
| 4 | Can it restart a failed sensor process? | **Yes** | `posix_spawn` again with backoff (1 s, 2 s, 4 s), budget of 3 restarts per 60 s, then latch `SUPERVISOR_LOCKOUT`. |
| 5 | Can QNX execute the actual safety decisions? | **Yes** | All decision code is in `ag_safetyd` (C, on QNX). The Mac plant only integrates velocities that QNX authorised. |
| 6 | Can the Mac simulator exchange data with QNX? | **Yes** | Guest→host TCP to `10.0.2.2` works (probe 1). |
| 7 | Does QEMU networking support it? | **Yes, with no change** | User-mode NAT with outbound connections; nothing new to forward. |
| 8 | Simplest reliable host↔guest method | **One TCP connection, dialled from QNX (`ag_bridge`) to `127.0.0.1:7600` on the Mac, newline-delimited JSON** | Simple, debuggable, works through NAT, reconnects automatically. |
| 9 | Can the dashboard show real QNX data? | **Yes** | Every state, decision, reason and event comes from QNX messages relayed through the bridge. The UI marks data `OFFLINE` when the link is down and never invents a state. |
| 10 | Can mandatory scope be done by 14 Dec? | **Yes, if scope is held** | 7 working days. See IMPLEMENTATION_ROADMAP.md. Stretch items are explicitly cut first. |

## Data flow (one control cycle)
1. **Mac plant** (Node) steps the world at 20 Hz: robot pose, obstacles, ray-cast LiDAR (e.g. 15 beams over 180°), wheel encoder ticks, bumper. It sends a `sensor_frame` to QNX.
2. **ag_bridge** (QNX) `write()`s the frame into `/dev/robot_sensors`. **ag_sensord** validates the ranges, stamps the QNX receive time, increments its own `seq` and keeps the latest frame plus health.
3. The **ag_safetyd** tick pulse fires (50 ms) and it reads the snapshot via `devctl`. It runs validation → envelope → state machine. The result is `authorized_velocity` (v, ω), `state`, `zone` and `reason_code`.
4. The operator or autopilot **move request** comes from the Mac → bridge → `MsgSend(aisleguard/safety, MOVE_REQ)` → reply with the authorised command (clamped or zero).
5. The bridge streams `{state, authorized, reason, events}` back to the Mac. The plant **applies only the authorised velocity**. If no fresh authorisation arrives within 250 ms, the plant's *drive watchdog* coasts to zero. This mirrors a real motor drive's own watchdog and is documented as plant behaviour, not a safety decision.

## Fault paths
- **Sensor crash:** supervisor `waitpid` → pulse `SENSOR_DOWN` → controller latches SENSOR_FAULT (it would also detect this itself via devctl error or staleness). Restart → `SENSOR_UP` → RECOVERY_PENDING. N valid consecutive frames → RECOVERY_VALIDATION, then operator ACK → READY.
- **Link loss (Mac↔QNX):** frames stop → staleness → PROTECTIVE_STOP/SENSOR_FAULT. Move requests stop → the command watchdog zeroes authorisation.
- **Controller crash:** supervisor restarts it and it boots in INITIALIZING → IDLE with motion denied until validation and ACK. The bridge gets `ESRCH`/`EBADF` on `MsgSend` and reports the controller offline, and the plant stops through its drive watchdog.
- **E-stop:** a dedicated `MsgSend` E_STOP from the UI. It latches EMERGENCY_STOP and needs RESET + ACK with valid sensors.
