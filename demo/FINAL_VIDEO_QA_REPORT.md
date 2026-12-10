# AisleGuard: final video QA report

Final file: `recording/exports/AISLEGUARD_FINAL_VIDEO_WITH_VOICEOVER.mp4` (narrated). A silent master, `AISLEGUARD_FINAL_VIDEO_NO_VOICEOVER.mp4`, is kept too.

## Format: VERIFIED
| Check | Result |
|---|---|
| Duration | 2:32.08 (under 3:00; the 2:35 target allowed for the longer cards the narration needs) |
| Video | H.264 High, 1920×1080, 30 fps, yuv420p, BT.709 TV range, 4562 frames |
| Audio | AAC 48 kHz stereo, silent (max volume −91 dB) |
| Full decode (`ffmpeg -f null`) | No errors |
| Black frames (blackdetect 0.2 s) | None |
| Static holds (freezedetect) | Two natural live holds: Tests screen, and the wait for the local AI answer. Kept on purpose. |
| Spot frames | Title, every label, every highlight, the mask and the end card were checked at their timestamps |

## Claims in the script
| Claim | Status | Evidence |
|---|---|---|
| Runs on QNX 8.0 | VERIFIED | Live `uname` and pidin, `recording/evidence/claims_verification.txt` |
| LiDAR driver is a resource manager | VERIFIED | `resmgr_attach`, /dev/robot_sensors |
| Safety controller uses message passing on a fixed timer | VERIFIED | `name_attach`, `MsgReceive`, 50 ms timer pulse in source. No timing figure is shown. |
| Supervisor restarts the driver | VERIFIED | Sensor pid changed live in take 4 (120864770 → 121040898) |
| Authenticated gateway, impostor refused | VERIFIED | G01–G02 pass |
| Speed limit 0.70 m/s | VERIFIED | Live v_cap 0.702 in take 4. It is a configured limit, not a QNX measurement. |
| Protective stop at a safe distance | VERIFIED | Live, nearest distance 0.59 m |
| Restart is not a recovery: validation, then ACK, no auto-drive | VERIFIED | Live, authorised speed 0 after ACK |
| LOCKOUT after 4 failures in 60 s; ACK rejected; survives supervisor restart | VERIFIED | Live LOCKOUT and disabled ACK in take 4; R20 and R21 pass |
| E-stop latches and survives restarts | VERIFIED | Live in take 4; R27 pass |
| Incident replay from QNX events | VERIFIED | Live, 32-event incident |
| Local AI is advisory and has no control path | VERIFIED WITH LIMITATIONS | Isolation tests pass. Its explanation text is a hypothesis and may be wrong, as the narration says. |
| Over 100 automated checks | VERIFIED | Clean cycle: 53+18+9+2+30+16 = 128 pass, 0 fail |

### Corrected claims
- "The robot keeps driving / makes sure that never happens" is now "may continue driving if its safety system does not respond correctly / designed to prevent".
- "The fastest speed its LiDAR can protect" is now "a configured speed limit based on sensing and stopping-distance constraints".
- Reset E-stop takes one click, not two (scripts fixed).

## Remaining issues
- The pointer ring briefly passes over the word "with" on the Explain button. Minor.
- The AI answer text on screen is generated live and is not checked for accuracy. The video labels it advisory.
- Nothing has been committed, pushed or uploaded.

## Voiced version (final): VERIFIED
| Check | Result |
|---|---|
| Duration | 2:37.47 (under 3:00); video and audio streams end together |
| Audio | 11 narration clips recorded by the author, no music. Edge fades (no clicks), gentle noise reduction, gaps are digital silence, integrated loudness about −16.5 LUFS, peak −4.5 dBFS |
| Sync | Each clip placed at its on-screen event (`voiceover/placement.json`); key words checked against frames with a local transcription (nothing sent online) |
| Full decode | No errors |
| Spoken claims | Checked against the code; no false claims, no QNX timing figures, no Linux comparison |

## Version 2 (2:52): checks so far
| Check | Result |
|---|---|
| Duration | 2:52.5 (under 3:00) |
| Full decode | No errors |
| Frames checked | Architecture slide, every zoom and caption, all four shell screens, end card: correct framing, nothing cut off |
| Shell segment | Real output from the QNX target, unedited except that R29's tick counters are not shown |
| Narration | A1–A11 placed as in version 1, shifted after the shell segment; new lines N1–N4 recorded and placed (N1 split in two over the shell screens) |
