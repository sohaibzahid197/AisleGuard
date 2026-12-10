# QNX 8.0 technical feasibility

Every API below was **checked in the installed SDK headers** (`qnx800/target/qnx/usr/include`) on 7 Dec 2026. Resource-manager basics were **also built and run on the QNX VM** (see `environment_audit.md`). Doc references are to the QNX SDP 8.0 online docs (Programmer's Guide, *Writing a Resource Manager*, C Library Reference).

## Toolchain
- `qcc -Vgcc_ntox86_64` (gcc 12.2.0) inside container `qnx-build`, after `source /work/qnx800/qnxsdp-env.sh`.
- Link libs: `libc` (includes the resmgr/dispatch/iofunc layer and kernel calls), `libsocket` for TCP (`-lsocket`), `libsecpol` (available, optional).

## API map
| Need | API (header) | Verified |
|---|---|---|
| Device pathname `/dev/robot_sensors` | `dispatch_create()`, `iofunc_func_init()`, `iofunc_attr_init()`, `resmgr_attach()` (`sys/dispatch.h`, `sys/iofunc.h`, `sys/resmgr.h`) | header ✔, run on QNX ✔ |
| Read / write handlers | `io_read`, `io_write` callbacks; `iofunc_read_verify`, `iofunc_write_verify`, `resmgr_msgget`/`resmgr_msgread`, `_IO_SET_READ_NBYTES`, `SETIOV` | header ✔, read run ✔ |
| Typed control commands | `io_devctl` + `iofunc_devctl_default()`, `__DIOT/__DIOF/__DIOTF` macros (`devctl.h`) | header ✔ |
| Controller service endpoint | `name_attach()` / `name_open()` / `name_detach()` (`sys/dispatch.h`) | header ✔ |
| Synchronous IPC | `MsgSend()`, `MsgReceive()`, `MsgReply()`, `MsgError()` (`sys/neutrino.h`) | header ✔ |
| Async notifications | `MsgSendPulse()`, `pulse_attach()` / `message_attach()` on the dispatch layer | header ✔ |
| Periodic control tick | `timer_create()` with `SIGEV_PULSE_INIT` → pulse into the controller channel; `timer_settime()` | header ✔ (`sys/siginfo.h`, `time.h`) |
| Process spawn / restart | `posix_spawn()` (`spawn.h`), `waitpid()` | header ✔ |
| Process death notification | `waitpid()` on children in the supervisor; optionally `procmgr_event_notify()` (`sys/procmgr.h`) | header ✔ |
| Priorities | `pthread_setschedparam()`, `SchedSet()` (`sys/neutrino.h`), `SCHED_FIFO` | header ✔ |
| Server liveness from client side | a `MsgSend` failing with `EBADF`/`ESRCH` on a dead server; `ConnectAttach`/`name_open` re-open | standard |
| Host link | BSD sockets via `io-sock` (running in the guest), `-lsocket` | io-sock running ✔ |
| Logging | `slog2` (`sys/slog2.h`); `slogger2` is running in the guest | header ✔ (optional) |
| Security policy | `secpol` / `libsecpol` | present; **stretch only** |

Exact signatures are taken from the installed headers at implementation time, never from memory.

## What each QNX feature is for in AisleGuard
| QNX technology | Where it's used | Why it matters (not marketing) |
|---|---|---|
| **Resource manager** | `ag_sensord` owns `/dev/robot_sensors` | The sensor interface is a normal device that any process, or a shell `cat`, can inspect. Crashing it does not take down the controller (separate address space). |
| **devctl** | typed `DCMD_AG_*` snapshot / inject / health | A binary, versioned, size-checked interface for the controller. Text `read` stays for humans. |
| **Native message passing** (`name_attach` + `MsgSend`/`MsgReply`) | controller service `aisleguard/safety` | Movement requests are synchronous request/reply: the caller is blocked until the controller has decided. There is no queue where stale commands could pile up. |
| **Pulses** | 50 ms control tick (timer pulse); supervisor → controller "sensor down/up" notices; heartbeats | Non-blocking events that the supervisor can send without ever being blocked by the controller. |
| **Process model / microkernel isolation** | five separate processes | Fault containment is the core of the story: kill one, and the others keep enforcing the safe state. |
| **posix_spawn + waitpid** | `ag_supervisor` | Controlled restart with backoff and a restart budget. The restart never re-grants motion by itself. |
| **Priorities (SCHED_FIFO)** | controller > sensord > bridge | The safety path is not starved by telemetry streaming. We **do not publish timing numbers about QNX**. |

## Not used, or used only if time allows
- `slm` (System Launch and Monitor): it would duplicate our supervisor. We mention it as the production alternative.
- High Availability Manager: not in our image and not needed.
- secpol: a stretch goal (lock `/dev/robot_sensors` write access to the bridge).
- Graphics on QNX: none in the image; the UI runs on the Mac.

## Risks found
- The guest has no `python3`/`nc`, so all on-target tooling must be our own C binaries plus `ksh` scripts. That is fine.
- The guest `/` is read-only, so the install goes to `/data/aisleguard`.
- QEMU uses TCG emulation and is slow: control periods are set conservatively (50 ms tick, 300 ms staleness limit). Timing is only ever **a demo parameter of our code**, not a claim about QNX.
