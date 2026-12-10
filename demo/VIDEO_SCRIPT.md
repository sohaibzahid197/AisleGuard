# AisleGuard: final video script (target 2:35, hard limit under 3:00)

The steps are the same as the rehearsed `demo/DEMO_SCRIPT.md` (2:08 of live demo), plus a short hook and close. Every safety response is live on QNX; nothing is pre-recorded or cut together.

**Before you press Record:**
1. Run the fresh-slate step in `demo/DEMO_SETUP.md`, then press **Operator ACK** → READY.
2. Open `assets/logo/aisleguard-logo-white.png` full-screen in Preview, ready for the title card.
3. Turn notifications off, close other apps, and keep terminals off-screen.

**How to speak:** calm, confident, slightly slow. Pause half a second after each big moment (stop, crash, LOCKOUT) so the judges see it happen.

---

## 1. Hook: 0:00–0:12
**SHOW:** the logo full-screen (`aisleguard-logo-white.png`).

**SAY:**
> "Warehouse robots share aisles with people. A sensor driver crashes, the network drops, a process hangs, and the robot keeps driving. AisleGuard makes sure that never happens. It is a safety controller for autonomous warehouse robots, built on QNX 8.0."

## 2. The architecture in one breath: 0:12–0:30
**SHOW:** switch to the browser. Open the **Tests & QNX proof** tab and point the mouse at the QNX 8.0 line and the process ids.

**SAY:**
> "Four QNX processes run on a QNX 8.0 target:
> - a LiDAR driver written as a QNX resource manager
> - a safety controller on a fixed 20 Hz timer, using message passing
> - a supervisor that spawns and watches everything
> - an authenticated gateway.
>
> The robot and the warehouse are simulated on the Mac. Every safety decision you will see is made on QNX."

## 3. Requests versus authority: 0:30–0:42
**SHOW:** **Live** tab → **▶ Start patrol** → the state becomes MOVING. Point at *Requested* versus *Authorised*.

**SAY:**
> "The autopilot only *requests* speed. QNX decides what is *authorised*. Here it caps the robot at 0.70 metres per second, the fastest speed its LiDAR beam spacing can actually protect."

## 4. A person in the aisle: 0:42–0:58
**SHOW:** **Place ahead** → SLOWDOWN → PROTECTIVE_STOP; the warning chip appears. Wait for the stop, then **Clear** → MOVING.

**SAY:**
> "A worker steps into the aisle. QNX slows the robot, then stops it at a safe distance. No contact."
> *(after Clear)* "The aisle is clear, so motion resumes. That was a protective stop, not a fault."

## 5. The key idea: a restart is not a recovery: 0:58–1:22
**SHOW:** **Crash sensor** → SENSOR_FAULT. Point at the sensor pid changing. The recovery counter fills to 20/20 → RECOVERY_VALIDATION → **Operator ACK** → READY, not moving.

**SAY:**
> "Now we really kill the LiDAR driver process on QNX. Motion is denied instantly. The supervisor restarts the driver, but AisleGuard does not trust a restart."
> *(while the counter fills)* "The new driver must prove itself: 20 consecutive valid frames. Then a human must acknowledge. Even then, the robot does not drive off by itself."

## 6. A failing component gets locked out: 1:22–1:48
**SHOW:** **Repeated crash ×4** (click twice to confirm) → LOCKOUT. Point at the greyed-out **Operator ACK** button. Then **Operator LOCKOUT reset** (click twice) → validation → **Operator ACK** → READY.

**SAY:**
> "If the driver keeps crashing, four failures in 60 seconds, the supervisor stops restarting it: LOCKOUT. An acknowledgement alone is rejected by QNX. The lockout is written to disk, so even restarting the supervisor cannot clear it."
> *(after the reset)* "Only a deliberate operator reset, full re-validation and an ACK bring it back."

## 7. Emergency stop: 1:48–1:58
**SHOW:** **⛔ E-STOP** → EMERGENCY_STOP. Then **Reset E-stop** (one click) → validation → **Operator ACK**.

**SAY:**
> "The emergency stop works from any process, latches immediately, and also survives restarts."

## 8. Every decision is explainable: 1:58–2:20
**SHOW:** **Incident replay** tab → select the incident with the most events (listed as *SENSOR_FAULT (SENSOR_LOST)*) → the REPLAY watermark and the timeline → **Explain with local AI**. Point at the "Advisory" label.

**SAY:**
> "Every incident is recorded from QNX's own events and can be replayed step by step. A local AI model can explain it in plain language. It is advisory only: it has no path to the controls, and it can be wrong."

## 9. Proof and close: 2:20–2:35
**SHOW:** **Audit log** tab, scrolling gently. Then **Tests & QNX proof** (all rows 0 fail). End on the logo for 2 seconds.

**SAY:**
> "Every decision is in the audit log. Over 100 automated checks run on QNX and the Mac in every clean build, including tests where an impostor tries to take control and is refused.
> AisleGuard: every movement has a safety boundary, and every failure has a controlled response."

---

## Why this order impresses the judges
The judges score four things equally. This script hits each one:

| Judging criterion | Where the video shows it |
|---|---|
| Technological implementation and use of QNX | Section 2 names real QNX mechanisms; sections 5–6 show real process crashes and supervision on QNX |
| Design (a complete product) | Dashboard, fault lab, recovery checklist, replay, audit log, tests tab |
| Potential impact | Section 1: people and robots share aisles; a real-time OS is the right foundation for that |
| Innovation | "A restart is not a recovery", persisted LOCKOUT, and an AI explainer deliberately kept away from control |

## Do not say or show
- "Certified" or "safety-rated". It is a demonstrator.
- Any QNX timing or performance figure, or any comparison with Linux. The 0.70 m/s figure is the robot's configured speed limit, not a QNX measurement.
- "The AI decides" or "the AI detects".
- Other companies' logos (including the QNX logo), background music, or terminals showing your name or file paths.

## If something goes wrong while recording
Stop and record again. Never cut around a missing safety response. Run the fresh-slate step in `demo/DEMO_SETUP.md` first.
