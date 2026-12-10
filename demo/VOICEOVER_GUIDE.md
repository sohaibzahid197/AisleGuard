> Historical: this was the first script, written for the 2:32 silent master. The recorded narration uses a shorter, simpler script; see `VIDEO_EDITING_NOTES.md`.

# AisleGuard: voice-over guide

Use this guide to record your own voice over `demo/recording/exports/AISLEGUARD_FINAL_VIDEO_NO_VOICEOVER.mp4`. The file is 2:32 long and its audio track is silent.

Times are positions in the final video (m:ss). Speak calmly and a little slowly, at about 2.5 words per second. Words in **bold** are the ones to stress. A "/" marks a short pause.

| # | Final time | On screen | Say |
|---|---|---|---|
| 1 | 0:00–0:20 | Title card "AisleGuard / Safety before motion." (0:00–0:10), then the Live tab at READY | "Warehouse robots share aisles with **people**. / A sensor driver crashes, the network drops, a process hangs, and the robot may continue driving if its safety system does not respond correctly. / AisleGuard is designed to prevent **unsafe robot movement**, even when critical software components fail. / It is a safety controller for autonomous warehouse robots, built on **QNX 8.0**." |
| 2 | 0:20–0:34 | Tests & QNX proof tab: QNX 8.0 line, process ids, then the test summary | "Four processes run on QNX: a LiDAR driver written as a **resource manager**, a safety controller using **message passing** on a fixed timer, a **supervisor** that restarts and watches everything, and an **authenticated gateway**. The robot and warehouse are simulated on the Mac; every safety decision is made on QNX." |
| 3 | 0:34–0:47 | Live tab, Start patrol, MOVING; Requested vs Authorised highlighted | "The autopilot only **requests** speed. QNX decides what is **authorised**. / QNX enforces a configured speed limit based on the robot's sensing and stopping-distance constraints: here, **0.70 metres per second**." |
| 4 | 0:47–1:02 | Place ahead, SLOWDOWN, PROTECTIVE_STOP badge; Clear, MOVING | "A worker steps into the aisle. QNX slows the robot, / then **stops** it at a safe distance. / The aisle clears, and motion resumes. That was a protective stop, not a fault." |
| 5 | 1:02–1:18 | Crash sensor, SENSOR_FAULT, sensor pid changes, recovery checklist fills, ACK, READY not moving | "Now we really kill the LiDAR driver process. Motion is denied **instantly**. The supervisor restarts it, but **a restart is not a recovery**. / The new driver must prove itself with valid frames, then a human must acknowledge, / and even then the robot does **not** drive off by itself." |
| 6 | 1:18–1:51 | Repeated crash ×4, LOCKOUT badge, greyed-out Operator ACK; LOCKOUT reset, validation, ACK | "If the driver keeps crashing, four failures in sixty seconds, the supervisor stops restarting it: **LOCKOUT**. / An acknowledgement alone is rejected. The lockout is written to disk, so restarting the supervisor cannot clear it. / Only a deliberate operator reset, full re-validation and an ACK bring it back." |
| 7 | 1:51–2:02 | E-STOP, EMERGENCY_STOP badge; Reset E-stop, validation, ACK | "The emergency stop **latches** immediately and also survives restarts. / Clearing it needs a reset, validation and an acknowledgement." |
| 8 | 2:02–2:16 | Incident replay tab, REPLAY watermark, stepping; Explain with local AI | "Every incident is recorded from QNX's own events and can be **replayed** step by step. / A local AI model can explain it in plain language. **It is advisory only: it has no path to the controls, and it can be wrong.**" |
| 9 | 2:16–2:26 | Audit log scrolling, then Tests tab with all rows passing | "Every decision is in the audit log, and over a hundred automated checks run on QNX and the Mac, including an impostor that tries to take control and is refused." |
| 10 | 2:26–2:32 | End card | "**Every movement has a safety boundary. Every failure has a controlled response.** / This is AisleGuard." |

## Notes
- Section 1 is long. Start speaking at 0:00 and let it run about 4 seconds into the QNX proof screen. Section 2 is shorter to make up for it.
- 2:09–2:16 is a quiet hold while the local AI answers live. Finish the AI sentence there, then leave a short silence.
- Stop speaking by 2:32. The end card fades out over its last second.

## Never say
- "Certified", "safety-rated" or "approved for deployment". It is a demonstrator.
- Any QNX timing or performance figure, or any comparison with Linux.
- "The AI decides" or "the AI detects".
