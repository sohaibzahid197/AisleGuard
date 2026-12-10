// Renders the v2 video graphics: architecture slide (1920x1080) and big caption pills (transparent PNG).
import { chromium } from 'playwright-core';
const OUT = process.argv[2];
const font = "'Helvetica Neue', Helvetica, Arial, sans-serif";
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });

const box = (x, y, w, h, title, sub, prims, accent) => `
<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-radius:18px;background:rgba(255,255,255,.04);border:3px solid ${accent};padding:22px 26px;box-sizing:border-box">
  <div style="font-size:38px;font-weight:800;color:#fff">${title}</div>
  <div style="font-size:24px;color:#cfe3f5;margin-top:6px">${sub}</div>
  <div style="margin-top:16px;display:flex;flex-wrap:wrap;gap:10px">${prims.map((t) => `<span style="font-family:Menlo,monospace;font-size:21px;padding:6px 12px;border-radius:8px;background:rgba(25,195,166,.16);color:#7ff0dc">${t}</span>`).join('')}</div>
</div>`;
const arrow = (x1, y1, x2, y2, label, color = '#8fb3d1') => {
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy), ang = Math.atan2(dy, dx) * 180 / Math.PI;
  return `<div style="position:absolute;left:${x1}px;top:${y1}px;width:${len}px;height:4px;background:${color};transform-origin:0 50%;transform:rotate(${ang}deg)">
    <div style="position:absolute;right:-4px;top:-8px;width:0;height:0;border-left:18px solid ${color};border-top:10px solid transparent;border-bottom:10px solid transparent"></div></div>
    ${label ? `<div style="position:absolute;left:${(x1 + x2) / 2 - 150}px;top:${(y1 + y2) / 2 - 40}px;width:300px;text-align:center;font-size:21px;color:${color};font-family:Menlo,monospace">${label}</div>` : ''}`;
};

await p.setContent(`<html><body style="margin:0;width:1920px;height:1080px;position:relative;background:radial-gradient(ellipse at 50% 35%,#12305a 0%,#0b1f3a 55%,#071427 100%);font-family:${font};overflow:hidden">
<div style="position:absolute;left:80px;top:46px;font-size:52px;font-weight:800;color:#fff">Four processes on <span style="color:#19C3A6">QNX 8.0</span></div>
<div style="position:absolute;left:80px;top:116px;font-size:28px;color:#cfe3f5">Every motion decision is made here. The Mac only simulates the robot and <i>requests</i> speed.</div>
<div style="position:absolute;left:60px;top:190px;width:1360px;height:860px;border:2px dashed rgba(25,195,166,.55);border-radius:26px"></div>
<div style="position:absolute;left:90px;top:205px;font-size:22px;color:#7ff0dc;letter-spacing:1px">QNX 8.0 TARGET</div>
${box(480, 225, 600, 245, 'ag_supervisor', 'Starts, watches and restarts every process', ['posix_spawn', 'waitpid', 'FIFO 20', 'LOCKOUT on disk'], '#FFB020')}
${box(110, 570, 580, 235, 'ag_sensor', 'LiDAR driver as a resource manager', ['resmgr_attach', '/dev/robot_sensors', 'devctl', 'FIFO 16'], '#19C3A6')}
${box(810, 570, 580, 235, 'ag_safety', 'The only process that can authorise motion', ['MsgReceive/MsgReply', '50 ms timer pulse', 'FIFO 18'], '#19C3A6')}
${box(650, 860, 740, 165, 'ag_gateway', 'Only networked process', ['HMAC-SHA-256 handshake', 'allowlisted commands'], '#5aa9ff')}
${arrow(620, 472, 420, 565, '', '#FFB020')}
<div style="position:absolute;left:290px;top:490px;font-size:21px;color:#FFB020;font-family:Menlo,monospace">spawn / restart</div>
${arrow(940, 472, 1080, 565, '', '#FFB020')}
${arrow(806, 690, 696, 690, '', '#7ff0dc')}
<div style="position:absolute;left:640px;top:705px;width:220px;text-align:center;font-size:20px;color:#7ff0dc;font-family:Menlo,monospace">devctl<br>snapshot</div>
${arrow(1100, 856, 1100, 810, '', '#5aa9ff')}
<div style="position:absolute;left:1120px;top:818px;font-size:21px;color:#5aa9ff;font-family:Menlo,monospace">MsgSend</div>
<div style="position:absolute;left:1500px;top:600px;width:360px;height:260px;border-radius:18px;border:3px solid #6d8fae;padding:22px 26px;box-sizing:border-box;background:rgba(255,255,255,.03)">
  <div style="font-size:34px;font-weight:800;color:#fff">Mac</div>
  <div style="font-size:24px;color:#cfe3f5;margin-top:8px;line-height:1.35">Robot + warehouse simulator<br>Dashboard<br>Advisory local AI <span style="color:#FFB020">(no control path)</span></div>
</div>
${arrow(1496, 940, 1394, 940, '', '#5aa9ff')}
<div style="position:absolute;left:1440px;top:960px;width:420px;font-size:21px;color:#5aa9ff;font-family:Menlo,monospace">authenticated link</div>
</body></html>`);
await p.screenshot({ path: `${OUT}/arch.png` });

const caps = {
  pstop: ['PROTECTIVE STOP', 'stopped at a safe distance'],
  denied: ['QNX: MOTION DENIED', 'sensor driver killed'],
  restart: ['RESTART ≠ RECOVERY', '20 valid frames + operator ACK'],
  lockout: ['LOCKOUT', 'written to disk · ACK alone refused'],
  estop: ['E-STOP LATCHED', 'survives restarts'],
};
for (const [k, [t, s]] of Object.entries(caps)) {
  await p.setViewportSize({ width: 1100, height: 200 });
  await p.setContent(`<html><body style="margin:0;background:transparent"><div style="display:inline-block;margin:12px;padding:18px 40px;border-radius:20px;background:rgba(7,20,39,.94);border:3px solid ${k === 'pstop' || k === 'restart' ? '#19C3A6' : '#FF5A5F'};box-shadow:0 10px 30px rgba(0,0,0,.5);font-family:${font};text-align:center">
  <div style="font-size:58px;font-weight:900;color:#fff;letter-spacing:1px">${t}</div><div style="font-size:28px;color:#cfe3f5;margin-top:4px">${s}</div></div></body></html>`);
  const el = await p.$('div'); await el.screenshot({ path: `${OUT}/cap_${k}.png`, omitBackground: true });
}
await b.close(); console.log('ok');
