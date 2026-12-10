import json,sys,os
d=sys.argv[1]; j=json.load(open(f'{d}/take.json')); fr=[f for f in j['frames'] if f['t']>=0]
with open(f'{d}/concat.txt','w') as o:
  for a,b in zip(fr,fr[1:]+[None]):
    o.write(f"file '{os.path.abspath(d)}/{a['file']}'\n")
    o.write(f"duration {max(0.001,(b['t'] if b else a['t']+0.1)-a['t']):.4f}\n")
  o.write(f"file '{os.path.abspath(d)}/{fr[-1]['file']}'\n")
print(len(fr), fr[0]['t'], fr[-1]['t'])
