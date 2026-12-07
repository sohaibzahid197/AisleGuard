# Risk register

L = likelihood, I = impact (H/M/L).

| # | Risk | L | I | Mitigation |
|---|---|---|---|---|
| R1 | QNX API misuse or incompatibility | M | H | Headers are checked before each use. The resmgr probe already works. Build with -Werror. |
| R2 | Resource-manager edge cases (offsets, devctl sizes) | M | M | Start from the verified probe. Size-check every devctl. Malformed-input tests. |
| R3 | QEMU networking | L | H | Guest→host TCP already verified. No QEMU flag change needed. |
| R4 | Sensor sync / timing jitter under TCG emulation | M | M | Conservative demo thresholds (50 ms tick, 300 ms stale). Timestamps taken on QNX. |
| R5 | Bridge or controller IPC failure | M | H | Default-deny. Reconnect loop. MsgSend error → offline state. Covered by T11/T12. |
| R6 | Restart logic flaps | M | M | Backoff + budget + lockout. T13. |
| R7 | Dashboard integration slips | M | H | Build the backend protocol first with a CLI client. UI last but time-boxed (2 days). |
| R8 | AI resource use (llama3.2 2 GB with QEMU + Docker) | M | L | Optional; on-demand only; deterministic fallback; no download. |
| R9 | Disk full (17 GB free) | M | H | < 600 MB budget. Monitor `df` daily. Video exports kept outside the repo and compressed. |
| R10 | Deadline (7 days, solo) | H | H | Strict M-only scope; daily gates; cut O-items first; submit 14 Dec. |
| R11 | Licensing: SDK files leak into the repo | L | H | .gitignore + pre-publish scan. Only our sources are published. |
| R12 | Overstated safety claims | M | H | Disclaimer everywhere. "demo parameters". Wording reviewed against problem_validation.md. |
| R13 | Disqualification: QNX use not evident | L | H | Terminal proof on the VM in the video; `pidin` showing processes; file/function map in README. |
| R14 | Publishing QNX performance numbers by accident | L | H | No timing charts. Review all text and video before publishing. |
| R15 | Container licence state lost | L | H | Never recreate the `qnx-build` container. Stream sources in via tar instead of re-mounting. |
| R16 | Ambiguity over which Devpost account submits | M | M | Owner confirms the submitting account before 13 Dec. |
| R17 | Registration mailbox nearly full → missed hackathon emails | M | M | Owner frees space. |
