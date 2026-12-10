// Records one continuous live take of the AisleGuard dashboard (real QNX behind it) as timestamped frames.
// Usage: node rec.mjs <outDir>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2]; fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
const API = 'http://127.0.0.1:7601';
const st = async () => (await fetch(API + '/api/state')).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(name, pred, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const s = await st(); try { if (s.qnx && pred(s)) return s; } catch {} await sleep(50); }
  const s = await st(); throw new Error(`TAKE FAILED: expected ${name}; QNX state ${s.qnx?.state}`);
}

const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const page = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await page.goto(API); await page.waitForTimeout(2000);

// pre-roll (not recorded): fresh start must be RECOVERY_VALIDATION 20/20; operator ACK -> READY
await waitFor('RECOVERY_VALIDATION at start', (s) => s.qnx.state === 'RECOVERY_VALIDATION' || s.qnx.state === 'READY', 20000);
if ((await st()).qnx.state !== 'READY') { await page.getByRole('button', { name: '✔ Operator ACK' }).click(); await waitFor('READY', (s) => s.qnx.state === 'READY'); }
const pre = await st();
if (pre.qnx.auth_v !== 0 || pre.sup.lockout || pre.qnx.estop) throw new Error('not a clean READY');

// visible pointer (headless Chrome draws none): a ring that moves to each control and pulses on click
await page.addStyleTag({ content: `#agcur{position:fixed;z-index:99999;left:960px;top:600px;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;border:3px solid #fff;background:rgba(25,195,166,.35);box-shadow:0 0 0 2px rgba(0,0,0,.5);pointer-events:none;transition:transform .15s}
#agcur.down{transform:scale(.6);background:rgba(255,176,32,.8)}` });
await page.evaluate(() => { const d = document.createElement('div'); d.id = 'agcur'; document.body.appendChild(d); });
let cur = { x: 960, y: 600 };
async function moveTo(x, y) {
  const n = 14;
  for (let i = 1; i <= n; i++) {
    const k = i / n, e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    const px = cur.x + (x - cur.x) * e, py = cur.y + (y - cur.y) * e;
    await page.evaluate(([a, c]) => { const d = document.getElementById('agcur'); d.style.left = a + 'px'; d.style.top = c + 'px'; }, [px, py]);
    await sleep(22);
  }
  cur = { x, y };
}
async function clickAt(x, y) {
  await moveTo(x, y);
  await page.evaluate(() => document.getElementById('agcur').classList.add('down')); await sleep(120);
  await page.mouse.click(x, y);
  await page.evaluate(() => document.getElementById('agcur').classList.remove('down'));
}
async function click(loc) { const bx = await loc.boundingBox(); if (!bx) throw new Error('control not visible'); await clickAt(bx.x + bx.width / 2, bx.y + bx.height / 2); }
const btn = (name) => page.getByRole('button', { name, exact: true });
async function confirmClick(name) { await click(btn(name)); await sleep(800); await click(page.getByRole('button', { name: '⚠ Click again to confirm' })); }
const tab = (re) => click(page.getByRole('button', { name: re }));

// screencast
const frames = []; const marks = []; const wall0 = Date.now() / 1000;
const cdp = await page.context().newCDPSession(page);
cdp.on('Page.screencastFrame', async (f) => {
  const ts = f.metadata.timestamp;
  const file = `frames/f${String(frames.length).padStart(6, '0')}.jpg`;
  fs.writeFileSync(path.join(OUT, file), Buffer.from(f.data, 'base64'));
  frames.push({ file, t: ts - wall0 });
  try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch {}
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
await sleep(400);
const now = () => Date.now() / 1000 - wall0;
const mark = (name, extra = {}) => { const m = { name, t: +now().toFixed(2), ...extra }; marks.push(m); console.log(m.t.toFixed(1).padStart(6), name, JSON.stringify(extra)); };
const facts = {};

try {
  mark('hook');                                   // Live tab, READY from QNX
  await moveTo(1000, 560); await sleep(6600);

  mark('arch'); await tab(/^Tests/);               // QNX proof: QNX 8.0 + pids
  const s0 = await st(); facts.pids = s0.sup.pids; facts.qnx = s0.link.gateway.qnx;
  await moveTo(1300, 560); await sleep(8000); await moveTo(1100, 640); await sleep(8500);

  mark('authority'); await tab(/^Live/); await sleep(500);
  await click(btn('▶ Start patrol'));
  const sm = await waitFor('MOVING', (s) => s.qnx.state === 'MOVING' && s.qnx.auth_v > 0);
  facts.auth_v = sm.qnx.auth_v; facts.v_cap = sm.qnx.v_cap;
  mark('moving', { auth_v: sm.qnx.auth_v }); await moveTo(300, 310); await sleep(11000);

  mark('human'); await click(btn('Place ahead'));
  const sp = await waitFor('PROTECTIVE_STOP', (s) => s.qnx.state === 'PROTECTIVE_STOP', 15000);
  mark('pstop', { dmin: sp.qnx.dmin }); await moveTo(340, 135); await sleep(4500);
  await click(btn('Clear')); await waitFor('MOVING after clear', (s) => s.qnx.state === 'MOVING'); mark('resumed'); await sleep(4000);

  mark('sensor'); const pid0 = (await st()).sup.pids[0];
  await click(btn('Crash sensor'));
  await waitFor('SENSOR_FAULT', (s) => s.qnx.state === 'SENSOR_FAULT' && s.qnx.auth_v === 0); mark('sensor_fault');
  const sr = await waitFor('sensor restarted', (s) => s.sup.pids[0] > 0 && s.sup.pids[0] !== pid0);
  mark('sensor_restarted', { from: pid0, to: sr.sup.pids[0] }); await moveTo(1660, 192); await sleep(5000);
  mark('recovery'); await moveTo(1600, 400);
  await waitFor('RECOVERY_VALIDATION', (s) => s.qnx.state === 'RECOVERY_VALIDATION', 15000); mark('validated'); await sleep(3500);
  await click(btn('✔ Operator ACK')); const ra = await waitFor('READY', (s) => s.qnx.state === 'READY');
  if (ra.qnx.auth_v !== 0) throw new Error('moved after ACK'); mark('ready_not_moving'); await sleep(4500);

  mark('lockout'); await confirmClick('Repeated crash ×4 (~10 s)');
  await waitFor('LOCKOUT', (s) => s.qnx.state === 'LOCKOUT' && s.sup.lockout, 30000); mark('lockout_on');
  facts.ack_disabled = await btn('✔ Operator ACK').isDisabled();
  await moveTo(1712, 135); await sleep(5500);
  await confirmClick('Operator LOCKOUT reset');
  await waitFor('validation after reset', (s) => s.qnx.state === 'RECOVERY_VALIDATION' && !s.sup.lockout, 20000); mark('lockout_validated'); await sleep(1500);
  await click(btn('✔ Operator ACK')); await waitFor('READY', (s) => s.qnx.state === 'READY'); mark('lockout_ready'); await sleep(3000);

  mark('estop'); await click(btn('⛔ E-STOP'));
  await waitFor('EMERGENCY_STOP', (s) => s.qnx.state === 'EMERGENCY_STOP' && s.qnx.estop); mark('estop_on'); await moveTo(340, 135); await sleep(4000);
  await click(btn('Reset E-stop'));
  await waitFor('validation after E-stop reset', (s) => s.qnx.state === 'RECOVERY_VALIDATION' && !s.qnx.estop, 15000); await sleep(1000);
  await click(btn('✔ Operator ACK')); await waitFor('READY', (s) => s.qnx.state === 'READY'); mark('estop_ready'); await sleep(2500);

  mark('replay'); await tab(/^Incident replay/); await sleep(900);
  const target = await page.evaluate(() => {
    const els = [...document.querySelectorAll('*')].filter((e) => /^\S+ · (\d+) events$/.test((e.textContent || '').trim()) || /· (\d+) events/.test(e.textContent || ''));
    let best = null, n = -1;
    for (const e of els) { const m = (e.textContent || '').match(/· (\d+) events/); const r = e.getBoundingClientRect(); if (m && r.height < 120 && r.height > 8 && +m[1] > n) { n = +m[1]; best = r; } }
    return best && { x: best.x + best.width / 2, y: best.y + best.height / 2, n };
  });
  if (!target) throw new Error('no incident to replay');
  await clickAt(target.x, target.y); facts.incident_events = target.n; await moveTo(820, 800); await sleep(2500);
  for (let i = 0; i < 4; i++) { await click(btn('step ▶')); await sleep(700); }
  mark('ai'); await click(btn('Explain with local AI'));
  const aiT0 = Date.now(); let ai = false;
  while (Date.now() - aiT0 < 30000) { if (await page.evaluate(() => /llama3\.2 · \d+ ms/.test(document.body.innerText))) { ai = true; break; } await sleep(250); }
  facts.ai = ai ? `answered in ${((Date.now() - aiT0) / 1000).toFixed(1)} s` : 'no answer within 30 s';
  mark('ai_done', { ai: facts.ai }); await sleep(5000);

  mark('audit'); await tab(/^Audit log/); await sleep(1200);
  await moveTo(960, 600); for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 180); await sleep(450); } await sleep(1500);
  mark('tests'); await tab(/^Tests/); await moveTo(1100, 640); await sleep(4500);
  mark('end');
  facts.ok = true;
} catch (e) {
  facts.ok = false; facts.error = String(e.message || e); console.error(facts.error); mark('aborted');
} finally {
  await sleep(300);
  try { await cdp.send('Page.stopScreencast'); } catch {}
  await sleep(300);
  fs.writeFileSync(path.join(OUT, 'take.json'), JSON.stringify({ frames, marks, facts, recorded: new Date().toISOString() }, null, 1));
  await b.close();
  console.log('frames', frames.length, 'duration', frames.length ? frames[frames.length - 1].t.toFixed(1) : 0, 'facts', JSON.stringify(facts));
  process.exit(facts.ok ? 0 : 1);
}
