# AisleGuard

**A QNX 8.0 safety supervisor for a simulated autonomous warehouse robot.**

A warehouse robot shares aisles with people and pallets. AisleGuard puts every motion decision on
QNX: a deterministic safety controller checks that the sensor data can be trusted, computes a
stopping envelope, and is the only component that can authorise motion. When sensors go stale,
disagree or their driver crashes, motion is denied, the QNX supervisor restarts the failed process,
and motion only returns after fresh data has been re-validated and an operator acknowledges.

> **Disclaimer.** AisleGuard is a simulation and engineering demonstrator built for a hackathon.
> It is **not** a certified safety system and makes no claim of compliance with any functional-safety
> standard. All thresholds are demonstration parameters, not validated safety limits.
> The warehouse robot, its LiDAR, encoders and bumper are **simulated on the Mac**; the safety
> decisions are made **on QNX 8.0** (x86_64, running in QEMU).

## What it demonstrates

- A QNX **resource manager** (`/dev/robot_sensors`) as the sensor boundary: `read`, `write`, typed `devctl`.
- A **deterministic safety controller** (`aisleguard/safety`) reached by native **message passing**
  (`MsgSend`/`MsgReceive`/`MsgReply`), driven by a 50 ms **timer pulse**.
- A **supervisor** that `posix_spawn`s every process, detects exits with `waitpid`, restarts the sensor
  driver with 1/2/4 s backoff, and enters **LOCKOUT** after more than 3 failures in 60 s.
- **Recovery that never trusts a restart**: 20 new valid frames, then an explicit operator ACK.
- **Fault containment** by process isolation: crash the sensor driver, the gateway or the controller
  itself and the robot stops.
- **Local trust on QNX**: only the supervised gateway may send MOVE/ACK/RESET or a LOCKOUT reset; E-stop
  stays open to every local process. The Mac link is authenticated with a mutual HMAC-SHA-256 handshake.
- An optional, isolated **local AI incident analyst** (Ollama `llama3.2`) that can only explain
  recorded events. It has no path to the robot.

## Architecture

```mermaid
flowchart LR
  subgraph MAC["Mac host (127.0.0.1 only)"]
    UI["Command Center<br/>React dashboard"]
    BE["host/backend (Node 24)<br/>plant simulator + bridge<br/>HTTP/SSE :7601, link :7600"]
    AI["AI analyst (optional)<br/>Ollama llama3.2, advisory only"]
    UI -- "HTTP + SSE" --> BE
    BE -- "incident text only" --> AI
  end
  subgraph QNX["QNX 8.0 x86_64 (QEMU, user-mode NAT)"]
    SUP["ag_supervisor<br/>posix_spawn / waitpid"]
    SEN["ag_sensor<br/>resmgr /dev/robot_sensors"]
    SAF["ag_safety<br/>aisleguard/safety"]
    GW["ag_gateway<br/>TCP client"]
    SUP -- spawn/restart --> SEN & SAF & GW
    SUP -. "pulse SUPSTATE" .-> SAF
    SAF -. "pulse HEARTBEAT" .-> SUP
    GW -- "write(frame), devctl(SET_FAULT)" --> SEN
    SAF -- "devctl(GET_SNAPSHOT) every 50 ms" --> SEN
    GW -- "MsgSend MOVE/ACK/ESTOP/RESET/STATUS/EVENTS" --> SAF
    GW -- "MsgSend STATUS/LOCKOUT_RESET/test hooks" --> SUP
  end
  GW == "TCP to 10.0.2.2:7600<br/>text commands in, JSON lines out" ==> BE
```

The plant on the Mac applies **only** the latest velocity authorised by QNX. If that authorisation is
older than 300 ms, or the link is down, the simulated drive brakes to a stop.

## Quick start

Prerequisites: QNX SDP 8.0 toolchain in the `qnx-build` Docker container, a running QNX 8.0 x86_64
QEMU VM reachable by SSH, Node.js 24. Set `QNX_HACK` (and the other values in `scripts/env.sh`) for your
machine. Details in [docs/BUILD_AND_RUN.md](docs/BUILD_AND_RUN.md).

```sh
scripts/build_qnx.sh          # cross-compile all QNX binaries (qcc, x86_64)
scripts/deploy_qnx.sh         # copy binaries + config to /data/aisleguard; creates a fresh link key
scripts/qnx_start.sh          # start the supervisor (and its children) on QNX
scripts/build_dashboard.sh    # build the operator UI into host/dashboard/dist
scripts/bridge_start.sh       # bridge + simulator in the background, http://127.0.0.1:7601
```

`deploy_qnx.sh` must run before the bridge starts: it generates the shared HMAC link key
(`artifacts/link.token` on the Mac, `/data/aisleguard/link.token` on QNX). Without it the bridge refuses
every gateway connection. Stop with `scripts/bridge_stop.sh` and `scripts/qnx_stop.sh`.

Open http://127.0.0.1:7601. `node scripts/demo_sequence.mjs [--fast]` drives a scripted demo.

## Repository layout

```
qnx/common/       ag_proto.h (shared types, message ids), ag_names.c, ag_hmac.c (SHA-256 / HMAC-SHA-256)
qnx/safety/       safety_core.{h,c} (pure decision logic), ag_safety.c (QNX service)
qnx/sensor/       ag_sensor.c (resource manager)
qnx/supervisor/   ag_supervisor.c
qnx/gateway/      ag_gateway.c, gw_parse.{h,c} (strict line parser)
qnx/tools/        ag_ctl.c (on-target CLI)
qnx/tests/        ag_unit.c, ag_rmtest.c, ag_spoof.c (run on QNX)
qnx/config/       aisleguard.conf (demo parameters)
host/backend/     bridge (link.ts: authenticated QNX link), plant simulator, HTTP API, incidents, AI analyst, tests
host/dashboard/   operator UI
scripts/          build / deploy / start / stop / tests (run_all_tests.sh), demo_sequence.mjs
docs/             design, protocol, testing, security, limitations
tests/reports/    test outputs; runs/<label>/ holds full clean-cycle logs
evidence/         QNX build log (ELF headers, SHA-256 sums)
```

## Evidence

- Test outputs: [tests/reports/](tests/reports/) (`summary.json` is generated from the raw reports by
  `scripts/make_summary.mjs`); full clean verification cycles: [tests/reports/runs/](tests/reports/runs/)
  (`<label>/SUMMARY.txt`, produced by `scripts/run_all_tests.sh <label>`).
- QNX cross-build log: [evidence/build/qnx_build_x86_64.log](evidence/build/qnx_build_x86_64.log).
- Where QNX is used in the code:
  - `qnx/safety/ag_safety.c`: `name_attach("aisleguard/safety")` and a `MsgReceive` loop driven by a 50 ms
    timer pulse; sender checks via `MsgInfo`, `/proc/<pid>/exefile` and `DCMD_PROC_INFO`.
  - `qnx/sensor/ag_sensor.c`: resource manager (`resmgr_attach`, `/dev/robot_sensors`, `io_devctl`).
  - `qnx/supervisor/ag_supervisor.c`: `posix_spawn` of every child; a waiter thread in `waitpid` turns each
    exit into an `AG_PULSE_CHILD` pulse; `MsgInfo` sender pid checks.
  - `ConnectClientInfo` checks on pulses (`SUPSTATE` only from the parent, `HEARTBEAT` only from the spawned
    controller).

## Documentation

[Architecture](docs/ARCHITECTURE.md) ·
[Safety design](docs/SAFETY_DESIGN.md) ·
[State machine](docs/STATE_MACHINE.md) ·
[QNX implementation](docs/QNX_IMPLEMENTATION.md) ·
[QNX technology mapping](docs/qnx_technology_mapping.md) ·
[Robot simulator](docs/ROBOT_SIMULATOR.md) ·
[Communication protocol](docs/COMMUNICATION_PROTOCOL.md) ·
[Build and run](docs/BUILD_AND_RUN.md) ·
[Testing](docs/TESTING.md) ·
[Security review](docs/SECURITY_REVIEW.md) ·
[AI isolation](docs/AI_ISOLATION.md) ·
[Known limitations](docs/KNOWN_LIMITATIONS.md) ·
[Troubleshooting](docs/TROUBLESHOOTING.md)

## Licence

Apache License 2.0, see [LICENSE](LICENSE). QNX SDP files and licences are not part of this repository.
