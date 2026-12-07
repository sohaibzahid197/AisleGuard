# Judging strategy

| Criterion (25% each) | How we score |
|---|---|
| Technological Implementation (also the tie-breaker) | Four native QNX processes using resmgr, devctl, name_attach/MsgSend, timer pulses, posix_spawn/waitpid and priorities. Unit tests run **on QNX**. A global invariant checker. The README maps each file and function to its QNX tech. |
| Design | A coherent product: a Command Center with clear states, a recovery checklist, replay, OFFLINE handling and docs. It feels like an operator tool, not a demo page. |
| Potential Impact | Warehouse AMRs are a QNX target market (QNX is pushing robotics in 2026). The case uses real standards concepts (warning and protective fields, protective stop, safe resume) with honest limits. **Why QNX:** isolation + synchronous IPC + supervised restart are exactly what a safety supervisor needs. |
| Innovation & AI Creativity | A safety-aware recovery interlock; explainable decisions; an LLM placed *outside* the control loop as an advisory incident analyst, with the reason why shown in the architecture. |

**Best use of QNX-specific technologies bonus:** a dedicated `docs/qnx_technology_mapping.md` table, plus a video segment showing `pidin`, `cat /dev/robot_sensors` and `kill` → supervised restart on the real VM.

**AI-assisted judging:** README with plain headings, explicit paths, a "Where to verify QNX use" section near the top, and no marketing fluff.

**Video:** 0:00 hook (a person steps into an aisle) → 0:15 architecture + QEMU terminal → 0:35 normal run → 0:55 obstacle → slowdown → stop → 1:35 kill the sensor driver live → 2:00 restart → validation → ACK → 2:25 replay + AI explanation → 2:45 why QNX. No music, or only our own or royalty-free audio, and no third-party logos.
