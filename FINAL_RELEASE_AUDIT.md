# AisleGuard: final release readiness audit

**Overall verdict: READY WITH DISCLOSED LIMITATIONS** (for video recording).

## Category verdicts

| Category | Verdict | Evidence |
|---|---|---|
| QNX build (qcc, SDP 8.0) | VERIFIED | Clean build in both cycles; `evidence/build/qnx_build_x86_64.log` |
| QNX components run on QNX | VERIFIED | pidin listings in the cycle summaries; unit, resource manager and process suites ran on the VM |
| Safety state machine | VERIFIED WITH LIMITATIONS | U-tests, live T1–T17 and INV. There is no "WARNING" state; it is called SLOWDOWN |
| Supervisor, restart, LOCKOUT, persistence | VERIFIED | R19–R27, T6, T12, T13 |
| Gateway / link security | VERIFIED WITH LIMITATIONS | Mutual HMAC authentication (H40–H46, G01–G02, U4A). The link is not encrypted |
| QNX local trust | VERIFIED WITH LIMITATIONS | R22, R23, R26. Root can still bypass these checks |
| Dashboard | VERIFIED | Browser audit; no false READY when offline |
| AI analyst | VERIFIED WITH LIMITATIONS | Advisory and isolated (H20–H23); its event order is now correct (H09). Its explanations can contain errors |
| Demo readiness | VERIFIED | `demo_sequence.mjs` passed in both cycles; `demo/` scripts present |
| Docs | VERIFIED WITH LIMITATIONS | Updated to match the code; owner to review the `scripts/env.sh` default path |
| Publication (GitHub, YouTube, Devpost) | NOT TESTED | Owner's action; nothing was pushed, uploaded or submitted |

## Findings fixed in this audit
| ID | Severity | Fix | Test |
|---|---|---|---|
| H1 | High | The gateway trusted any host, and the token travelled in plaintext. Now: mutual HMAC-SHA-256 challenge-response; the key never crosses the link; the gateway is inert until the host proves the key | U4A, H41–H46, G01, G02 |
| H2 | High | Any local process could send MOVE, ACK, RESET or LOCKOUT reset. Now only the supervised gateway can; E-stop stays open | R22, R26 |
| M3/M4 | Medium | Latch files failed open. Now they are fsync'd together with the directory, an unreadable latch counts as latched, and a reset fails if the latch cannot be cleared | R19–R21, R27 |
| M5 | Medium | A capture clock going backwards silently re-armed the lag check. Now it raises a sticky SEQ_ERROR | U4B |
| Tests | Medium | R20, R23 and R25 could pass vacuously. They now truncate logs and require positive evidence | R19–R27 |
| — | Medium | The dashboard showed stale test totals. `summary.json` is now generated from the raw reports | Tests tab |
| — | Low | The incident summary was not in time order, which misled the AI | H09 |
| — | Low | Offline fields read "none" or "clear"; PROTECTIVE_STOP showed no warning chip | Browser |

## Remaining limitations
See `docs/KNOWN_LIMITATIONS.md`. In short:
- Not certified; simulated plant and sensors.
- Root on QNX can defeat the local checks.
- The link is unencrypted.
- A constant delay that exists when the lag window starts cannot be seen.
- Objects narrower than 0.30 m can be missed between beams.
- The supervisor itself is unwatched.
- The demo runs with test hooks enabled.
- AI text can be wrong.
- The incident list is not keyboard-accessible.
