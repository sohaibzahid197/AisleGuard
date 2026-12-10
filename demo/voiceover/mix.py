#!/usr/bin/env python3
"""Place the recorded voice clips on the final video timeline and mux them (no music)."""
import json, os, subprocess
D = os.path.dirname(os.path.abspath(__file__)); E = os.path.join(D, '..', 'recording', 'exports')
# clip -> start time in the final video (s), from the take-4 event marks + 9.4 s title offset
START = {1: 0.5, 2: 21.0, 3: 37.6, 4: 46.6, 5: 61.2, 6: 84.5, 7: 101.3, 8: 117.0, 9: 137.8, 10: 145.5, 11: 154.6}
ins, fl = [], []
for i, t in START.items():
    ins += ['-i', f'{D}/clean/A{i}.wav']
    fl.append(f'[{i}:a]adelay={int(t*1000)}:all=1[a{i}]')
mix = ''.join(f'[a{i}]' for i in START) + f'amix=inputs={len(START)}:normalize=0,apad,aformat=channel_layouts=stereo[aout]'
cmd = ['ffmpeg', '-v', 'error', '-y', '-i', f'{E}/_video_for_vo.mp4'] + ins + ['-filter_complex', ';'.join(fl + [mix]),
       '-map', '0:v', '-map', '[aout]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest', '-movflags', '+faststart',
       f'{E}/AISLEGUARD_FINAL_VIDEO_WITH_VOICEOVER.mp4']
json.dump(START, open(f'{D}/placement.json', 'w'), indent=1)
subprocess.run(cmd, check=True); print('done')
