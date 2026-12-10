# Functional requirements

## FR-S: Sensor resource manager (`ag_sensord`, QNX)
- FR-S1 Registers `/dev/robot_sensors` with `resmgr_attach`.
- FR-S2 `write()` accepts one `ag_sensor_frame` (binary, versioned header, fixed size). Wrong size or version → `EINVAL`. Out-of-range values → frame rejected, `invalid_count++`.
- FR-S3 `read()` returns a human-readable text snapshot (for `cat`).
- FR-S4 `devctl`:
  - `DCMD_AG_GET_SNAPSHOT` → latest frame + QNX receive timestamp + `seq` + health
  - `DCMD_AG_GET_STATS`
  - `DCMD_AG_SET_FAULT` (freeze / corrupt / drop: test-only fault modes)
- FR-S5 Health per sensor: OK, STALE, INVALID or NO_DATA.
- FR-S6 Clean shutdown on SIGTERM. A crash is detectable by the supervisor.

## FR-C: Safety controller (`ag_safetyd`, QNX)
- FR-C1 `name_attach("aisleguard/safety")`. Message types: MOVE_REQ, ACK, ESTOP, RESET, GET_STATUS, GET_EVENTS.
- FR-C2 50 ms tick via a timer pulse. Each tick: snapshot → validate → envelope → state update → event on any change.
- FR-C3 Validation: freshness (age < `stale_ms`, default 300); `seq` increasing; ranges plausible; **LiDAR/encoder agreement** (encoder-integrated travel vs change in the LiDAR forward range on a static scene, within a tolerance).
- FR-C4 Envelope: `stop_dist = margin + v·t_react + v²/(2·a_brake)`; `warn_dist = stop_dist + warn_extra`. Evaluated on the beams inside the direction-of-travel sector.
- FR-C5 Decision: NORMAL / REDUCED (speed cap `v_slow`) / PROTECTIVE_STOP / SENSOR_FAULT / EMERGENCY_STOP, with a `reason_code` and readable reason text.
- FR-C6 MOVE_REQ reply = authorised (v, ω), clamped by the decision. A command older than `cmd_timeout_ms` (default 250) → authorised = 0.
- FR-C7 State machine as in archive/plans/SYSTEM_ARCHITECTURE.md §4.
- FR-C8 Pulses from the supervisor: SENSOR_DOWN, SENSOR_UP. Heartbeat pulse to the supervisor every tick.
- FR-C9 Event log: ring buffer (512 entries) + append to `/data/aisleguard/events.jsonl`. Each event: id, QNX timestamp, type, state before/after, decision, reason, sensor summary, supervisor action.
- FR-C10 Thresholds from `/data/aisleguard/aisleguard.conf`, loaded at start only and reported in status. No runtime remote change.

## FR-V: Supervisor (`ag_supervisor`, QNX)
- FR-V1 `posix_spawn`s sensord, safetyd and bridge. `waitpid` detects exits.
- FR-V2 On a sensord exit: pulse SENSOR_DOWN → restart with backoff 1/2/4 s → pulse SENSOR_UP. At most 3 restarts in 60 s, then LOCKOUT (no more restarts; the controller stays in SENSOR_FAULT).
- FR-V3 On a safetyd exit: restart. The new instance starts in INITIALIZING with motion denied.
- FR-V4 Heartbeat watchdog on the controller (missing for > 1 s → logged, then kill and restart).
- FR-V5 Reports status (children, PIDs, restart counts, lockout) to the controller, which includes it in status.

## FR-B: Bridge (`ag_bridge`, QNX)
- FR-B1 Connects to `10.0.2.2:7600` and reconnects every 1 s if the link drops.
- FR-B2 Mac→QNX: `frame` (written to `/dev/robot_sensors`), `move`, `ack`, `estop`, `reset`, `inject`. QNX→Mac: `status`, `auth`, `event`.
- FR-B3 Strict parsing with length limits. Unknown or malformed messages are dropped and counted.
- FR-B4 Fault-injection commands for sensord are passed on via devctl. A crash injection is done by the supervisor's test hook (`kill` of a child PID on request) and logged.

## FR-P: Plant simulator (Mac, Node/TS)
- FR-P1 2D warehouse (shelves, aisles, a 20 × 12 m floor), a differential-drive robot, and scripted waypoints.
- FR-P2 Ray-cast LiDAR (15 beams, 180°, 8 m), wheel encoders, bumper. Configurable noise.
- FR-P3 Obstacles: static, moving (a "worker" walking across an aisle) and drag-to-place.
- FR-P4 Applies **only** the QNX-authorised velocity. Its drive watchdog brakes to 0 if there is no authorisation for 300 ms (plant behaviour).
- FR-P5 Scenario scripts T1 to T14 (deterministic seeds).

## FR-D: Command Center (React + TS)
- FR-D1 Sections: map, robot overview, state badge, LiDAR polar view, encoders, sensor health, envelope rings, authorisation (requested vs authorised), fault panel, alerts, supervisor, recovery checklist, timeline, test results.
- FR-D2 Every control maps to a real backend action.
- FR-D3 States: loading, QNX OFFLINE (data greyed and marked stale), reconnecting, empty history.
- FR-D4 Incident replay: pick an incident and step or play through the recorded events, re-rendering the map snapshot attached to each event.
- FR-D5 (O1) "Explain incident": deterministic summary always; an LLM narrative when Ollama is reachable, clearly labelled *advisory*.
