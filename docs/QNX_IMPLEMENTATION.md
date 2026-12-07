# QNX implementation

All QNX code is C (gnu11), built with `qcc -Vgcc_ntox86_64` and `-Wall -Wextra -Werror -Wshadow
-Wformat=2 -fstack-protector-strong -D_FORTIFY_SOURCE=2` (`qnx/Makefile`). Runtime files live under
`/data/aisleguard`:

| File | Purpose |
|---|---|
| `bin/` | binaries (`ag_sensor ag_safety ag_supervisor ag_gateway ag_ctl ag_unit ag_rmtest ag_spoof`) |
| `aisleguard.conf` | demo parameters, read once at start |
| `link.token` | 32-byte HMAC link key (hex, mode 600), new on every deploy |
| `estop.latched` | persisted E-stop latch (`ag_safety`) |
| `lockout.latched` | persisted LOCKOUT latch (`ag_supervisor`) |
| `events.log`, `events.log.1` | controller event log, rotated at 1 MB |
| `logs/<name>.log` | stdout/stderr of each child |

Latch files are written with `fsync` of file and directory; on start a latch that exists or cannot be
checked counts as set (fail closed).

## `ag_sensor` — resource manager (`qnx/sensor/ag_sensor.c`)

- `dispatch_create()`, `iofunc_func_init()`, `iofunc_attr_init(S_IFCHR | 0660)`, `resmgr_attach()`
  registers **`/dev/robot_sensors`**; single-threaded `dispatch_block()`/`dispatch_handler()` loop.
- `io_write`: exactly `sizeof(ag_frame_t)` bytes else `EINVAL`; `resmgr_msgget()` copies the frame.
  Bad magic (`"AGFR"`), version or size → `EINVAL`. `plant_seq` not newer than the last one (within a
  1000 window) → `EALREADY` (duplicate/replay). Accepted frames get a `CLOCK_MONOTONIC` stamp and
  `seq++`; implausible values are published but flagged `AG_H_INVALID`.
- `io_read`: human-readable snapshot (`cat /dev/robot_sensors`), offset-aware.
- `io_devctl`:
  - `AG_DCMD_GET_SNAPSHOT` (`__DIOF`): binary `ag_snapshot_t`; undersized buffer → `EINVAL`.
  - `AG_DCMD_SET_FAULT` (`__DIOT`): simulated fault mode 0–4 (`NONE, STALL, CORRUPT, FREEZE_LIDAR,
    ENC_ZERO`); others → `EINVAL`. Unknown commands → `ENOTTY`.
- `driver_id` = pid, so the controller detects a new driver instance.
- When the process dies, the kernel removes the path (tested by R17).

## `ag_safety` — controller (`qnx/safety/ag_safety.c`, `safety_core.c`)

- `name_attach(NULL, "aisleguard/safety", 0)` creates the channel.
- `ConnectAttach(..., _NTO_SIDE_CHANNEL)` to itself + `timer_create(CLOCK_MONOTONIC)` with
  `SIGEV_PULSE_INIT` + `timer_settime()` → `AG_PULSE_TICK` every 50 ms.
- One `MsgReceive()` loop handles:
  - `AG_PULSE_TICK`: `open()` + `devctl(AG_DCMD_GET_SNAPSHOT)`, `core_step()`, heartbeat
    `MsgSendPulse()` to `aisleguard/supervisor`, flush events. A failing `devctl` closes the fd and
    reopens on the next tick (driver restart).
  - `AG_PULSE_SUPSTATE`: `core_set_sup()` (re-evaluates immediately).
  - `_PULSE_CODE_DISCONNECT`: `ConnectDetach()`.
  - `_IO_CONNECT` replied `EOK` (so `name_open` works); other I/O messages → `ENOSYS`.
  - Requests (`ag_req_t`, validated with `MsgInfo()` length and `ver == 1`, else `EINVAL`):
    `AG_MSG_MOVE`, `ACK`, `ESTOP`, `RESET`, `STATUS` → reply `ag_status_t`; `AG_MSG_EVENTS` →
    `ag_events_reply_t` (up to 16 events after `since`). Unknown type → `ENOSYS`.
- **Sender checks.** `AG_MSG_MOVE`, `ACK` and `RESET` are accepted only from the supervised gateway: the
  sender pid from `MsgInfo()` must have `/proc/<pid>/exefile` basename `ag_gateway`, and its parent (read with
  `devctl(DCMD_PROC_INFO)` on `/proc/<pid>/as`) must equal `ag_safety`'s own parent. Others get
  `NOT_PERMITTED`. `ESTOP`, `STATUS` and `EVENTS` are open to every local process. `AG_PULSE_SUPSTATE` is
  accepted only from the parent (`ConnectClientInfo()` on the pulse's `scoid`).
- **Threads.** The control loop runs at `SCHED_FIFO` 18. Events are written to `events.log` by a separate
  detached log-writer thread (`pthread_create`, `SCHED_RR` 10) from a bounded 256-entry queue; dropped events
  are counted and logged. Disk I/O therefore never blocks the control tick.
- E-stop is set in memory before it is persisted; a reset that cannot clear the disk latch is refused.
- If the parent supervisor disappears for 2 s the controller exits with motion denied.
- `boot_id` in replies = pid, so clients detect a controller restart.
- SIGTERM/SIGINT → `core_shutdown()` (SHUTDOWN, motion denied), flush log, exit.

## `ag_supervisor` (`qnx/supervisor/ag_supervisor.c`)

- Usage: `ag_supervisor [-T] [-D] [-b bindir] [-H host] [-p port]`. `-T` enables test hooks
  (and passes `-T` to the gateway); `-D` daemonises with `procmgr_daemon()`.
- `posix_spawn()` with file actions redirecting stdout/stderr to `/data/aisleguard/logs/<name>.log`.
- A waiter thread blocks in `waitpid(-1)`, queues exits under a mutex and sends `AG_PULSE_CHILD`
  to the supervisor's own channel; the main loop handles exits on that pulse.
- `AG_PULSE_SUPTICK` every 250 ms: scheduled restarts, `stat()` of `/dev/robot_sensors` to mark the
  sensor ready, heartbeat watchdog, `AG_PULSE_SUPSTATE` to the controller.
- Service `aisleguard/supervisor` (`ag_sup_req_t`): `STATUS` (pids, restart counts, failures in
  window, test-hook flag, up to 8 events), `LOCKOUT_RESET`, and with `-T` only: `TEST_CRASH`
  (SIGKILL a child) and `TEST_FAIL_RESTART` (next sensor spawn uses a missing path).
- **Sender checks.** Everything except `STATUS` is accepted only when the `MsgInfo()` pid equals the pid of
  the gateway it spawned; others get `NOT_PERMITTED`. `AG_PULSE_HEARTBEAT` counts only when
  `ConnectClientInfo()` shows the spawned controller.
- LOCKOUT is persisted to `lockout.latched` and restored on start; `LOCKOUT_RESET` clears the disk latch first
  or is refused.
- Shutdown order on SIGTERM: gateway, sensor, controller last.

## `ag_gateway` (`qnx/gateway/ag_gateway.c`, `gw_parse.c`, `qnx/common/ag_hmac.c`)

- Refuses to start without a valid `/data/aisleguard/link.token`. On each connection it sends `hello` with a
  16-byte `/dev/urandom` nonce and runs the mutual HMAC-SHA-256 handshake (self-implemented SHA-256/HMAC in
  `ag_hmac.c`, no libcrypto on the VM). Nothing is forwarded until the host has proved the key.

- BSD socket client (`-lsocket`) to `10.0.2.2:7600` by default (QEMU user-mode NAT address of the
  Mac loopback); reconnects every 500 ms; `TCP_NODELAY`; `select()` with 20 ms timeout.
- Each line is parsed by `gw_parse_line()`; frames are `write()`n to the device, fault modes set via
  `devctl(AG_DCMD_SET_FAULT)`, commands sent with `MsgSend()` after `name_open()`.
- Polls the controller every 100 ms and the supervisor every 500 ms and emits JSON lines. Detects
  restarts via `boot_id` and replays events. See [COMMUNICATION_PROTOCOL.md](COMMUNICATION_PROTOCOL.md).

## `ag_ctl` (`qnx/tools/ag_ctl.c`)

```
ag_ctl status | events [since] | sup | move <v> <w> | ack | estop | reset | lockout-reset
ag_ctl fault <0-4> | crash <0=sensor|1=safety|2=gateway>   (crash requires supervisor -T)
```

Because of the sender checks, `move`, `ack`, `reset`, `lockout-reset` and `crash` from a shell are refused
(`NOT_PERMITTED`); `status`, `events`, `sup`, `estop` and `fault` work.

## Tests on target

`ag_unit` (safety core + parser + HMAC, no I/O), `ag_rmtest` (live resource manager) and `ag_spoof` (an
unrelated local process that tries spoofed pulses and commands) are built by the same Makefile and run on the VM by `scripts/run_qnx_tests.sh`. See [TESTING.md](TESTING.md).

The API-by-API mapping is in [qnx_technology_mapping.md](qnx_technology_mapping.md).
