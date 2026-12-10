# Build and run

## Prerequisites

- A Mac with Docker and Node.js ≥ 24 (the backend runs TypeScript directly with `node`).
- A Docker container named `qnx-build` holding the QNX SDP 8.0 toolchain and your own QNX licence,
  with `qnxsdp-env.sh` at `/work/qnx800/qnxsdp-env.sh` inside it.
- A QNX 8.0 x86_64 VM in QEMU with user-mode networking, SSH forwarded to `localhost:2222`, a writable
  `/data`, and an SSH key for `root`.
- Optional: Ollama with the `llama3.2` model, for the advisory incident analyst.

QNX SDP files, licences and SSH keys are **not** in this repository.

### Setting up the toolchain and target from scratch

- **Toolchain.** Install QNX SDP 8.0 with your own (free non-commercial) licence via QNX Software Center. Any Linux
  container or host where `source qnxsdp-env.sh` puts `qcc` on the path works; set `QNX_CONTAINER` and `QNX_SDP_ENV`
  to match. Without Docker, run `source qnxsdp-env.sh && make -C qnx ARCH=x86_64` directly.
- **Target.** Build an x86_64 QEMU image with the SDP's image tooling (or use the QNX 8.0 quick-start VM), with
  `sshd`, a writable `/data` and QEMU user-mode networking forwarding host `127.0.0.1:2222` to the VM's port 22
  (the gateway reaches the Mac at `10.0.2.2`). Put the VM's root SSH key at `$QNX_SSH_KEY`.
- **Check.** `scripts/qnx_vm_check.sh` confirms the VM answers before anything is deployed.

## Configuration (`scripts/env.sh`)

Every value can be overridden from the environment:

| Variable | Default | Meaning |
|---|---|---|
| `QNX_HACK` | a local folder outside the repo (set it for your machine) | Shared QNX environment (holds the VM and SSH key) |
| `QNX_CONTAINER` | `qnx-build` | Build container |
| `QNX_SDP_ENV` | `/work/qnx800/qnxsdp-env.sh` | SDP env script inside the container |
| `QNX_SSH_KEY` | `$QNX_HACK/.ssh-qnx/id_ed25519` | Key for the VM |
| `QNX_SSH_PORT` / `QNX_SSH_HOST` | `2222` / `root@localhost` | VM SSH |
| `QNX_DIR` | `/data/aisleguard` | Install dir on QNX |
| `AG_ARCH` | `x86_64` | Target |
| `AG_LINK_PORT` / `AG_HTTP_PORT` | `7600` / `7601` | Bridge / HTTP ports |

## 1. Build the QNX binaries

```sh
scripts/build_qnx.sh
```

Streams `qnx/` into the container with `tar`, runs `make ARCH=x86_64 clean all` with `qcc`, copies
`ag_sensor ag_safety ag_supervisor ag_gateway ag_ctl ag_unit ag_rmtest ag_spoof` to `qnx/build/x86_64/` and
writes a build log with ELF headers and SHA-256 sums to `evidence/build/qnx_build_x86_64.log`.

## 2. Deploy

```sh
scripts/deploy_qnx.sh
```

Stops any running instance, copies the binaries to `/data/aisleguard/bin/` and
`qnx/config/aisleguard.conf` to `/data/aisleguard/aisleguard.conf`. It also generates a fresh 32-byte link
key (`openssl rand -hex 32`) into `artifacts/link.token` (mode 600, gitignored) and copies it to
`/data/aisleguard/link.token` (mode 600). **Run it before starting the bridge**: without the key the bridge
refuses every gateway connection and the gateway refuses to start.

## 3. Start AisleGuard on QNX

```sh
scripts/qnx_start.sh                  # with test hooks (-T), needed for crash scenarios
scripts/qnx_start.sh --no-test-hooks  # demo without crash/fail-restart hooks
```

Runs `ag_supervisor -D [-T] -b /data/aisleguard/bin -H 10.0.2.2 -p 7600`, then shows the processes
with `pidin` and `ls -l /dev/robot_sensors`. Stop with `scripts/qnx_stop.sh`.
`scripts/qnx_vm_check.sh` checks that the VM is reachable.

## 4. Build the dashboard

```sh
scripts/build_dashboard.sh
```

Output goes to `host/dashboard/dist`, which the backend serves.

## 5. Start the Mac bridge

```sh
scripts/bridge_start.sh     # background; PID in artifacts/bridge.pid, log in artifacts/bridge.log
scripts/bridge_stop.sh
```

Refuses to start if port 7600 or 7601 is already in use. Listens on 127.0.0.1:7600 (QNX link) and serves
http://127.0.0.1:7601. Event logs go to `artifacts/runtime_logs/events-<timestamp>.jsonl`.
(`cd host/backend && npm start` runs it in the foreground instead.)

Open http://127.0.0.1:7601. On boot the controller goes INITIALIZING → IDLE → RECOVERY_VALIDATION
once 20 valid frames have arrived; press **ACK** to reach READY, then start the patrol.
`node scripts/demo_sequence.mjs [--fast]` runs a scripted demo against the bridge.

## 6. Optional AI analyst

```sh
ollama pull llama3.2      # only if not installed already
ollama serve              # default http://127.0.0.1:11434
```

Override with `AG_OLLAMA_URL` / `AG_OLLAMA_MODEL`. Everything works without it.

## On-target CLI

```sh
ssh -p 2222 root@localhost /data/aisleguard/bin/ag_ctl status
cat /dev/robot_sensors          # on the QNX shell
```

From a shell, `ag_ctl status`, `events`, `sup` and `estop` work; `move`, `ack`, `reset` and `lockout-reset`
are refused with `NOT_PERMITTED` because only the supervised gateway may send them.

Tests: see [TESTING.md](TESTING.md). Full clean cycle: `scripts/run_all_tests.sh <label>`.
