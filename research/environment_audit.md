# Environment audit (7 Dec 2026, read-only except the probe noted below)

## Mac host
| Item | Found |
|---|---|
| Machine | Mac17,4, Apple M5, arm64 |
| RAM | 16 GB (44% free at audit time) |
| macOS | 27.2.1 (26B131) |
| Disk | 460 GiB volume, **17 GiB free (96% used)**: a hard constraint |
| Node.js / npm | v24.23.0 / 11.21.3 |
| Docker | 29.6.2 (Docker Desktop) |
| QEMU | `/opt/homebrew/bin/qemu-system-x86_64` |
| Ollama | native install `/usr/local/bin/ollama`, server running (API v0.40.19 on `localhost:11434`) |
| Ollama models | `llama3.2:latest` (2.0 GB), `nomic-embed-text` (274 MB). **No download needed.** |

Other Docker images use a lot of space (`ollama/ollama` 6.96 GB, two n8n images ~4.4 GB, many `tk*` test images). Several unrelated containers are running (automationhub, autopilot-ai, ~1.4 GB RAM). **We do not touch them**, but stopping them during demo recording would free RAM; ask the owner first.

## Project folder
- `<PROJECT_DIR>/..` exists and holds many unrelated projects.
- `<PROJECT_DIR>/` **did not exist**. Phase 0 created only `research/`, `docs/` and `plans/` inside it.

## Shared QNX environment (reused, not modified)
Location: `<QNX_HACKATHON_DIR>/`

| Part | Status |
|---|---|
| QNX SDP 8.0 | `qnx800/` (3.6 GB). Headers verified (see `qnx_technical_feasibility.md`). |
| QNX licence | myQNX account and SDP 8.0 Non-Commercial licence confirmed by email to the project Gmail (7 Dec). Activated inside the container. |
| Build container | `qnx-build` (image `qnx800-lean`, linux/amd64), running. `qcc` = gcc 12.2.0, targets `gcc_ntox86_64` (default) and `gcc_ntoaarch64le`. |
| Container mount | **Only `<QNX_HACKATHON_DIR>` is mounted (at `/work`).** AisleGuard lives elsewhere, so sources are streamed in with `tar … \| docker exec -i qnx-build tar -x -C /tmp/…` and binaries are copied back with `docker exec cat`/`docker cp`. This needs no change to the shared container, and the licence stays untouched. |
| QNX VM | x86_64 image built by `mkqnximage`, booted by `vm/run-qnx-x86_64.sh`. Running at audit time (`qemu-system-x86_64 -smp 2 -m 1024`, TCG emulation). |
| SSH | `root@localhost:2222`, key `<QNX_HACKATHON_DIR>/.ssh-qnx/id_ed25519`. Works. |
| Guest OS | `QNX qnxdemo 8.0.0 2026/10/30 x86pc x86_64` |
| Guest network | `vtnet0` 10.0.2.15/24 (QEMU user-mode NAT). Host forward: 127.0.0.1:2222 → guest :22 only. |
| Guest storage | `/` is the IFS (read-only, full); `/data` is 63 MB with 58 MB free. `/tmp` is writable. |
| Guest tools | `pidin`, `on`, `ksh`, `curl`, `ifconfig`, `use`, `mount`, `slogger2` running. **Not in image:** `nc`, `python3`, `slm`, `sloginfo`. `slm` and `slay` exist in the SDK (`target/qnx/x86_64/usr/sbin`, `bin`) and can be copied over if needed. |
| aarch64 VM | not available (board files missing from the base kit). **Target is x86_64 QEMU only.** |

## Feasibility probes run (all temporary, cleaned up)
1. **Guest → host TCP:** a tiny HTTP server on Mac `127.0.0.1:8765`; `curl http://10.0.2.2:8765/` from QNX returned the file (rc=0). **QNX can open TCP connections to services bound to the Mac's loopback**, with no change to QEMU flags.
2. **Resource manager on QNX:** a 20-line resmgr (`resmgr_attach` on `/dev/ag_probe`, custom `io_read`) built with `qcc -Vgcc_ntox86_64` in the container, copied over SSH, and run. `ls -l /dev/ag_probe` showed `cr--r--r--`, and `cat /dev/ag_probe` printed `probe ok`. The process ended when the SSH session closed. The binary and the container temp dir were removed. Two files I did not create (`/tmp/probe`, `/tmp/srv.log`) are in guest `/tmp` and were left alone.

## Consequences for the design
- Host↔QNX link: **the QNX side dials out to `10.0.2.2:<port>`**, and the Mac backend listens on `127.0.0.1` only. No QEMU restart and nothing exposed to the LAN.
- Install path on QNX: `/data/aisleguard/` (persistent, enough space; binaries are ~100 KB each).
- Disk budget for the whole project: < 600 MB (node_modules ~300 MB, builds, screenshots, video drafts kept small). Video masters are kept out of the repo.
