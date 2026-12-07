# Demo script (target 2:30, hard limit under 3:00)

**Rehearsed 7 Dec 2026 against live QNX: 2:08 end to end**, clicking the dashboard buttons and pausing for each line of narration at about 150 words per minute. Every safety response appeared. Measured system waits: person ahead → PROTECTIVE_STOP 4.5 s; 4 crashes → LOCKOUT 8.1 s; LOCKOUT reset → validation 1.7 s; AI explanation 8.7 s.

**Buttons that need two clicks** (the first click arms them and shows "⚠ Click again to confirm"): Repeated crash ×4, Operator LOCKOUT reset, Reset E-stop, Crash safety, Crash gateway, Fail next restart, Comm loss, Drop TCP link. E-STOP, Crash sensor and Operator ACK act on one click.

The paced sequence is `node scripts/demo_sequence.mjs`. It drives the same allowlisted API as the dashboard buttons. Before each ACK it waits until QNX reports RECOVERY_VALIDATION, and it aborts loudly if a safety response is missing, so it cannot hide a fault. You can also click the same steps in the dashboard by hand. Times below are approximate.

| Time | On screen | Say |
|---|---|---|
| 0:00 | Dashboard, Live tab, READY. Point at the QNX proof card (Tests tab) showing QNX 8.0 and the pids. | "AisleGuard is a safety controller for a warehouse robot. The decisions run on QNX 8.0: a resource-manager LiDAR driver, a 20 Hz safety controller, a supervisor and a network gateway. The robot and warehouse are simulated on the Mac." |
| 0:15 | **Start patrol** → MOVING. Point at Requested vs Authorised. | "The autopilot only requests speed. QNX decides what is authorised. Here it is capped at 0.70 m/s, the fastest speed its LiDAR beam spacing can protect." |
| 0:30 | **Place ahead** (person 2 m) → SLOWDOWN → PROTECTIVE_STOP. Warning chip shows the distance. | "A worker steps into the aisle. QNX slows the robot, then stops it short of the stopping envelope. No contact." |
| 0:45 | **Clear** → MOVING again. | "Obstacle gone, motion resumes. This is a protective stop, not a fault." |
| 0:55 | **Crash sensor** (SIMULATED FAULT) → SENSOR_FAULT; the supervisor pid changes. | "Now we kill the LiDAR driver process. QNX denies motion at once. The supervisor restarts the driver, but a restart is not trusted." |
| 1:10 | Recovery checklist fills to 20/20 → RECOVERY_VALIDATION → **Operator ACK** → READY (not moving). | "Only after 20 consecutive valid frames does QNX ask for an operator acknowledgement. Even then the patrol does not resume by itself." |
| 1:30 | **Repeated crash ×4** (click twice to confirm) → LOCKOUT. Point at the greyed-out **Operator ACK** button. | "Four failures in 60 seconds and the supervisor gives up: LOCKOUT. An ACK alone is not accepted; QNX rejects it. The LOCKOUT is written to disk, so a restart of the supervisor cannot clear it." |
| 1:50 | **Operator LOCKOUT reset** → validation → ACK → READY. | "Only a deliberate operator reset, then full re-validation and ACK, restores the system." |
| 2:05 | **E-STOP** (one click) → EMERGENCY_STOP; **Reset E-stop** (two clicks) → validation → ACK. | "The emergency stop is open to every process and also persists across restarts." |
| 2:15 | Incident replay tab → select the incident with the most events (listed as **SENSOR_FAULT (SENSOR_LOST)**; it contains the 4 crashes and the LOCKOUT) → deterministic summary → optional **Explain with local AI**. | "Every incident is recorded from QNX events and can be replayed. The local AI explanation is advisory only. It cannot reach the control path, and it can be wrong." |
| 2:30 | Audit log tab. End. | "Every decision you saw was made and reported by QNX." |

## Words to avoid
- "Certified" or "safety-rated": AisleGuard is a demonstrator and is not certified.
- Any QNX timing or performance figure, and any comparison with Linux.
- "WARNING state": the state is called SLOWDOWN.
- "The AI decides" or "the AI detects": the AI only explains recorded events.
