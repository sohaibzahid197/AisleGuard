# AisleGuard: video editing notes

## Output
`recording/exports/AISLEGUARD_FINAL_VIDEO_NO_VOICEOVER.mp4`: 2:32 (152.08 s), 1920×1080, 30 fps, H.264 High, yuv420p (BT.709, TV range), AAC 48 kHz silent stereo, about 28.3 MB. There is no voice-over and no music.

## Tools (all local, free)
- Google Chrome (headless), driven by playwright-core, records the dashboard with CDP `Page.startScreencast` (JPEG quality 92, timestamped frames).
- ffmpeg builds a constant 30 fps master from the frame timestamps (`mkraw.py`) and assembles the edit (`edit.py`).
- Chrome renders the title card, end card and section labels to PNG (`gfx.mjs`). This ffmpeg build has no text renderer.

The source of every script is in `recording/selected/`. Nothing was uploaded anywhere.

## Takes
| Take | Result |
|---|---|
| 1 | Failed: the recorder waited for a confirm prompt on Reset E-stop, which is a single-click button. Kept as evidence. |
| 2 | Complete live run, superseded: the pointer ring covered pids, the ACK button and badges. |
| 3 | Complete live run, superseded: recorded before the logo was added to the dashboard. |
| 4 | **Selected**: one continuous live run against real QNX (136 s), with the AisleGuard logo in the dashboard header, no splices. |

The video uses take 4 only. No scenes were assembled from separate takes, and no mock data was used.

## Edit decisions (`recording/selected/edit_decisions.json`)
- Title card 10 s with a fade-in, 0.6 s cross-fade into the footage. Final time = take time + 9.4 s.
- Footage: take 4 from 0 to 136.3 s, unaltered in speed.
- Nine section labels, each 4.5 s with 0.3 s alpha fades: Architecture, Authority, Human, Sensor, Recovery, Lockout, E-stop, Replay, Audit.
- Thin teal (#19C3A6) highlight boxes, timed from the recorded event marks: QNX proof, test summary, Requested/Authorised, state badges, supervisor pids, recovery checklist, ACK (enabled and disabled), REPLAY watermark, AI "Advisory" label.
- End card 7 s ("Every movement has a safety boundary. Every failure has a controlled response."), with a 0.8 s fade-out.
- Silent AAC from `anullsrc`.

## Mask
The Tests tab shows a live control-tick rate ("+18.8/s"). That is a QNX timing figure, which the video must not claim, so a box in the panel's own background colour covers it whenever the Tests tab is on screen. Nothing else is masked or changed.

## Rebuilding
```bash
python3 demo/recording/selected/edit.py
```

## Logo
The AisleGuard logo (`assets/logo/`) appears on the title card, on the end card and, from take 4, in the dashboard header and browser tab icon (`host/dashboard/public/logo-144.png`, `favicon-64.png`).

## Voice-over (final version)
The author recorded 11 clips (`voiceover/raw/`, not in git). `voiceover/clean/` holds them after silence trimming, high-pass, gentle noise reduction (afftdn), a soft gate, loudness normalisation and 30/50 ms edge fades. `voiceover/mix.py` places each clip at its event time (`voiceover/placement.json`) over a 12.4 s end card (`AG_END=12.4 python3 recording/selected/edit.py ...`) and writes `recording/exports/AISLEGUARD_FINAL_VIDEO_WITH_VOICEOVER.mp4` (2:37).
