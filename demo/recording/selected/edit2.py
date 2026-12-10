#!/usr/bin/env python3
"""AisleGuard video v2: live take 4 + zooms, big captions, architecture slide, live QNX shell segment, narration.

Nothing in the footage is altered: zooms only enlarge real frames, captions and boxes sit on top, and the QNX shell
segment is a real capture from the target (demo/recording/evidence/qnx_shell_capture_2026-12-11.txt) placed between
two parts of the take, with a cross-fade. Usage: python3 edit2.py [out.mp4]
"""
import json, os, subprocess, sys

D = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))          # demo/
RAW = f'{D}/recording/raw/take4_live_full_run_with_logo_SELECTED.mp4'
M = {m['name']: m['t'] for m in json.load(open(f'{D}/recording/raw/take4_marks_and_facts.json'))['marks']}
A = f'{D}/assets'; VO = f'{D}/voiceover/clean'
OUT = sys.argv[1] if len(sys.argv) > 1 else f'{D}/recording/exports/AISLEGUARD_FINAL_VIDEO_V2.mp4'
TMP = f'{D}/recording/exports/_v2_tmp'; os.makedirs(TMP, exist_ok=True)

TITLE, END, XF = 10.0, 12.4, 0.6
FOOT_END = M['end'] + 0.5
INS = M['lockout'] - 0.3                      # the QNX shell segment goes here (after the sensor recovery)
TERM = [3.6, 3.6, 4.2, 4.6]                   # seconds per shell screen
TXF = 0.5                                     # cross-fade into / out of the shell segment
TD = sum(TERM)

def run(cmd): subprocess.run(['ffmpeg', '-v', 'error', '-y'] + cmd, check=True)

# ---------- 1. footage in take time: masks, boxes, zooms, captions, architecture slide, labels ----------
TEAL = '0x19C3A6'
BOXES = [(8, 193, 1904, 259, M['arch'] + 11.0, M['authority'] - .5),
         (12, 262, 462, 86, M['moving'] + .4, M['human'] - .4),
         (1734, 218, 170, 104, M['sensor_restarted'] + 2.2, M['recovery']),
         (1388, 104, 340, 268, M['recovery'] + .2, M['validated'] + 2.8), (1732, 108, 172, 54, M['validated'] + 2.4, M['ready_not_moving'] + 1.5),
         (1732, 108, 172, 54, M['lockout_on'] + 4.6, M['lockout_on'] + 7.0),
         (290, 114, 232, 30, M['replay'] + 1.6, M['replay'] + 6.6), (1504, 750, 400, 22, M['ai_done'] + .1, M['ai_done'] + 4.6),
         (8, 193, 1904, 259, M['tests'] + 1.3, M['end'] + .2)]
MASKS = [(514, 154, 150, 22, M['arch'], M['authority'] + .4), (514, 154, 150, 22, M['tests'] - .2, FOOT_END)]
# no live QNX timing values on screen (licence rule): QNX rx age and sensor frame age, while the Live tab shows
LK0, LK1 = 77.6, 86.2   # LOCKOUT banner shown (take time): panel A shifts down by 60 px
for (t0, t1) in [(0, M['arch']), (M['authority'], LK0), (LK1, M['replay'] - .05)]:
    MASKS += [(246, 186, 130, 38, t0, t1)]
MASKS += [(246, 246, 130, 38, LK0, LK1)]
for (t0, t1) in [(0, M['arch']), (M['authority'], M['replay'] - .05)]:
    MASKS += [(1060, 988, 200, 40, t0, t1)]
# zoom windows (start, end, zoom, centre x, centre y): state badge + robot, enlarged so they read at normal size
ZOOMS = [(M['pstop'] - .3, M['pstop'] + 4.2, 1.6, 600, 400),
         (M['sensor_fault'] - .2, M['sensor_fault'] + 2.6, 1.6, 600, 400),
         (M['lockout_on'] - .2, M['lockout_on'] + 4.4, 1.6, 600, 400),
         (M['estop_on'] - .2, M['estop_on'] + 3.6, 1.6, 600, 400)]
CAPS = [('pstop', M['pstop'] + .3, M['pstop'] + 4.0), ('denied', M['sensor_fault'] + .2, M['sensor_fault'] + 3.4),
        ('restart', M['recovery'] + .4, M['validated'] + 3.0), ('lockout', M['lockout_on'] + .3, M['lockout_on'] + 4.4),
        ('estop', M['estop_on'] + .3, M['estop_on'] + 3.6)]
CAPW = {'pstop': 643, 'denied': 739, 'restart': 755, 'lockout': 605, 'estop': 521}
LW = {'arch': 329, 'audit': 293, 'authority': 308, 'estop': 315, 'human': 328, 'lockout': 382, 'recovery': 330, 'replay': 301, 'sensor': 284}
LABELS = [('arch', M['arch'] + .3, 24, 985), ('authority', M['authority'] + .3, 24, 985), ('human', M['human'] + .3, 24, 985),
          ('sensor', M['sensor'] + .3, 24, 985), ('recovery', M['recovery'] + .2, 24, 985), ('lockout', M['lockout'] + .3, 24, 985),
          ('estop', M['estop'] + .3, 24, 985), ('replay', M['replay'] + .3, 300, 755), ('audit', M['audit'] + .3, 1920 - 293 - 24, 985)]
LDUR = 4.5
ARCH = (M['arch'] + .8, M['arch'] + 11.0)

def ramp(a, b, r=0.6):
    return f'clip((it-{a:.3f})/{r},0,1)*clip(({b:.3f}-it)/{r},0,1)'
zexpr = '1' + ''.join(f'+{z-1:.2f}*{ramp(a, b)}' for a, b, z, cx, cy in ZOOMS)
xexpr = ''.join(f'if(between(it,{a-.7:.3f},{b+.7:.3f}),{cx}-iw/zoom/2,' for a, b, z, cx, cy in ZOOMS) + 'iw/2-iw/zoom/2' + ')' * len(ZOOMS)
yexpr = ''.join(f'if(between(it,{a-.7:.3f},{b+.7:.3f}),{cy}-ih/zoom/2,' for a, b, z, cx, cy in ZOOMS) + 'ih/2-ih/zoom/2' + ')' * len(ZOOMS)

inp = ['-i', RAW, '-loop', '1', '-framerate', '30', '-t', f'{ARCH[1]-ARCH[0]:.2f}', '-i', f'{A}/arch.png']
for k, *_ in CAPS: inp += ['-loop', '1', '-framerate', '30', '-t', '6', '-i', f'{A}/cap_{k}.png']
for k, *_ in LABELS: inp += ['-loop', '1', '-framerate', '30', '-t', f'{LDUR}', '-i', f'{A}/label_{k}.png']
f = []
c = f'[0:v]trim=0:{FOOT_END},setpts=PTS-STARTPTS,fps=30,scale=in_range=pc:out_range=tv,format=yuv420p,setsar=1'
for (x, y, w, h, t0, t1) in MASKS: c += f",drawbox=x={x}:y={y}:w={w}:h={h}:color=0x101829:t=fill:enable='between(t,{t0},{t1})'"
for (x, y, w, h, t0, t1) in BOXES: c += f",drawbox=x={x-3}:y={y-3}:w={w+6}:h={h+6}:color={TEAL}@0.95:t=4:enable='between(t,{t0},{t1})'"
c += f",zoompan=z='{zexpr}':x='{xexpr}':y='{yexpr}':d=1:s=1920x1080:fps=30,setsar=1"
f.append(c + '[z0]')
f.append(f"[1:v]format=rgba,fade=t=in:st=0:d=0.4:alpha=1,fade=t=out:st={ARCH[1]-ARCH[0]-0.4:.2f}:d=0.4:alpha=1,setpts=PTS-STARTPTS+{ARCH[0]}/TB[arch]")
f.append(f"[z0][arch]overlay=0:0:eof_action=pass:enable='between(t,{ARCH[0]},{ARCH[1]})'[a0]")
cur = 'a0'
for i, (k, t0, t1) in enumerate(CAPS):
    f.append(f"[{2+i}:v]format=rgba,fade=t=in:st=0:d=0.25:alpha=1,fade=t=out:st={t1-t0-0.25:.2f}:d=0.25:alpha=1,setpts=PTS-STARTPTS+{t0}/TB[c{i}]")
    f.append(f"[{cur}][c{i}]overlay=x={(1920-CAPW[k])//2}:y=820:eof_action=pass:enable='between(t,{t0},{t1})'[k{i}]"); cur = f'k{i}'
base = 2 + len(CAPS)
for i, (k, t, x, y) in enumerate(LABELS):
    f.append(f'[{base+i}:v]format=rgba,fade=t=in:st=0:d=0.3:alpha=1,fade=t=out:st={LDUR-0.3}:d=0.3:alpha=1,setpts=PTS-STARTPTS+{t}/TB[l{i}]')
    f.append(f"[{cur}][l{i}]overlay=x={x}:y={y}:eof_action=pass:enable='between(t,{t},{t+LDUR})'[g{i}]"); cur = f'g{i}'
FOOT = f'{TMP}/foot.mp4'
run(inp + ['-filter_complex', ';'.join(f), '-map', f'[{cur}]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-pix_fmt', 'yuv420p', '-r', '30', FOOT])

# ---------- 2. live QNX shell segment (real capture, 4 progressive screens) ----------
inp = []; f = []
for i, d in enumerate(TERM): inp += ['-loop', '1', '-framerate', '30', '-t', f'{d + (0.4 if i < len(TERM)-1 else 0)}', '-i', f'{A}/term_{i}.png']
prev, off = '0:v', 0.0
for i in range(1, len(TERM)):
    off += TERM[i-1]
    f.append(f'[{prev}]' if prev == '0:v' else f'[{prev}]')
    f[-1] = f"[{prev}][{i}:v]xfade=transition=fade:duration=0.4:offset={off:.2f}[t{i}]"; prev = f't{i}'
TERMV = f'{TMP}/term.mp4'
run(inp + ['-filter_complex', ';'.join(f) + f';[{prev}]scale=out_range=tv,format=yuv420p,setsar=1[o]', '-map', '[o]', '-t', f'{TD:.2f}',
           '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-r', '30', TERMV])

# ---------- 3. assemble: title | take part A | shell | take part B | end card ----------
f = [f'[0:v]scale=out_range=tv,format=yuv420p,setsar=1,fps=30,settb=1/30,fade=t=in:st=0:d=0.6[title]',
     f'[1:v]split[fa][fb]', f'[fa]trim=0:{INS},setpts=PTS-STARTPTS,fps=30,settb=1/30[pa]', f'[fb]trim={INS}:{FOOT_END},setpts=PTS-STARTPTS,fps=30,settb=1/30[pb]',
     f'[2:v]setpts=PTS-STARTPTS,fps=30,settb=1/30[tm]', f'[3:v]scale=out_range=tv,format=yuv420p,setsar=1,fps=30,settb=1/30,fade=t=out:st={END-0.8}:d=0.8[endc]']
o1 = TITLE - XF;                     f.append(f'[title][pa]xfade=transition=fade:duration={XF}:offset={o1}[v1]')
o2 = o1 + INS - TXF;                 f.append(f'[v1][tm]xfade=transition=fade:duration={TXF}:offset={o2:.3f}[v2]')
o3 = o2 + TD - TXF;                  f.append(f'[v2][pb]xfade=transition=fade:duration={TXF}:offset={o3:.3f}[v3]')
o4 = o3 + (FOOT_END - INS) - XF;     f.append(f'[v3][endc]xfade=transition=fade:duration={XF}:offset={o4:.3f}[vout]')
total = o4 + END
SHIFT = TD - 2 * TXF                 # how much later every take event after INS appears

def final(take_t): return take_t + o1 + (SHIFT if take_t >= INS else 0)

# narration: clip -> start time in the final video (seconds). A1-A5 sit before the shell segment, A6+ after it.
P = {1: 0.5, 2: 21.0, 3: 37.6, 4: 46.6, 5: 61.2}
P.update({k: v + SHIFT for k, v in {6: 84.5, 7: 101.3, 8: 117.0, 9: 137.8, 10: 145.5, 11: 154.6}.items()})
EXTRA = {'N1a': 78.6, 'N1b': 88.9, 'N2': 109.5, 'N3': 127.0, 'N4': 144.6}   # final-video times: QNX shell (2 parts); LOCKOUT reset; replay; audit
clips = [(f'{VO}/A{k}.wav', t) for k, t in P.items()] + [(f'{VO}/{k}.wav', t) for k, t in EXTRA.items() if os.path.exists(f'{VO}/{k}.wav')]
inp = ['-loop', '1', '-framerate', '30', '-t', f'{TITLE}', '-i', f'{A}/title_card.png', '-i', FOOT, '-i', TERMV,
       '-loop', '1', '-framerate', '30', '-t', f'{END}', '-i', f'{A}/end_card.png']
for path, t in clips: inp += ['-i', path]
for i, (path, t) in enumerate(clips): f.append(f'[{4+i}:a]adelay={int(t*1000)}:all=1[a{i}]')
f.append(''.join(f'[a{i}]' for i in range(len(clips))) + f'amix=inputs={len(clips)}:normalize=0,apad,aformat=channel_layouts=stereo[aout]')
run(inp + ['-filter_complex', ';'.join(f), '-map', '[vout]', '-map', '[aout]', '-t', f'{total:.3f}',
           '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', '30', '-g', '60',
           '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
           '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', OUT])
json.dump({'total_s': round(total, 3), 'insert_take_s': INS, 'shell_final_s': [round(o2, 2), round(o2 + TD, 2)], 'shift_s': SHIFT,
           'end_card_final_s': round(o4, 2), 'narration_final_s': {os.path.basename(p): round(t, 2) for p, t in clips},
           'zooms_take_s': ZOOMS, 'captions_take_s': CAPS, 'arch_take_s': ARCH},
          open(f'{D}/recording/selected/edit2_decisions.json', 'w'), indent=1)
print('total', round(total, 2), 'shell at', round(o2, 2), 'N1a at', EXTRA['N1a'], 'N2 at', round(EXTRA['N2'], 2), 'end card', round(o4, 2))
