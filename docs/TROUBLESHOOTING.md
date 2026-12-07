# Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| `build_qnx.sh`: container not found | `qnx-build` container not running or named differently | `docker start qnx-build` or set `QNX_CONTAINER` |
| `qcc: command not found` in build | Wrong `QNX_SDP_ENV` path | Set `QNX_SDP_ENV` to the SDP `qnxsdp-env.sh` inside the container |
| Build stops on a warning | `-Werror` is on | Fix the warning; do not drop the flag |
| `deploy_qnx.sh` / SSH fails | VM not running, wrong port/key | Check `QNX_SSH_PORT`, `QNX_SSH_KEY`, that the VM forwards SSH to 2222 |
| `Text file busy` on deploy | Binaries running | `scripts/qnx_stop.sh` (deploy already calls it) |
| `ag_supervisor: name_attach (already running?)` | Old supervisor still up | `scripts/qnx_stop.sh` |
| Dashboard shows QNX offline / link down | Backend not running, or gateway cannot reach 10.0.2.2:7600 | Start `npm start` in `host/backend`; check `/data/aisleguard/logs/ag_gateway.log`; QEMU must use user-mode networking |
| `EADDRINUSE` on 7600/7601 | Another backend instance | Stop it or set `AG_LINK_PORT`/`AG_HTTP_PORT` (gateway port via `ag_supervisor -p`) |
| HTTP 503 "dashboard not built" | `host/dashboard/dist` missing | `cd host/dashboard && npm install && npm run build` |
| HTTP 421 "host not allowed" | Opened via a LAN IP or other hostname | Use http://127.0.0.1:7601 or http://localhost:7601 |
| Stuck in IDLE / RECOVERY_PENDING | Sensor data not valid (stale, fault mode set, link blackholed) | Check `sensor_reason` in the status; clear fault mode (`fault_mode none`); wait for 20 new valid frames |
| Stuck in RECOVERY_VALIDATION | Waiting for the operator | Press ACK |
| ACK rejected | Not in RECOVERY_VALIDATION, or sensors invalid at ACK time | Read the reply reason (`ACK_REJECTED_STATE` / `ACK_REJECTED_SENSOR`) |
| State EMERGENCY_STOP after ACK | ACK does not clear an E-stop | Reset E-stop, wait for validation, then ACK |
| State LOCKOUT | More than 3 sensor failures in 60 s | Operator LOCKOUT reset (`L`, dashboard, or `ag_ctl lockout-reset`), then validation + ACK |
| `TEST_HOOKS_DISABLED` on crash | Started with `--no-test-hooks` | Restart with `scripts/qnx_start.sh` |
| Robot does not move in READY | No request sent | Start the patrol or send a movement request |
| Robot slows near shelves | Obstacle inside the warning band of the travel corridor | Expected (SLOWDOWN) |
| `DUPLICATE_ID` replies | Command id not increasing on this connection | Only seen with custom clients; ids must strictly increase |
| AI says "Ollama not reachable" | Ollama not running or model missing | `ollama serve`, `ollama pull llama3.2`; the deterministic summary still works |
| `run_qnx_tests.sh` R01 fails | Driver did not start | Check `/data/aisleguard/logs/rmtest_sensor.log` |

Useful on QNX: `pidin -f an | grep ag_`, `ls -l /dev/robot_sensors`, `cat /dev/robot_sensors`,
`/data/aisleguard/bin/ag_ctl status|sup|events`, logs in `/data/aisleguard/logs/`, events in
`/data/aisleguard/events.log`.
