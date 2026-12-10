#!/usr/bin/env python3
"""Assemble the final no-voice-over video from the live take (take 4) with cards, labels, highlights and a mask."""
import json, os, subprocess, sys

import os; P = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))  # the demo/ folder
RAW = f'{P}/recording/raw/take4_live_full_run_with_logo_SELECTED.mp4'
M = {m['name']: m['t'] for m in json.load(open(f'{P}/recording/raw/take4_marks_and_facts.json'))['marks']}
OUT = sys.argv[1] if len(sys.argv) > 1 else f'{P}/recording/exports/AISLEGUARD_FINAL_VIDEO_NO_VOICEOVER.mp4'
A = f'{P}/assets'

TITLE, END, XF = 10.0, float(os.environ.get('AG_END', 7.0)), 0.6   # card lengths and cross-fade
FOOT_END = M['end'] + 0.5
LW = {'arch': 329, 'audit': 293, 'authority': 308, 'estop': 315, 'human': 328, 'lockout': 382, 'recovery': 330, 'replay': 301, 'sensor': 284}
# (label, start in take time, x, y); each shows 4.5 s with 0.3 s fades
LABELS = [('arch', M['arch'] + .3, 24, 985), ('authority', M['authority'] + .3, 24, 985), ('human', M['human'] + .3, 24, 985),
          ('sensor', M['sensor'] + .3, 24, 985), ('recovery', M['recovery'] + .2, 24, 985), ('lockout', M['lockout'] + .3, 24, 985),
          ('estop', M['estop'] + .3, 24, 985), ('replay', M['replay'] + .3, 300, 755), ('audit', M['audit'] + .3, 1920 - 293 - 24, 985)]
LDUR = 4.5
TEAL = '0x19C3A6'
# highlight boxes (x, y, w, h, t0, t1) in take time, anchored to the recorded event marks
BOXES = [(8, 70, 1904, 115, M['arch'] + 1.3, M['arch'] + 8.2), (8, 193, 1904, 259, M['arch'] + 9.2, M['authority'] - .5),
         (12, 262, 462, 86, M['moving'] + .4, M['human'] - .4),
         (12, 104, 264, 60, M['pstop'] + .1, M['pstop'] + 5.1),
         (1734, 218, 170, 104, M['sensor_restarted'] + .1, M['recovery']),
         (1388, 104, 340, 268, M['recovery'] + .2, M['validated'] + 2.8), (1732, 108, 172, 54, M['validated'] + 2.4, M['ready_not_moving'] + 1.5),
         (12, 104, 264, 60, M['lockout_on'] + .1, M['lockout_on'] + 5.4), (1732, 108, 172, 54, M['lockout_on'] + .4, M['lockout_on'] + 5.4),
         (12, 104, 264, 60, M['estop_on'] + .1, M['estop_on'] + 5.0),
         (290, 114, 232, 30, M['replay'] + 1.6, M['replay'] + 6.6), (1504, 750, 400, 22, M['ai_done'] + .1, M['ai_done'] + 4.6),
         (8, 193, 1904, 259, M['tests'] + 1.3, M['end'] + .2)]
# hide the live control-tick rate on the Tests tab (no QNX timing figures in the video)
MASKS = [(514, 154, 76, 22, M['arch'], M['authority'] + .4), (514, 154, 76, 22, M['tests'] - .2, FOOT_END)]

inputs = ['-loop', '1', '-framerate', '30', '-t', f'{TITLE}', '-i', f'{A}/title_card.png',
          '-i', RAW,
          '-loop', '1', '-framerate', '30', '-t', f'{END}', '-i', f'{A}/end_card.png']
for name, *_ in LABELS:
    inputs += ['-loop', '1', '-framerate', '30', '-t', f'{LDUR}', '-i', f'{A}/label_{name}.png']
inputs += ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000']
AUD = 3 + len(LABELS)

f = []
f.append(f'[0:v]scale=out_range=tv,format=yuv420p,setsar=1,fade=t=in:st=0:d=0.6[title]')
chain = f'[1:v]trim=0:{FOOT_END},setpts=PTS-STARTPTS,fps=30,scale=in_range=pc:out_range=tv,format=yuv420p,setsar=1'
for (x, y, w, h, t0, t1) in MASKS:
    chain += f",drawbox=x={x}:y={y}:w={w}:h={h}:color=0x101829:t=fill:enable='between(t,{t0},{t1})'"
for (x, y, w, h, t0, t1) in BOXES:
    chain += f",drawbox=x={x-3}:y={y-3}:w={w+6}:h={h+6}:color={TEAL}@0.95:t=4:enable='between(t,{t0},{t1})'"
f.append(chain + '[f0]')
cur = 'f0'
for i, (name, t, x, y) in enumerate(LABELS):
    idx = 3 + i
    f.append(f'[{idx}:v]format=rgba,fade=t=in:st=0:d=0.3:alpha=1,fade=t=out:st={LDUR-0.3}:d=0.3:alpha=1,setpts=PTS-STARTPTS+{t}/TB[l{i}]')
    f.append(f"[{cur}][l{i}]overlay=x={x}:y={y}:eof_action=pass:enable='between(t,{t},{t+LDUR})'[f{i+1}]")
    cur = f'f{i+1}'
f.append(f'[2:v]scale=out_range=tv,format=yuv420p,setsar=1,fade=t=out:st={END-0.8}:d=0.8[endc]')
off1 = TITLE - XF
f.append(f'[title][{cur}]xfade=transition=fade:duration={XF}:offset={off1}[v1]')
off2 = off1 + FOOT_END - XF
f.append(f'[v1][endc]xfade=transition=fade:duration={XF}:offset={off2}[vout]')
total = off2 + END
cmd = ['ffmpeg', '-v', 'error', '-y'] + inputs + ['-filter_complex', ';'.join(f), '-map', '[vout]', '-map', f'{AUD}:a',
       '-t', f'{total:.3f}', '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
       '-r', '30', '-g', '60', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-movflags', '+faststart', OUT]
json.dump({'title_s': TITLE, 'end_s': END, 'xfade_s': XF, 'footage_offset_in_final_s': off1, 'footage_end_take_s': FOOT_END,
           'end_card_starts_final_s': off2, 'total_s': total, 'labels': LABELS, 'boxes': BOXES, 'masks': MASKS},
          open(f'{P}/recording/selected/edit_decisions.json', 'w'), indent=1)
open(f'{P}/recording/selected/ffmpeg_command.txt', 'w').write(' '.join(repr(c) if ' ' in c or ';' in c else c for c in cmd) + '\n')
print('total', round(total, 2), 'footage offset', off1)
subprocess.run(cmd, check=True)
print('wrote', OUT)
