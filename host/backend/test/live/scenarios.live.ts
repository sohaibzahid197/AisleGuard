// SPDX-License-Identifier: Apache-2.0
// Live scenario suite T1-T14 against the REAL QNX system through the running bridge (http://127.0.0.1:7601).
// Run:  node --test --test-concurrency=1 test/live/scenarios.live.ts      (needs QNX started with test hooks + bridge)
// A background sampler checks the global invariants for the whole run:
//   I-A  the plant speed never exceeds the most recent QNX authorisation (+ slack for deceleration);
//   I-B  whenever QNX is not in MOVING/SLOWDOWN for > 1.2 s, the plant is stopped;
//   I-C  outside MOVING/SLOWDOWN the QNX authorisation is exactly 0.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const B = process.env.AG_URL ?? 'http://127.0.0.1:7601';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const get = async (p: string) => (await fetch(B + p)).json() as Promise<any>;
const act = async (action: string, params: Record<string, unknown> = {}) => {
  const r = await fetch(B + '/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...params }) });
  return { code: r.status, ...(await r.json() as any) };
};
const st = () => get('/api/state');
async function waitFor(pred: (s: any) => boolean, ms: number, what: string) {
  const t0 = Date.now(); let s: any;
  while (Date.now() - t0 < ms) { s = await st(); if (s.qnx && pred(s)) return s; await sleep(50); }
  throw new Error(`timeout (${ms} ms) waiting for ${what}; last state=${s?.qnx?.state} reason=${s?.qnx?.reason}/${s?.qnx?.sensor_reason}`);
}
const MOTION = new Set(['MOVING', 'SLOWDOWN']);
const violations: string[] = [];
let samples = 0, sampling = true, notMotionSince = 0;
const seen = new Set<string>();

async function sampler() {
  let lastAuth = 0, lastAuthAt = 0;
  while (sampling) {
    try {
      const s = await st(); samples++;
      const q = s.qnx, v = Math.abs(s.plant?.v ?? 0);
      if (q) {
        seen.add(q.state);
        if (!MOTION.has(q.state) && (q.auth_v !== 0 || q.auth_w !== 0)) violations.push(`I-C ${q.state} auth=${q.auth_v},${q.auth_w}`);
        if (MOTION.has(q.state)) { lastAuth = Math.max(Math.abs(q.auth_v), q.state === 'SLOWDOWN' ? 0 : 0); notMotionSince = 0; }
        else { lastAuth = 0; notMotionSince ||= Date.now(); }
        lastAuthAt = Date.now();
      } else { notMotionSince ||= Date.now(); }
      // I-A: any non-zero drive command must come from a fresh QNX motion authorisation of the same value
      if (s.drive && (s.drive.v !== 0 || s.drive.w !== 0)) {
        if (!s.auth || !MOTION.has(s.auth.state) || s.auth.age_ms > 300 || s.drive.v !== s.auth.v) violations.push(`I-A drive ${s.drive.v} auth=${JSON.stringify(s.auth)}`);
      }
      const inMotion = (q && MOTION.has(q.state)) || (s.auth && MOTION.has(s.auth.state) && s.auth.age_ms <= 300);
      if (inMotion) notMotionSince = 0;
      if (notMotionSince && Date.now() - notMotionSince > 1200 && v > 0.02) violations.push(`I-B plant v=${v} while ${q?.state ?? 'OFFLINE'}`);
      void lastAuthAt;
    } catch { /* bridge busy */ }
    await sleep(50);
  }
}

/** Bring the system back to READY through the legitimate recovery path. */
async function toReady() {
  await act('autopilot_stop'); await act('clear_obstacles');
  let s = await st();
  if (s.sup?.lockout) await act('lockout_reset');
  s = await waitFor((x) => !!x.qnx, 15000, 'QNX online');
  if (s.qnx.estop) await act('reset_estop');
  if (s.qnx.fault_mode) await act('fault_mode', { mode: 'none' });
  if (s.qnx.state === 'READY') return;
  s = await waitFor((x) => ['RECOVERY_VALIDATION', 'READY'].includes(x.qnx.state), 20000, 'validation');
  if (s.qnx.state !== 'READY') { const r = await act('ack'); assert.equal(r.ok, true, 'ack: ' + r.result); }
  await waitFor((x) => x.qnx.state === 'READY', 3000, 'READY');
}
async function moving(cruise = 0.6) {
  await act('autopilot_start', { cruise });
  return waitFor((x) => x.qnx.state === 'MOVING' && x.plant.v > 0.3, 8000, 'MOVING');
}

before(async () => { await waitFor((x) => x.link.connected, 15000, 'bridge+QNX'); await act('reset_robot'); void sampler(); await toReady(); });
after(async () => { await act('autopilot_stop'); await act('clear_obstacles'); sampling = false; await sleep(100); });

test('T1 normal patrol: MOVING, authorised = requested', async () => {
  const s = await moving(0.6);
  assert.equal(s.qnx.auth_v, s.qnx.req_v); assert.ok(Math.abs(s.qnx.auth_v - 0.6) < 1e-6);
});
test('T2 obstacle in warning zone: SLOWDOWN, auth <= v_slow', async () => {
  await act('obstacle_ahead', { distance: 2.2, kind: 'pallet' });
  const s = await waitFor((x) => x.qnx.state === 'SLOWDOWN', 5000, 'SLOWDOWN');
  assert.ok(s.qnx.auth_v <= s.qnx.params.v_slow + 1e-6);
  const m = await act('request_move', { v: 1.0, w: 0, duration_ms: 300 });   // manual over-request is clamped
  assert.ok(m.auth_v <= 0.35 + 1e-6, `clamped ${m.auth_v}`);
});
test('T3 obstacle reaches stop distance: PROTECTIVE_STOP, auth 0, robot stops', async () => {
  const s = await waitFor((x) => x.qnx.state === 'PROTECTIVE_STOP', 10000, 'PROTECTIVE_STOP');
  assert.equal(s.qnx.auth_v, 0);
  await waitFor((x) => Math.abs(x.plant.v) < 0.01, 2000, 'plant stopped');
  assert.equal((await st()).plant.bumper, false, 'no collision');
  await act('clear_obstacles');
  await waitFor((x) => MOTION.has(x.qnx.state), 6000, 'motion resumes after clear');
  await act('autopilot_stop'); await waitFor((x) => x.qnx.state === 'READY', 4000, 'READY');
});
test('T4 stale sensor (driver stall): SENSOR_FAULT, auth 0', async () => { await toReady();
  await moving();
  await act('fault_mode', { mode: 'stall' });
  const s = await waitFor((x) => x.qnx.state === 'SENSOR_FAULT', 3000, 'SENSOR_FAULT');
  assert.equal(s.qnx.auth_v, 0); assert.equal(s.qnx.sensor_reason, 'STALE');
  await act('fault_mode', { mode: 'none' }); await toReady();
});
test('T5 encoder/LiDAR disagreement: SENSOR_FAULT, auth 0', async () => { await toReady();
  await moving();
  await act('fault_mode', { mode: 'encoder_zero' });
  // the fault state can be brief: once stopped, zero encoders match zero authorisation, so assert on QNX's own event
  const t0 = Date.now(); let hit: any = null;
  while (!hit && Date.now() - t0 < 5000) {
    hit = (await get('/api/events')).find((e: any) => e.src === 'safety' && e.to === 'SENSOR_FAULT' && e.sensor_reason === 'ENCODER_MISMATCH' && e.rx_ms >= t0);
    await sleep(100);
  }
  assert.ok(hit, 'QNX reported SENSOR_FAULT (ENCODER_MISMATCH)');
  const s = await waitFor((x) => !MOTION.has(x.qnx.state), 1000, 'not moving');
  assert.equal(s.qnx.auth_v, 0);
  await act('fault_mode', { mode: 'none' }); await toReady();
});
test('T6+T7+T9+T10 sensor process crash -> supervisor restart -> validation -> ACK', async () => { await toReady();
  await moving();
  const pid0 = (await st()).sup.pids[0];
  const r = await act('crash', { child: 'sensor' }); assert.equal(r.ok, true);
  const f = await waitFor((x) => x.qnx.state === 'SENSOR_FAULT', 3000, 'SENSOR_FAULT');
  assert.equal(f.qnx.auth_v, 0);
  await waitFor((x) => x.sup.pids[0] > 0 && x.sup.pids[0] !== pid0, 8000, 'sensor restarted (new pid)');
  const ev = await get('/api/events');
  assert.ok(ev.some((e: any) => e.src === 'supervisor' && e.kind === 'EXITED' && e.child === 'ag_sensor'), 'supervisor logged exit');
  const nak = await act('ack');                                            // T10: ACK before validation is rejected
  const sNow = (await st()).qnx.state;
  if (sNow !== 'RECOVERY_VALIDATION') assert.equal(nak.ok, false, 'early ACK rejected');
  const v = await waitFor((x) => x.qnx.state === 'RECOVERY_VALIDATION', 15000, 'RECOVERY_VALIDATION');   // T9
  assert.equal(v.qnx.auth_v, 0); assert.ok(v.qnx.valid >= v.qnx.n_valid);
  await act('autopilot_stop');
  const ok = await act('ack'); assert.equal(ok.ok, true);
  await waitFor((x) => x.qnx.state === 'READY', 2000, 'READY');
});
test('T8 corrupt frames keep the robot out of validation', async () => { await toReady();
  await act('fault_mode', { mode: 'corrupt' });
  await waitFor((x) => x.qnx.state === 'SENSOR_FAULT', 3000, 'SENSOR_FAULT');
  const t0 = Date.now();
  while (Date.now() - t0 < 3000) { const s = await st(); assert.ok(!['RECOVERY_VALIDATION', 'READY', 'MOVING'].includes(s.qnx.state), s.qnx.state); await sleep(100); }
  assert.equal((await act('ack')).ok, false);
  await act('fault_mode', { mode: 'none' }); await toReady();
});
test('T11 communication loss host<->QNX: plant stops; recovery path after reconnect', async () => { await toReady();
  await moving();
  await act('comm_loss', { duration_ms: 2500 });
  await sleep(1500);
  const mid = await st(); assert.equal(mid.drive, null, 'drive watchdog active'); assert.ok(Math.abs(mid.plant.v) < 0.01, 'plant stopped');
  const s = await waitFor((x) => x.link.blackhole_ms === 0 && x.qnx.rx_age_ms < 300, 6000, 'link back');
  assert.ok(!MOTION.has(s.qnx.state) || s.qnx.state === undefined, `not moving immediately: ${s.qnx.state}`);
  await act('autopilot_stop'); await toReady();
});
test('T11b TCP link drop: gateway reconnects, no motion without fresh authorisation', async () => {
  const c0 = (await st()).link.connects;
  await act('drop_link');
  await waitFor((x) => x.link.connected && x.link.connects > c0, 8000, 'gateway reconnect');
  await toReady();
});
test('T12 safety controller crash: restart, starts non-moving, needs ACK', async () => { await toReady();
  await moving();
  const boot0 = (await st()).qnx.boot;
  await act('crash', { child: 'safety' });
  const s = await waitFor((x) => x.qnx.boot !== boot0, 10000, 'new controller instance');
  assert.ok(!MOTION.has(s.qnx.state), s.qnx.state); assert.equal(s.qnx.auth_v, 0);
  await act('autopilot_stop'); await toReady();
});
test('T13 four sensor crashes within 60 s -> LOCKOUT; auth stays 0; operator reset', async () => { await toReady();
  const r = await act('repeated_crash', { count: 4 });
  assert.equal(r.ok, true);
  const s = await waitFor((x) => x.sup?.lockout === 1, 15000, 'LOCKOUT');
  assert.equal(s.sup.pids[0], -1, 'sensor not restarted in LOCKOUT');
  const q = await waitFor((x) => x.qnx.state === 'LOCKOUT', 3000, 'QNX LOCKOUT state');
  assert.equal(q.qnx.auth_v, 0);
  assert.equal((await act('ack')).ok, false, 'ACK cannot clear LOCKOUT');
  assert.equal((await act('lockout_reset')).ok, true);
  await toReady();
});
test('T14 E-stop latches; ACK alone fails; RESET + ACK -> READY', async () => { await toReady();
  await moving();
  await act('estop');
  const s = await waitFor((x) => x.qnx.state === 'EMERGENCY_STOP', 2000, 'EMERGENCY_STOP');
  assert.equal(s.qnx.auth_v, 0);
  assert.equal((await act('ack')).ok, false);
  await act('autopilot_stop'); await sleep(500);
  assert.equal((await st()).qnx.state, 'EMERGENCY_STOP', 'latched');
  assert.equal((await act('reset_estop')).ok, true);
  await toReady();
});
test('T15 E-stop latch survives a safety controller crash', async () => { await toReady();
  await act('estop');
  const boot0 = (await waitFor((x) => x.qnx.state === 'EMERGENCY_STOP', 2000, 'EMERGENCY_STOP')).qnx.boot;
  await act('crash', { child: 'safety' });
  const s = await waitFor((x) => x.qnx.boot !== boot0, 10000, 'new controller instance');
  assert.equal(s.qnx.estop, 1, 'latch restored'); assert.equal(s.qnx.auth_v, 0);
  await sleep(1500);
  assert.equal((await act('ack')).ok, false, 'ACK alone cannot clear a restored E-stop');
  assert.equal((await st()).qnx.state, 'EMERGENCY_STOP');
  assert.equal((await act('reset_estop')).ok, true);
  await toReady();
});
test('T16 QNX clamps requests above its beam-resolution speed limit', async () => { await toReady();
  await act('autopilot_start', { cruise: 1.0 });
  const s = await waitFor((x) => x.qnx.state === 'MOVING' && x.qnx.req_v > 0.9, 8000, 'MOVING with 1.0 request');
  assert.ok(s.qnx.auth_v <= s.qnx.params.v_max + 1e-6 && s.qnx.params.v_max <= 0.71, `auth ${s.qnx.auth_v} v_max ${s.qnx.params.v_max}`);
  await act('autopilot_stop'); await toReady();
});
test('T17 no surprise resume: a fault ends the patrol; ACK gives READY, not motion', async () => { await toReady();
  await moving();
  await act('crash', { child: 'sensor' });
  await waitFor((x) => x.qnx.state === 'SENSOR_FAULT', 3000, 'SENSOR_FAULT');
  await waitFor((x) => x.qnx.state === 'RECOVERY_VALIDATION', 20000, 'RECOVERY_VALIDATION');
  assert.equal((await st()).autopilot.enabled, false, 'patrol stopped by the fault');
  assert.equal((await act('ack')).ok, true);
  await sleep(1000);
  const s = await st();
  assert.equal(s.qnx.state, 'READY'); assert.ok(Math.abs(s.plant.v) < 0.01, 'robot did not move after ACK');
});
test('INV global invariants held for the whole run', () => {
  console.log(`samples=${samples} states_seen=${[...seen].join(',')}`);
  assert.ok(samples > 200);
  assert.deepEqual(violations, []);
});
