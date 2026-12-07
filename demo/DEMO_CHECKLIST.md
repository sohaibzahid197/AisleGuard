# Demo checklist

## Before recording
- [ ] `scripts/qnx_vm_check.sh` reports the VM as reachable.
- [ ] Full clean start from `demo/DEMO_SETUP.md` done, with no errors printed.
- [ ] `node scripts/demo_sequence.mjs --fast` exits 0 (rehearsal). It leaves the system READY.
- [ ] Dashboard at http://127.0.0.1:7601, browser zoom 100%, window 1920×1080, other tabs closed.
- [ ] Live tab shows READY, link connected, QNX rx age under 200 ms.
- [ ] Tests tab: the summary's generated time is from the latest run. Every row has 0 fail and 0 not run.
- [ ] Ollama running if you plan to show "Explain with local AI". Otherwise skip that step; do not stage it.
- [ ] Notifications off, and no personal email, account or file names on screen.
- [ ] Fresh slate done (`demo/DEMO_SETUP.md`): incident list empty, Live tab READY after one ACK.
- [ ] No terminal on screen shows a file path with your name, the link key or `scripts/env.local.sh`. Keep terminals off camera; everything in the script happens in the browser.
- [ ] Screen recorder ready (QuickTime: File → New Screen Recording, microphone on). The video must be under 3 minutes; the rehearsal took 2:08.

## During recording, check that each response really appears
- [ ] Patrol: MOVING, authorised ≤ 0.70 m/s.
- [ ] Person ahead: SLOWDOWN then PROTECTIVE_STOP, plant speed 0, bumper clear.
- [ ] Sensor crash: SENSOR_FAULT, new sensor pid, auth 0, then 20/20, then ACK, then READY (not moving).
- [ ] 4 crashes: LOCKOUT, ACK rejected, LOCKOUT reset, validation, ACK, READY.
- [ ] E-stop: EMERGENCY_STOP, reset, validation, ACK.
- [ ] Incident replay shows the REPLAY watermark. The AI text carries the "Advisory" label.

If any response does not appear, stop and re-record. Never cut around a missing safety response.

## After recording
- [ ] `scripts/bridge_stop.sh && scripts/qnx_stop.sh`
- [ ] Watch the whole video; check it is under 3:00 and every safety response is visible.
- [ ] Upload to YouTube as **Public** (the rules require a publicly visible video), copy the URL into `submission/DEVPOST_TEXT.md`.
- [ ] Follow `submission/DEVPOST_CHECKLIST.md` and submit yourself.
