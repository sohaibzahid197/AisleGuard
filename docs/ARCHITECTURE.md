# Architecture

AisleGuard is split between two machines with a hard rule: **the Mac simulates the world, QNX decides.**

| Side | Runs | Owns |
|---|---|---|
| Mac (host) | `host/backend` (Node 24), `host/dashboard`, optional Ollama | Simulated warehouse, robot physics, LiDAR/encoder/bumper simulation, operator UI, event history, incident summaries |
| QNX 8.0 x86_64 (QEMU) | `ag_supervisor`, `ag_sensor`, `ag_safety`, `ag_gateway`, `ag_ctl` | Sensor boundary, sensor trust, envelope, state machine, motion authorisation, restart policy, event log |

## QNX processes

| Process | Scheduling (set in code) | Role |
|---|---|---|
| `ag_supervisor` | SCHED_FIFO 20 | Spawns and restarts the other three; restart budget; LOCKOUT; controller heartbeat watchdog; test hooks (only with `-T`) |
| `ag_safety` | SCHED_FIFO 18 | Safety controller. The only process that computes an authorisation. Service name `aisleguard/safety` |
| `ag_sensor` | SCHED_FIFO 16 | Resource manager at `/dev/robot_sensors`; frame structure checks, duplicate rejection, plausibility flag, simulated fault modes |
| `ag_gateway` | SCHED_RR 10 | Only network-facing process. Dials the Mac, parses commands strictly, forwards them; streams status/events as JSON. No safety logic |
| `ag_ctl` | (CLI) | On-target operator/debug client using message passing directly |

Priorities are demonstration settings; no timing results are claimed.

## Data flow (one control cycle)

1. The Mac plant (20 Hz) ray-casts the LiDAR, reads encoders and bumper, and sends an `F` line.
2. `ag_gateway` parses it and `write()`s a binary `ag_frame_t` to `/dev/robot_sensors`.
3. `ag_sensor` checks magic/version/size, rejects duplicates, applies any simulated fault, stamps
   `CLOCK_MONOTONIC`, flags implausible data, and publishes a snapshot.
4. Every 50 ms a timer pulse wakes `ag_safety`, which reads the snapshot with `devctl(AG_DCMD_GET_SNAPSHOT)`
   and runs `core_step()`: sensor trust, geometry, state machine, authorisation.
5. Movement requests (`M` lines, every 100 ms while the autopilot or a manual request is active) are
   forwarded with `MsgSend(AG_MSG_MOVE)`; the reply carries the authorised `(v, w)`.
6. The gateway polls `AG_MSG_STATUS` every 100 ms and the supervisor every 500 ms and emits JSON lines.
7. The Mac applies the latest authorisation to the simulated drive. Older than 300 ms, link down,
   or controller unreachable: no drive command, the simulated drive brakes.

## Supervisor <-> controller

- `ag_supervisor` sends a level-triggered pulse `AG_PULSE_SUPSTATE` with bits `SENSOR_UP`, `LOCKOUT`,
  `SAFETY_UP`, `GATEWAY_UP` every 250 ms and on each change (sensor exit is notified immediately).
- `SENSOR_UP` is set only when the sensor process is running **and** `/dev/robot_sensors` exists.
- `ag_safety` sends `AG_PULSE_HEARTBEAT` every tick. No heartbeat for 1.5 s: the supervisor
  SIGKILLs and restarts the controller, which boots with motion denied.

## Host backend modules (`host/backend/src`)

| File | Role |
|---|---|
| `main.ts` | Entry point. Link on 127.0.0.1:7600, HTTP on 127.0.0.1:7601 (`AG_LINK_PORT`, `AG_HTTP_PORT`) |
| `link.ts` | TCP server for one gateway connection, loopback peers only, line validation |
| `protocol.ts` | Builders for host->QNX commands, validator for QNX->host JSON |
| `app.ts` | Wires link, plant, autopilot, event store; applies the authority rule |
| `plant.ts` | Warehouse world, robot kinematics, ray-cast LiDAR, encoders, bumper, route autopilot |
| `actions.ts` | Allowlisted operator/test actions exposed to the UI |
| `http.ts` | Local HTTP API, SSE stream, static dashboard |
| `incidents.ts` | Event store, incident grouping, deterministic summaries, JSONL log |
| `ai.ts` | Optional advisory LLM explanation (isolated, see [AI_ISOLATION.md](AI_ISOLATION.md)) |

See also [QNX_IMPLEMENTATION.md](QNX_IMPLEMENTATION.md), [COMMUNICATION_PROTOCOL.md](COMMUNICATION_PROTOCOL.md),
[ROBOT_SIMULATOR.md](ROBOT_SIMULATOR.md).
