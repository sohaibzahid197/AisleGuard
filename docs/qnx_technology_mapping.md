# QNX technology mapping

Each QNX 8.0 API used, where, and why. No performance figures are claimed.

| QNX API / feature | File(s) | Why |
|---|---|---|
| `dispatch_create`, `dispatch_context_alloc`, `dispatch_block`, `dispatch_handler` | `qnx/sensor/ag_sensor.c` | Resource-manager message loop for the sensor device |
| `iofunc_func_init`, `iofunc_attr_init`, `resmgr_attach` | `ag_sensor.c` | Register `/dev/robot_sensors` as a character device in the pathname space; the kernel removes it if the driver dies |
| `iofunc_write_verify`, `resmgr_msgget`, `_IO_SET_WRITE_NBYTES` | `ag_sensor.c` | Accept exactly one fixed-size binary frame per `write()` |
| `iofunc_read_verify`, `SETIOV`, `_IO_SET_READ_NBYTES` | `ag_sensor.c` | Human-readable snapshot via `read()` / `cat` |
| `io_devctl`, `iofunc_devctl_default`, `__DIOF`, `__DIOT`, `_DEVCTL_DATA`, `_RESMGR_PTR` | `ag_sensor.c`, `ag_proto.h` | Typed, size-checked binary snapshot and fault-mode commands |
| `devctl()` (client) | `ag_safety.c`, `ag_gateway.c`, `ag_ctl.c`, `ag_rmtest.c` | Controller reads the snapshot every tick; gateway/CLI set simulated fault modes |
| `name_attach` | `ag_safety.c`, `ag_supervisor.c` | Publish `aisleguard/safety` and `aisleguard/supervisor` services |
| `name_open`, `name_close` | `ag_gateway.c`, `ag_safety.c`, `ag_supervisor.c`, `ag_ctl.c` | Locate services by name; re-open after a server restart |
| `MsgReceive`, `MsgReply`, `MsgError`, `MsgInfo` | `ag_safety.c`, `ag_supervisor.c` | Synchronous request/reply; message length and version checked before use; `MsgInfo` sender pid used for the gateway-only checks |
| `ConnectClientInfo` | `ag_safety.c`, `ag_supervisor.c` | Identify the sender of a pulse: `SUPSTATE` only from the parent, `HEARTBEAT` only from the spawned controller |
| `/proc/<pid>/exefile`, `devctl(DCMD_PROC_INFO)` on `/proc/<pid>/as` | `ag_safety.c` | Check that a MOVE/ACK/RESET sender is `ag_gateway` and a sibling (same parent) |
| `MsgSend` | `ag_gateway.c`, `ag_ctl.c` | Caller blocks until the controller has decided; the reply carries the authorisation |
| `MsgSendPulse` | `ag_safety.c` (heartbeat), `ag_supervisor.c` (SUPSTATE, CHILD) | Non-blocking notifications between supervisor and controller; waiter thread to main loop |
| `ConnectAttach(_NTO_SIDE_CHANNEL)`, `ConnectDetach`, `_PULSE_CODE_DISCONNECT` | `ag_safety.c`, `ag_supervisor.c` | Self-connection for timer pulses; clean up client connections |
| `timer_create(CLOCK_MONOTONIC)` + `SIGEV_PULSE_INIT` + `timer_settime` | `ag_safety.c` (50 ms), `ag_supervisor.c` (250 ms) | Periodic control/supervision tick delivered as a pulse into the same receive loop |
| `clock_gettime(CLOCK_MONOTONIC / CLOCK_REALTIME)` | all QNX processes | Monotonic time for staleness and timeouts; realtime only for event stamps |
| `posix_spawn`, `posix_spawn_file_actions_*` | `ag_supervisor.c` | Start/restart children with per-process log files |
| `waitpid` (waiter thread, exit turned into an `AG_PULSE_CHILD` pulse), `kill` | `ag_supervisor.c` | Detect exits; watchdog kill; test-hook crash |
| `procmgr_daemon` | `ag_supervisor.c` (`-D`) | Run detached from the SSH session |
| `pthread_setschedparam` (`SCHED_FIFO` / `SCHED_RR`) | all daemons | Supervisor 20 > controller 18 > sensor 16 > gateway 10 (demo settings) |
| `pthread_create`, `pthread_mutex_*`, `pthread_attr_setschedpolicy` | `ag_supervisor.c`, `ag_safety.c`, `ag_rmtest.c` | Waiter thread; detached `SCHED_RR` 10 event-log writer off the control thread; concurrent-reader test |
| BSD sockets via `io-sock` (`socket`, `connect`, `select`, `recv`, `send`, `TCP_NODELAY`, `-lsocket`) | `ag_gateway.c` | Single outbound link to the Mac |
| `fsync` of file and directory | `ag_safety.c`, `ag_supervisor.c` | Persist E-stop and LOCKOUT latches |
| Process isolation (separate address spaces) | whole design | A crash of the sensor driver, gateway or controller does not corrupt the others; motion is denied |
| `qcc -Vgcc_ntox86_64` | `qnx/Makefile`, `scripts/build_qnx.sh` | QNX SDP 8.0 cross-compiler for the x86_64 target |
| `pidin`, `slay`, `ls`/`cat` on the device | `scripts/qnx_start.sh`, `qnx_stop.sh`, `run_qnx_tests.sh` | Inspect and control the processes on target |

Not used: `slog2` (plain log files instead), `secpol`, System Launch and Monitor (`slm`), High
Availability Manager. `slm` is the production alternative to the custom supervisor.
