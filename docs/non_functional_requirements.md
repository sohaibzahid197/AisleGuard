# Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-1 | Runs entirely on the Mac + the QNX 8.0 x86_64 QEMU VM. No cloud, no paid service, no physical hardware. |
| NFR-2 | QNX code is C11, built with `qcc -Vgcc_ntox86_64` with `-Wall -Wextra -Werror`, and has no third-party runtime dependencies. |
| NFR-3 | Mac code: Node 24 + TypeScript; frontend React + Vite. Only permissively licensed (MIT/Apache/BSD) dependencies. |
| NFR-4 | Total extra disk use < 600 MB. No new Docker images. No model downloads. |
| NFR-5 | Mac services bind `127.0.0.1` only. Nothing is exposed to the LAN. |
| NFR-6 | Resident memory: QNX processes < 4 MB each. Mac backend < 300 MB. |
| NFR-7 | The dashboard stays responsive (≥ 30 fps map) on the M5 while QEMU runs. |
| NFR-8 | Reproducible: one script each for build, deploy, test and demo, and a clean build from a fresh clone works. |
| NFR-9 | Honesty: every published number is about our own code's functional results. No QNX timing figures. |
| NFR-10 | The repo contains no SDK files, licence keys, SSH private keys or personal emails. |
| NFR-11 | The core works with AI disabled. AI failure never blocks the UI. |
| NFR-12 | Accessibility: status is not shown by colour alone (icon + label), WCAG AA contrast. |
