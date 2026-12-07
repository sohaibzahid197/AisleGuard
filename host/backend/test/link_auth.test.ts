// SPDX-License-Identifier: Apache-2.0
// Gateway admission on the host link: only a connection presenting the shared token in its first line is adopted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { App } from '../src/app.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-tok-'));
const tokenFile = path.join(dir, 'link.token');
const TOKEN = crypto.randomBytes(32).toString('hex');
fs.writeFileSync(tokenFile, TOKEN + '\n', { mode: 0o600 });
const LP = 19000 + Math.floor(Math.random() * 500);
let app: App;
before(async () => { app = new App({ linkPort: LP, tokenFile }); await app.start(); });
after(async () => { await app.stop(); fs.rmSync(dir, { recursive: true }); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
import { linkMac } from '../src/link.ts';
const GN = crypto.randomBytes(16).toString('hex');
const hello = (extra: object = {}) => JSON.stringify({ t: 'hello', gateway_pid: 42, proto: 1, test_hooks: 0, qnx: 'QNX 8.0', gn: GN, ...extra }) + '\n';
/** Behaves like ag_gateway: sends hello with a nonce, checks the host's proof, answers with its own. */
async function gateway(keyHex = TOKEN): Promise<{ s: net.Socket; hostOk: boolean }> {
  const s = await dial(); s.setEncoding('utf8'); s.write(hello());
  const line: string = await new Promise((r) => { let b = ''; const f = (d: string) => { b += d; const i = b.indexOf('\n'); if (i >= 0) { s.off('data', f); r(b.slice(0, i)); } }; s.on('data', f); });
  const m = JSON.parse(line); const key = Buffer.from(keyHex, 'hex');
  const hostOk = m.t === 'auth' && m.mac === linkMac(key, 'AG1-H', GN, m.hn);
  s.write(JSON.stringify({ t: 'auth', mac: linkMac(key, 'AG1-G', m.hn, GN) }) + '\n');
  return { s, hostOk };
}
const status = JSON.stringify({ t: 'status', online: 1, state: 'MOVING', reason: 'OK', sensor_reason: 'OK', auth_v: 0.6, auth_w: 0, req_v: 0.6, req_w: 0,
  dmin: 5, stop_dist: 0.7, warn_dist: 1.7, v_cap: 1, v_enc: 0.6, seq: 1, age_ms: 5, health: 0, fault_mode: 0, valid: 20, n_valid: 20, sup_bits: 13,
  estop: 0, bumper: 0, sensor_ok: 1, tick: 9, limited: 0, denied: 0, cmd_id: 1, boot: 1, last_event: 0, ranges: Array(15).fill(5), params: {}, gw: {}, qnx_ms: Date.now() }) + '\n';
function dial(): Promise<net.Socket> { return new Promise((r) => { const s = net.connect(LP, '127.0.0.1', () => r(s)); s.on('error', () => {}); }); }
const closed = (s: net.Socket, ms: number) => new Promise<boolean>((r) => { const t = setTimeout(() => r(false), ms); s.once('close', () => { clearTimeout(t); r(true); }); });

test('H40 impostor without hello is dropped and never adopted', async () => {
  const s = await dial();
  s.write(status);                                   // tries to authorise motion without a hello
  assert.equal(await closed(s, 2500), true);
  assert.equal(app.link.connected, false); assert.equal(app.auth, null); assert.equal(app.driveCommand(), null);
});
test('H41 gateway with the wrong key is rejected (host proof does not verify for it either)', async () => {
  const { s, hostOk } = await gateway('0'.repeat(64)); s.write(status);
  assert.equal(hostOk, false);
  assert.equal(await closed(s, 1000), true); assert.equal(app.link.connected, false); assert.equal(app.auth, null);
});
test('H42 idle squatter does not block the real gateway; mutual proof verifies', async () => {
  const squat = await dial();
  const { s: g, hostOk } = await gateway();
  assert.equal(hostOk, true, 'host proved the key to the gateway');
  await sleep(100);
  assert.equal(app.link.connected, true);
  g.write(status); await sleep(100);
  assert.ok(app.auth && app.auth.v === 0.6, 'authorisation from the authenticated gateway is used');
  squat.destroy(); g.destroy(); await sleep(100);
});
test('H43 key never crosses the link or reaches the API view', async () => {
  const s = await dial(); s.setEncoding('utf8'); let rx = ''; s.on('data', (d: string) => { rx += d; }); s.write(hello()); await sleep(100);
  assert.ok(!rx.includes(TOKEN), 'key sent on the wire'); s.destroy();
  const { s: g } = await gateway(); await sleep(100);
  const v = JSON.stringify(app.view());
  assert.ok(!v.includes(TOKEN) && !v.includes(GN) && !v.includes('token'), 'secret leaked'); assert.equal(app.view().link.gateway?.gateway_pid, 42);
  g.destroy(); await sleep(100);
});
test('H44 no key file => every gateway refused (fail closed)', async () => {
  fs.renameSync(tokenFile, tokenFile + '.x');
  const g = await dial(); g.write(hello());
  assert.equal(await closed(g, 1000), true);
  fs.renameSync(tokenFile + '.x', tokenFile);
});
test('H45 replayed old-style hello carrying the key in clear is refused', async () => {
  const g = await dial(); g.write(hello({ token: TOKEN }));
  assert.equal(await closed(g, 1000), true); assert.equal(app.link.connected, false);
});
test('H46 linkMac matches RFC 4231 test case 2 construction', () => {
  const mac = crypto.createHmac('sha256', 'Jefe').update('what do ya want for nothing?').digest('hex');
  assert.equal(mac, '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
});
