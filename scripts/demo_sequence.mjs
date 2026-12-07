#!/usr/bin/env node
// AisleGuard demo sequence: drives the running system ONLY through the same allowlisted API the dashboard uses,
// narrates each step, and checks that QNX produced the expected safety response. It never sends ACK unless QNX
// itself reports RECOVERY_VALIDATION, and it exits non-zero if any expected safety response does not appear,
// so a demo can never silently hide or bypass a fault.
//   node scripts/demo_sequence.mjs            paced for recording (pauses between steps)
//   node scripts/demo_sequence.mjs --fast     same checks, minimal pauses (used by the regression runner)
// SPDX-License-Identifier: Apache-2.0
const B = process.env.AG_URL ?? 'http://127.0.0.1:7601';
const FAST = process.argv.includes('--fast');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pause = (ms) => sleep(FAST ? Math.min(ms, 300) : ms);
const t0 = Date.now();
const log = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s] ${s}`);
const st = async () => (await fetch(B + '/api/state')).json();
async function act(action, params = {}) {
  const r = await fetch(B + '/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...params }) });
  return { code: r.status, ...(await r.json()) };
}
async function waitFor(pred, ms, what) {
  const end = Date.now() + ms; let s;
  while (Date.now() < end) { s = await st(); if (s.qnx && pred(s)) return s; await sleep(50); }
  throw new Error(`expected safety response not seen: ${what} (last QNX state ${s?.qnx?.state ?? 'OFFLINE'})`);
}
const q = (s) => `QNX ${s.qnx.state} (${s.qnx.reason}/${s.qnx.sensor_reason}) auth v=${s.qnx.auth_v} plant v=${s.plant.v.toFixed(2)}`;
async function ackWhenQnxSaysSo() {
  const s = await waitFor((x) => x.qnx.state === 'RECOVERY_VALIDATION', 25000, 'RECOVERY_VALIDATION (20 fresh valid frames)');
  log(`  ${q(s)} -> operator ACK requested by QNX`);
  const r = await act('ack');
  if (!r.ok) throw new Error('ACK rejected by QNX: ' + r.result);
  return waitFor((x) => x.qnx.state === 'READY', 3000, 'READY after ACK');
}

try {
  const s0 = await st();
  if (!s0.link?.connected || !s0.qnx) throw new Error('QNX gateway not connected: start QNX (scripts/qnx_start.sh) and the bridge first');
  log(`Connected to QNX gateway pid ${s0.link.gateway?.gateway_pid} (${s0.link.gateway?.qnx}); controller pid ${s0.qnx.boot}; v_max ${s0.qnx.params.v_max} m/s`);
  await act('autopilot_stop'); await act('clear_obstacles'); await act('reset_robot');
  if (s0.sup?.lockout) { log('System starts in LOCKOUT (persisted): operator LOCKOUT reset'); await act('lockout_reset'); }
  if (s0.qnx.estop) { log('E-stop latched from before: operator reset'); await act('reset_estop'); }
  if ((await st()).qnx.state !== 'READY') { log('1. Start-up: QNX validates the sensor stream before anything may move'); await ackWhenQnxSaysSo(); }
  log('1. READY. Start route patrol (the autopilot only REQUESTS motion)');
  await act('autopilot_start', { cruise: 0.6 });
  let s = await waitFor((x) => x.qnx.state === 'MOVING', 8000, 'MOVING');
  log(`   ${q(s)}`); await pause(4000);

  log('2. A worker steps into the aisle ahead');
  await act('obstacle_ahead', { distance: 2.0, kind: 'person' });
  s = await waitFor((x) => ['SLOWDOWN', 'PROTECTIVE_STOP'].includes(x.qnx.state), 5000, 'SLOWDOWN or PROTECTIVE_STOP');
  log(`   ${q(s)}`);
  s = await waitFor((x) => x.qnx.state === 'PROTECTIVE_STOP', 10000, 'PROTECTIVE_STOP');
  await waitFor((x) => Math.abs(x.plant.v) < 0.01, 3000, 'robot standing still');
  log(`   ${q(await st())} -> stopped, no contact (bumper=${(await st()).plant.bumper})`); await pause(3000);
  log('   Worker leaves the aisle');
  await act('clear_obstacles');
  s = await waitFor((x) => x.qnx.state === 'MOVING', 8000, 'MOVING again');
  log(`   ${q(s)}`); await pause(3000);

  log('3. SIMULATED FAULT: the LiDAR driver process (ag_sensor) is killed on QNX');
  const pid0 = s.sup.pids[0];
  await act('crash', { child: 'sensor' });
  s = await waitFor((x) => x.qnx.state === 'SENSOR_FAULT', 3000, 'SENSOR_FAULT');
  log(`   ${q(s)}`);
  s = await waitFor((x) => x.sup.pids[0] > 0 && x.sup.pids[0] !== pid0, 10000, 'supervisor restart of ag_sensor');
  log(`   ag_supervisor restarted ag_sensor: pid ${pid0} -> ${s.sup.pids[0]}; QNX still denies motion: ${q(s)}`);
  await act('autopilot_stop');
  await ackWhenQnxSaysSo();
  log(`   ${q(await st())}`); await pause(2000);

  log('4. SIMULATED FAULT: ag_sensor crashes 4 times within 60 s');
  const r = await act('repeated_crash', { count: 4 });
  if (!r.ok) throw new Error('repeated crash failed');
  s = await waitFor((x) => x.sup.lockout === 1 && x.qnx.state === 'LOCKOUT', 15000, 'LOCKOUT');
  log(`   ${q(s)}; supervisor failures ${s.sup.failures}/${s.sup.max_failures} in ${s.sup.window_s}s, sensor not restarted (pid ${s.sup.pids[0]})`);
  const nak = await act('ack');
  log(`   ACK alone -> ${nak.ok ? 'ACCEPTED (unexpected!)' : 'rejected by QNX: ' + nak.result}`);
  if (nak.ok) throw new Error('ACK must not clear LOCKOUT');
  await pause(3000);
  log('   Operator LOCKOUT reset (supervisor), then full re-validation + ACK');
  await act('lockout_reset');
  await ackWhenQnxSaysSo();
  log(`   ${q(await st())}`);

  const inc = await (await fetch(B + '/api/incidents')).json();
  const ev = await (await fetch(B + '/api/events')).json();
  log(`5. Audit trail: ${ev.length} QNX events recorded, ${inc.length} incidents (see Incident replay / Audit log tabs)`);
  log('Demo sequence complete: every safety response above was decided and reported by QNX.');
  process.exit(0);
} catch (e) {
  log('DEMO CHECK FAILED: ' + e.message);
  process.exit(1);
}
