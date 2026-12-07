// SPDX-License-Identifier: Apache-2.0
// Runs an isolated App + HTTP server on ephemeral ports with no QNX attached.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import { App } from '../src/app.ts';
import { createHttp } from '../src/http.ts';

const LP = 17600 + Math.floor(Math.random() * 500), HP = LP + 600;
let app: App, web: ReturnType<typeof createHttp>;
before(async () => {
  app = new App({ linkPort: LP });
  web = createHttp(app, { port: HP, staticDir: os.tmpdir() + '/ag-none', reportsDir: os.tmpdir() + '/ag-none' });
  await app.start(); await web.listen();
});
after(async () => { await web.close(); await app.stop(); });

function req(method: string, p: string, body?: string, headers: Record<string, string> = {}) {
  return new Promise<{ code: number; json: any }>((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: HP, method, path: p, headers: { host: `127.0.0.1:${HP}`, ...headers } }, (res) => {
      let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => { let j: any = null; try { j = JSON.parse(d); } catch {} resolve({ code: res.statusCode!, json: j }); });
    });
    r.on('error', reject); if (body) r.write(body); r.end();
  });
}
const post = (b: unknown, h: Record<string, string> = {}) => req('POST', '/api/action', typeof b === 'string' ? b : JSON.stringify(b), { 'content-type': 'application/json', ...h });

test('H30 foreign Host header rejected (DNS rebinding)', async () => assert.equal((await req('GET', '/api/state', undefined, { host: 'evil.example:80' })).code, 421));
test('H31 cross-origin POST rejected', async () => assert.equal((await post({ action: 'ack' }, { origin: 'http://evil.example' })).code, 403));
test('H32 non-JSON POST rejected', async () => assert.equal((await req('POST', '/api/action', 'action=ack', { 'content-type': 'text/plain' })).code, 415));
test('H33 oversized body rejected with 400', async () => assert.equal((await post({ action: 'ack', pad: 'x'.repeat(5000) })).code, 400));
test('H34 unknown action / prototype names rejected', async () => {
  for (const a of ['raw', '__proto__', 'constructor', 'toString', 'set_state'])
    assert.equal((await post({ action: a })).code, 400, a);
});
test('H35 out-of-range parameters rejected', async () => {
  assert.equal((await post({ action: 'request_move', v: 9 })).code, 400);
  assert.equal((await post({ action: 'obstacle_at', x: 'a', y: 1 })).code, 400);
  assert.equal((await post({ action: 'fault_mode', mode: 'explode' })).code, 400);
});
test('H36 commands fail cleanly without QNX; no fake state invented', async () => {
  const r = await post({ action: 'ack' });
  assert.equal(r.code, 502);
  const s = (await req('GET', '/api/state')).json;
  assert.equal(s.qnx, null); assert.equal(s.drive, null); assert.equal(s.link.connected, false);
});
test('H37 no QNX => plant never moves even with autopilot requesting', async () => {
  await post({ action: 'autopilot_start', cruise: 1 });
  await new Promise((r) => setTimeout(r, 600));
  assert.ok(app.appliedTrace.every((x) => x.v === 0));
  await post({ action: 'autopilot_stop' });
});
test('H38 path traversal on static files blocked', async () => assert.notEqual((await req('GET', '/../../etc/passwd')).code, 200));
