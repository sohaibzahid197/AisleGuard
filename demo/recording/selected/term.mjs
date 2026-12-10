// Renders the captured QNX shell session (term.txt, real output) as 4 progressive 1920x1080 terminal screens.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const [, , TXT, OUT] = process.argv;
const raw = fs.readFileSync(TXT, 'utf8').trim().split('\n');
// group into blocks: each "### cmd" + its output
const blocks = []; for (const l of raw) { if (l.startsWith('### ')) blocks.push({ cmd: l.slice(4), out: [] }); else blocks.at(-1).out.push(l.trimEnd()); }
// the load test prints raw tick counters; show only its PASS/FAIL verdict (no timing figures in the video)
const lt = blocks.find((b) => b.cmd.startsWith('on -p 22f')); lt.out = lt.out.filter((l) => /^(PASS|FAIL)/.test(l));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const before = blocks[1].out.find((l) => /ag_sensor/.test(l)).trim().split(/\s+/)[0];
const line = (l) => {
  l = l.replace(/ age_ms=\d+/, ''); // no live timing values on screen
  let h = esc(l);
  if (/ag_sensor/.test(l)) h = `<span style="background:rgba(255,176,32,.25);color:#FFD27A">${h}</span>`;
  if (/RECOVERY_PENDING|authorised v=0\.00/.test(l)) h = `<span style="color:#FF8A8D">${h}</span>`;
  if (/^PASS/.test(l)) h = `<span style="color:#5EF2C8;font-weight:700">${h}</span>`;
  return h;
};
const font = "'Helvetica Neue', Helvetica, Arial, sans-serif";
const stages = [[0, 1], [0, 1, 2, 3], [0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 5]];
const notes = ['Real QNX 8.0 target: the four AisleGuard processes', 'Sensor driver killed for real: QNX denies motion at once',
  `Supervisor started a new sensor process (pid ${before} → 28799001)`, 'Lower-priority load on both CPUs: our pass/fail test still passes'];
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
for (let i = 0; i < stages.length; i++) {
  const body = stages[i].map((k) => `<div style="color:#7ff0dc"># ${esc(blocks[k].cmd)}</div>` + blocks[k].out.map((l) => `<div>${line(l) || '&nbsp;'}</div>`).join('')).join('');
  await p.setContent(`<html><body style="margin:0;width:1920px;height:1080px;background:#071427;font-family:${font}">
  <div style="position:absolute;left:70px;top:40px;right:70px;height:70px;display:flex;align-items:center;gap:18px">
    <div style="padding:8px 18px;border-radius:10px;background:#19C3A6;color:#071427;font-weight:800;font-size:26px">LIVE QNX SHELL</div>
    <div style="font-size:30px;color:#fff;font-weight:700">${notes[i]}</div></div>
  <div style="position:absolute;left:70px;top:130px;right:70px;bottom:60px;border-radius:18px;background:#0b0f14;border:2px solid #22303f;padding:24px 36px;box-sizing:border-box;overflow:hidden">
    <div style="font-family:Menlo,Monaco,monospace;font-size:24px;line-height:1.3;color:#d7e3ee;white-space:pre">${body}</div></div>
  </body></html>`);
  await p.screenshot({ path: `${OUT}/term_${i}.png` });
}
await b.close(); console.log('ok', before);
