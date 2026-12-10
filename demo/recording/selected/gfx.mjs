import { chromium } from 'playwright-core';
import fs from 'node:fs';
const OUT = process.argv[2];
const logo = 'data:image/png;base64,' + fs.readFileSync(process.argv[3]).toString('base64');
const font = "'Helvetica Neue', Helvetica, Arial, sans-serif";
const card = (lines) => `<html><body style="margin:0;width:1920px;height:1080px;background:radial-gradient(ellipse at 50% 40%,#12305a 0%,#0b1f3a 55%,#071427 100%);display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:${font};color:#fff">
<div style="width:300px;height:300px;border-radius:44px;background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 20px 60px rgba(0,0,0,.45)"><img src="${logo}" style="width:270px;height:270px"></div>
<div style="margin-top:46px;font-size:104px;font-weight:800;letter-spacing:-1px;color:#ffffff">Aisle<span style="color:#19C3A6">Guard</span></div>
<div style="margin-top:6px;font-size:44px;font-weight:500;color:#cfe3f5">Safety before motion.</div>
${lines}</body></html>`;
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' }); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.setContent(card(`<div style="margin-top:54px;font-size:26px;color:#8fb3d1;letter-spacing:.5px">Safety controller for autonomous warehouse robots · built on QNX 8.0</div><div style="position:absolute;bottom:40px;font-size:20px;color:#6d8fae">Engineering demonstrator · simulated robot and warehouse · not a certified safety product</div>`));
await p.screenshot({ path: `${OUT}/title_card.png` });
await p.setContent(card(`<div style="margin-top:56px;font-size:38px;font-weight:600;color:#FFB020;text-align:center;line-height:1.45">Every movement has a safety boundary.<br>Every failure has a controlled response.</div><div style="position:absolute;bottom:40px;font-size:20px;color:#6d8fae">Engineering demonstrator · not a certified safety product</div>`));
await p.screenshot({ path: `${OUT}/end_card.png` });
const labels = { arch:'QNX Architecture', authority:'Safety Authority', human:'Human Detection', sensor:'Sensor Failure', recovery:'Verified Recovery', lockout:'Persistent LOCKOUT', estop:'Emergency Stop', replay:'Incident Replay', audit:'Audit Evidence' };
for (const [k, t] of Object.entries(labels)) {
  await p.setViewportSize({ width: 640, height: 90 });
  await p.setContent(`<html><body style="margin:0;background:transparent"><div style="display:inline-flex;align-items:center;gap:14px;margin:10px;padding:14px 26px 14px 18px;border-radius:14px;background:rgba(7,20,39,.92);border:2px solid #19C3A6;font-family:${font};box-shadow:0 6px 20px rgba(0,0,0,.4)"><div style="width:12px;height:12px;border-radius:6px;background:#19C3A6"></div><div style="font-size:30px;font-weight:700;color:#fff;letter-spacing:.3px">${t}</div></div></body></html>`);
  const el = await p.$('div'); await el.screenshot({ path: `${OUT}/label_${k}.png`, omitBackground: true });
}
await b.close(); console.log('ok');
