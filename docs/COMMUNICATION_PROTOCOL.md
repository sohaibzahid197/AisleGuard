# Communication protocol

## Transport

- The Mac backend listens on **127.0.0.1:7600** (`link.ts`) and accepts only loopback peers and only
  one connection at a time.
- `ag_gateway` on QNX dials **10.0.2.2:7600** (QEMU user-mode NAT maps it to the Mac loopback) and
  reconnects every 500 ms.
- Lines are terminated by `\n`. Host → QNX: text commands. QNX → host: one JSON object per line.

## Link authentication (handshake)

Mutual HMAC-SHA-256 challenge-response (`ag_gateway.c`, `qnx/common/ag_hmac.c`, `host/backend/src/link.ts`).
The key is 32 bytes (64 hex chars), stored in `artifacts/link.token` on the Mac and
`/data/aisleguard/link.token` (mode 600) on QNX, and generated fresh by `scripts/deploy_qnx.sh`
(`openssl rand -hex 32`) on every deploy. The key never crosses the link.

1. Gateway → host: `{"t":"hello","gateway_pid","proto":1,"test_hooks","qnx":"QNX 8.0","gn":"<16-byte nonce, hex>"}`
   (nonce from `/dev/urandom`; no secret).
2. Host → gateway: `{"t":"auth","hn":"<16-byte nonce, hex>","mac":HMAC(key,"AG1-H|gn|hn")}`.
3. The gateway verifies the MAC in constant time and answers `{"t":"auth","mac":HMAC(key,"AG1-G|hn|gn")}`.
   A wrong proof closes the connection. Until the host has proved the key, the gateway forwards no command,
   writes no frame and sends no status.
4. The host verifies the gateway's MAC and only then adopts the connection (replacing a stale one).

The host refuses a connection without a valid `hello` and proof within 2 s, refuses an old-style `hello`
carrying a `token`, and refuses every connection when it has no key file (fail closed). It re-reads the key
on every connection, so a fresh deploy needs no bridge restart. The gateway refuses to start without a valid
key file.

## Host → QNX: line grammar (`qnx/gateway/gw_parse.c`)

```
line     = op *(SP token)            ; total length 1..480 bytes, no '\n'
SP       = exactly one 0x20          ; no leading, trailing or double spaces
char     = 0x20..0x7E only           ; anything else (incl. '\r', tab) -> BAD_CHAR
tokens   <= 24, op is one character
u32      = 1*10DIGIT, value <= 4294967295, no sign
float    = 1*24 chars of [0-9 + - . e E n a N A i f I F], fully consumed by strtof
```

| Op | Form | Constraints | Effect |
|---|---|---|---|
| `F` | `F <seq> <enc_l> <enc_r> <bumper> <r0> … <r14>` | 20 tokens; seq u32; enc floats; bumper 0/1; 15 range floats | Binary frame `write()` to `/dev/robot_sensors`. No reply. NaN/inf pass the parser on purpose so the driver and controller reject them |
| `M` | `M <id> <v> <w>` | v, w in [−5, 5] (NaN fails) | `AG_MSG_MOVE` to the controller |
| `A` | `A <id>` | | operator ACK |
| `E` | `E <id>` | | emergency stop |
| `R` | `R <id>` | | reset E-stop |
| `L` | `L <id>` | | supervisor LOCKOUT reset |
| `P` | `P <id>` | | ping (`PONG`) |
| `X` | `X <id> <mode>` | mode 0..4 | simulated fault mode via `devctl(AG_DCMD_SET_FAULT)` |
| `C` | `C <id> <child>` | child 0..2 (sensor, safety, gateway) | test hook: supervisor SIGKILLs the child (needs `-T`) |
| `Z` | `Z <id>` | | test hook: next sensor restart fails (needs `-T`) |

Rules enforced by `ag_gateway.c`:

- Parse errors reply `{"t":"reply","id":0,"op":"?","ok":0,"result":"<ERR>"}` with ERR in
  `EMPTY, TOO_LONG, BAD_CHAR, UNKNOWN_OP, ARG_COUNT, BAD_NUMBER, RANGE`.
- More than 480 bytes without a newline: `TOO_LONG`, then input is discarded up to the next newline.
- **Command ids must strictly increase per connection** (all ops except `F`); otherwise
  `DUPLICATE_ID`. The check resets on reconnect; the backend restarts its ids at 1 per connection.
- Frame duplicates are handled by the driver (`plant_seq`, `EALREADY`).
- `C`/`Z` without test hooks reply `TEST_HOOKS_DISABLED`.

The backend builds lines only through `cmdFrame`, `cmdMove` (clamps to ±5, refuses non-finite),
`cmdAck`, `cmdEstop`, `cmdReset`, `cmdLockoutReset`, `cmdPing`, `cmdFault`, `cmdCrash`,
`cmdFailNextRestart` in `host/backend/src/protocol.ts`. Numbers are written with 4 decimals; non-finite
values as `nan`.

## QNX → host: JSON lines (`ag_gateway.c`)

Non-finite floats are emitted as `null`. Strings are escaped; non-printable bytes become `?`.

### `hello` (on connect)
`{"t":"hello","gateway_pid","proto":1,"test_hooks":0|1,"qnx":"QNX 8.0","gn"}`, followed by the handshake above.
The host strips `gn` before passing `hello` on.

### `status` (every 100 ms)
Online: `t:"status"`, `online:1`, `state`, `reason`, `sensor_reason`, `auth_v`, `auth_w`, `req_v`,
`req_w`, `dmin`, `stop_dist`, `warn_dist`, `v_cap`, `v_enc`, `seq`, `age_ms`, `health`, `fault_mode`,
`valid`, `n_valid`, `sup_bits`, `estop`, `bumper`, `sensor_ok`, `tick`, `limited`, `denied`, `cmd_id`,
`boot` (controller pid), `last_event`, `ranges` (15 numbers/null),
`params {margin, warn_extra, v_max, v_slow, t_react, a_brake, stale_ms, cmd_timeout_ms}`,
`gw {lines, bad, frames, frame_err, dups, connects}`, `qnx_ms`.

Offline (controller unreachable): `{"t":"status","online":0,"error":"SAFETY_UNREACHABLE","qnx_ms":…}`.

### `sup` (every 500 ms)
`{"t":"sup","online":1,"bits","lockout","pids":[sensor,safety,gateway],"restarts":[…3],"failures",
"window_s":60,"max_failures":3,"test_hooks","boot"}` or `{"t":"sup","online":0}`.
`sup_bits`/`bits`: 0x01 SENSOR_UP, 0x02 LOCKOUT, 0x04 SAFETY_UP, 0x08 GATEWAY_UP. Pid −1 = not running.

### `event`
Safety: `{"t":"event","src":"safety","boot","id","t_ms","type","from","to","reason","sensor_reason",
"dmin","auth_v","v_enc","seq","sup_bits","valid","text"}`, `type` ∈ `STATE, ACK, ESTOP, RESET,
SUPERVISOR, MOVE_DENIED, BOOT, VALIDATION`.

Supervisor: `{"t":"event","src":"supervisor","boot","id","t_ms","child","kind","pid","status",
"failures","text"}`, `kind` ∈ `STARTED, EXITED, RESTART_SCHEDULED, RESTARTED, RESTART_FAILED, LOCKOUT,
LOCKOUT_RESET, WATCHDOG_KILL, TEST_CRASH, SENSOR_READY`.

History is replayed from id 0 after every reconnect and after a `boot` change; the backend
de-duplicates by `src:boot:id`.

### `reply`
`{"t":"reply","id","op","ok":0|1,"result"[, "state","auth_v","auth_w","tick"]}`. The state fields are
present for controller commands (`M A E R`). `result` is `OK`, `PONG`, `SIMULATED_FAULT_SET`, a reason
name (e.g. `NOT_PERMITTED`, `ACK_REJECTED_STATE`, `OBSTACLE_PROTECTIVE`), `DUPLICATE_ID`,
`SAFETY_UNREACHABLE`, `SUPERVISOR_UNREACHABLE`, `TEST_HOOKS_DISABLED`, a parse error, or an errno string.

## Host-side validation (`parseQnxLine` in `protocol.ts`)

Lines > 16384 chars or invalid JSON are rejected. `status` requires a known `state`, finite
`auth_v`/`auth_w`, numeric-or-null floats, non-negative integers for counters, exactly 15 ranges and
object `params`/`gw`. `reply.state`, if present, must be a known state. `event.text` ≤ 200 chars.
Rejected lines are counted (`rejected_lines`) and ignored.

## Local HTTP API (`http.ts`, 127.0.0.1:7601)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/state` | Combined view: link, QNX status, supervisor, authorisation, drive, request, plant |
| GET | `/api/stream` | SSE: `hello` (action catalogue), `event`, `state` (every 100 ms), `reply` |
| GET | `/api/events` | Last 500 events |
| GET | `/api/incidents`, `/api/incidents/:id`, `/api/incidents/:id/summary` | Incident list, detail, deterministic summary |
| POST | `/api/incidents/:id/explain` | Optional AI explanation, labelled advisory |
| GET | `/api/ai` | AI availability |
| GET | `/api/tests` | `tests/reports/summary.json` if present |
| POST | `/api/action` | `{"action": "<name>", …params}` (allowlist in `actions.ts`) |
| GET | other | Static dashboard from `host/dashboard/dist` |
