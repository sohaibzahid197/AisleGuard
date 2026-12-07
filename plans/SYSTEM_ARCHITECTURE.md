# System architecture

## 1. Deployment
```mermaid
flowchart LR
  subgraph MAC["Mac (Apple M5) - 127.0.0.1 only"]
    UI["Command Center<br/>React + TS (Vite)"]
    BE["Backend (Node/TS)<br/>plant simulator + TCP :7600 + WS :7601"]
    AI["Incident Analyst (optional)<br/>Ollama llama3.2 :11434<br/>read-only"]
    UI <-- WebSocket --> BE
    UI -- "explain(incident)" --> AI
  end
  subgraph QNX["QNX 8.0 x86_64 in QEMU (user-mode NAT)"]
    SUP["ag_supervisor<br/>posix_spawn / waitpid"]
    SEN["ag_sensord<br/>resmgr /dev/robot_sensors"]
    SAF["ag_safetyd<br/>name_attach aisleguard/safety<br/>state machine + envelope"]
    BR["ag_bridge<br/>TCP client"]
    SUP -- spawn/restart --> SEN
    SUP -- spawn/restart --> SAF
    SUP -- spawn/restart --> BR
    SUP -. "pulse SENSOR_DOWN/UP" .-> SAF
    SAF -. "pulse heartbeat" .-> SUP
    BR -- "write(frame)" --> SEN
    SAF -- "devctl GET_SNAPSHOT (each tick)" --> SEN
    BR -- "MsgSend MOVE/ACK/ESTOP/RESET/STATUS" --> SAF
  end
  BR == "TCP to 10.0.2.2:7600 (NDJSON)" ==> BE
```

## 2. Processes (QNX)
| Process | Priority (SCHED_FIFO, demo) | Role |
|---|---|---|
| ag_supervisor | 20 | parent of all; restart policy; lockout |
| ag_safetyd | 18 | decisions; the only source of authorisation |
| ag_sensord | 16 | sensor boundary + validation of raw input |
| ag_bridge | 10 | network I/O; no decision logic |

## 3. Interfaces
- `/dev/robot_sensors`: `write` = `ag_sensor_frame_t` (header `{magic, ver, size}`), `read` = text, `devctl` = `DCMD_AG_GET_SNAPSHOT | GET_STATS | SET_FAULT`.
- `aisleguard/safety` messages: `ag_msg_hdr {type, ver}` + body. Reply = `ag_reply {status, state, auth_v, auth_w, reason_code, reason_text[64]}`.
- Pulses: `AG_PULSE_TICK`, `AG_PULSE_SENSOR_DOWN`, `AG_PULSE_SENSOR_UP`, `AG_PULSE_HEARTBEAT`.
- Mac link: NDJSON lines ≤ 4 KB. `{"t":"frame",...}`, `{"t":"move","v":..,"w":..,"id":..}`, `{"t":"ack"}`, `{"t":"estop"}`, `{"t":"reset"}`, `{"t":"inject","kind":..}` / `{"t":"status",...}`, `{"t":"auth",...}`, `{"t":"event",...}`.

## 4. Safety state machine
```mermaid
stateDiagram-v2
  [*] --> INITIALIZING
  INITIALIZING --> IDLE: config ok
  IDLE --> RECOVERY_VALIDATION: n_valid good frames
  RECOVERY_VALIDATION --> READY: operator ACK and SR-0 holds
  READY --> MOVING: fresh MOVE_REQ, envelope clear
  MOVING --> SLOWDOWN: obstacle in warning zone
  SLOWDOWN --> MOVING: clear for clear_ticks
  MOVING --> PROTECTIVE_STOP: obstacle in protective zone
  SLOWDOWN --> PROTECTIVE_STOP: obstacle in protective zone
  PROTECTIVE_STOP --> READY: clear for clear_ticks (sensors valid)
  MOVING --> READY: command stops / times out
  READY --> SENSOR_FAULT: stale / invalid / disagree / SENSOR_DOWN
  MOVING --> SENSOR_FAULT
  SLOWDOWN --> SENSOR_FAULT
  PROTECTIVE_STOP --> SENSOR_FAULT
  SENSOR_FAULT --> RECOVERY_PENDING: SENSOR_UP or data resumes
  RECOVERY_PENDING --> RECOVERY_VALIDATION: n_valid consecutive valid frames
  RECOVERY_VALIDATION --> RECOVERY_PENDING: invalid frame
  SENSOR_FAULT --> LOCKOUT: restart budget exceeded
  state "any state" as ANY
  ANY --> EMERGENCY_STOP: ESTOP
  EMERGENCY_STOP --> RECOVERY_VALIDATION: RESET (sensors valid)
```
Notes:
- `OPERATOR_ACKNOWLEDGEMENT` from the original brief is merged into `RECOVERY_VALIDATION` (the state is "valid, waiting for ACK"). This gives fewer states and the same guarantee.
- `SHUTDOWN` is entered on SIGTERM: it denies motion and flushes the log.
- `LOCKOUT` is added for the restart budget.
- Authorisation is non-zero only in MOVING and SLOWDOWN.

## 5. Plant simulator (Mac)
- Fixed-step 20 Hz world, differential-drive kinematics, ray-cast against axis-aligned shelves + circle obstacles.
- Scenario engine: a timeline of `{at_ms, action}`, e.g. spawn obstacle, move worker, inject fault, ack.
- **The plant has no safety logic.** It integrates `auth_v/auth_w` from QNX. A drive watchdog brakes after 250 ms with no auth.

## 6. Dashboard
React + TS + Vite, canvas map, a light state store fed by one WebSocket. Industrial theme: deep navy, teal accent, and status colours always paired with an icon and label. Layout: map (left, ~60%) + state column (right) + bottom timeline/replay drawer.

## 7. AI analyst (optional)
The backend sends the recorded events of one incident to `POST localhost:11434/api/generate` (`llama3.2`) with a fixed prompt: "explain, hypothesise root cause, suggest checks; never recommend overriding safety". The output is shown labelled **Advisory, AI-generated**. A deterministic template summary is always shown first. The AI module has no QNX socket and no command API.

## 8. Repository layout (planned)
```
AisleGuard/
  qnx/common/        ag_proto.h, ag_config.c
  qnx/sensord/       resmgr
  qnx/safetyd/       safety_core.c (pure, unit-testable), main.c
  qnx/supervisor/
  qnx/bridge/
  qnx/tests/         unit tests that run on QNX
  qnx/Makefile
  host/backend/      plant sim, link server, scenarios, ai
  host/dashboard/    React UI
  scripts/           build.sh deploy.sh run_tests.sh run_demo.sh boot_qnx.sh
  tests/             scenario runner, reports/
  docs/ research/ plans/ demo/ submission/
```
