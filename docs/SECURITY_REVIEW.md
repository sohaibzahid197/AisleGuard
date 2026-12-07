# Security review

Scope: the code in this repository as it runs in the demo (Mac host + QNX 8.0 VM in QEMU).
This is a demonstrator; the review records what is implemented and what is not.

## Assets

1. Integrity of motion authorisation (only `ag_safety` may grant motion).
2. Integrity of sensor data entering `/dev/robot_sensors`.
3. Availability of the stop path (any failure must end in "no motion").
4. Integrity of the event history shown to operators.

## Trust boundaries

| Boundary | Direction |
|---|---|
| Browser → backend HTTP (127.0.0.1:7601) | operator actions |
| Backend ↔ `ag_gateway` TCP (127.0.0.1:7600 / 10.0.2.2:7600) | mutual HMAC handshake, then commands in, JSON out |
| Local QNX processes → `aisleguard/safety`, `aisleguard/supervisor` | sender-checked requests and pulses |
| `ag_gateway` → `ag_sensor` / `ag_safety` / `ag_supervisor` | QNX IPC on target |
| Backend → Ollama (127.0.0.1:11434) | incident text out, advisory text in |

## Threats and controls in code

| Threat | Control | Where |
|---|---|---|
| Remote access from the LAN | HTTP server and link server bind **127.0.0.1** only; link accepts only loopback peers and one connection | `http.ts`, `link.ts` |
| Impostor host or impostor gateway on the link | Mutual HMAC-SHA-256 challenge-response with a 32-byte shared key (`artifacts/link.token` / `/data/aisleguard/link.token`, mode 600, new on every `deploy_qnx.sh`). Gateway `hello` carries a 16-byte `/dev/urandom` nonce `gn`; host replies `hn` + `HMAC(key,"AG1-H\|gn\|hn")`; gateway verifies in constant time and answers `HMAC(key,"AG1-G\|hn\|gn")`. The key never crosses the link. The gateway forwards no command, writes no frame and sends no status before the host's proof; a wrong proof closes the connection. The host adopts a connection only after the gateway's proof, within 2 s, refuses an old-style `hello` with a `token`, and refuses everything without a key file | `ag_gateway.c`, `ag_hmac.c`, `link.ts`; U4A, H40–H46, G01–G02 |
| Local process impersonating the gateway on QNX | `ag_safety` accepts MOVE/ACK/RESET only from a sender whose `/proc/<pid>/exefile` basename is `ag_gateway` and whose parent (`DCMD_PROC_INFO`) is its own parent; E-stop, STATUS and EVENTS stay open. `ag_supervisor` accepts LOCKOUT_RESET and test hooks only from the pid of the gateway it spawned (`MsgInfo`); STATUS stays open. Others get `NOT_PERMITTED` | `ag_safety.c`, `ag_supervisor.c`; R22, R26 |
| Spoofed pulses | `SUPSTATE` accepted only from the controller's parent, `HEARTBEAT` only from the spawned controller (`ConnectClientInfo`) | `ag_safety.c`, `ag_supervisor.c`; R23 |
| Latch loss on restart | E-stop and LOCKOUT latches persisted with `fsync` of file and directory; an unreadable latch counts as set; reset clears the disk latch first or is refused | `ag_safety.c`, `ag_supervisor.c`; R19–R21, R27 |
| DNS rebinding | `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`, else 421 | `http.ts` |
| Cross-site request forgery | POST with an `Origin` not in the host allowlist → 403; POST must be `application/json` → 415 | `http.ts` |
| Oversized / malformed bodies | 4 KB body cap; JSON parse errors → 400 | `http.ts` |
| Arbitrary command injection from the UI | Only named actions in `ACTIONS` (own-property check); parameter names `^[a-z_]{1,24}$`; numeric ranges enforced; fault/child names from fixed maps. The browser cannot send a raw protocol line, a state or an authorisation | `actions.ts` |
| Static path traversal | Normalised path must stay inside `dashboard/dist` | `http.ts` |
| Malformed QNX → host data | Field-by-field validation, 16 KB line limit, finite authorisation required, unknown states rejected | `protocol.ts`, `link.ts` |
| Injection on the QNX link | Strict allowlist parser: ≤ 480 bytes, printable ASCII, single spaces, ≤ 24 tokens, single-char op, numeric-only tokens with length and range limits; no shell, no format strings, no heap | `gw_parse.c` |
| Replay / duplicate commands | Fresh nonces per connection; command ids must strictly increase per connection (`DUPLICATE_ID`) | `ag_gateway.c` |
| Replay / duplicate frames | `plant_seq` must advance (`EALREADY`); magic/version/size checked | `ag_sensor.c` |
| Bad numbers (NaN/inf/out of range) | Driver flags implausible frames; controller rejects them (`INVALID`); NaN commands become 0 | `ag_sensor.c`, `safety_core.c` |
| Malformed IPC | `MsgInfo` length and protocol version checked; unknown types → `ENOSYS`; devctl sizes checked | `ag_safety.c`, `ag_supervisor.c`, `ag_sensor.c` |
| Destructive test functions | Crash and failed-restart hooks only with supervisor `-T` (checked in supervisor and gateway) | `ag_supervisor.c`, `ag_gateway.c` |
| Runtime parameter tampering | Parameters read once from file at start; no runtime setter | `ag_safety.c` |
| AI influencing control | Structural isolation, see [AI_ISOLATION.md](AI_ISOLATION.md); explicit "unavailable" result when Ollama is down | `ai.ts`, tests H20–H23 |
| Memory-safety bugs in C | `-Wall -Wextra -Werror -Wshadow -Wformat=2 -fstack-protector-strong -D_FORTIFY_SOURCE=2`; fixed-size buffers | `qnx/Makefile` |
| Loss of link / crash anywhere | Default deny: command timeout 300 ms, stale data 300 ms, host drive watchdog 300 ms, restart ≠ recovery | `safety_core.c`, `app.ts` |

## Residual risks (not addressed)

- **Link not encrypted.** The handshake authenticates both ends but status and commands travel in clear;
  anyone who can read loopback/NAT traffic on the Mac can see them. No replay protection beyond
  per-connection nonces and strictly increasing command ids.
- **Key storage.** The link key is a plain file readable by root on both machines.
- **SHA-256 / HMAC is self-implemented** (`ag_hmac.c`, no libcrypto on the VM). It is checked against
  FIPS 180-4 and RFC 4231 vectors (U4A) but has not been independently reviewed.
- **Root on QNX defeats local trust.** Any root process can kill or `ptrace` the services, replace binaries,
  write the latch files, or open `/dev/robot_sensors`. No secpol is used.
- **`/dev/robot_sensors` write path is not sender-restricted** (mode 0660, root): any process that can open
  it can write frames.
- **Unauthenticated localhost API.** Any local process or user on the Mac can call
  `POST /api/action`, including E-stop, ACK and LOCKOUT reset. There are no accounts or tokens.
- **Test hooks enabled in the demo.** `scripts/qnx_start.sh` passes `-T` by default so crash scenarios
  can be shown. Use `--no-test-hooks` otherwise.
- **Simulated fault modes are not gated by `-T`.** `X` (and `ag_ctl fault`) can set STALL/CORRUPT/
  FREEZE/ENC_ZERO on any running system. They can only make the controller deny motion.
- **Frame sequence window.** The driver accepts a `plant_seq` that jumps backwards by ≥ 1000 (to
  tolerate backend restarts), so a crafted stream could re-start the sequence.
- **GET endpoints and SSE** are readable by any local process (no origin check on GET; Host check only).
- **Ollama URL** is taken from `AG_OLLAMA_URL`; if pointed elsewhere, incident text leaves the machine.
- **AI output can be factually wrong** (advisory only; see [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md)).
- **Supply chain:** dashboard depends on React/Vite from npm; the backend has no runtime dependencies.
