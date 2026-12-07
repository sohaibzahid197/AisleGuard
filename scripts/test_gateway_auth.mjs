#!/usr/bin/env node
// G01/G02: the REAL ag_gateway on QNX must not trust an impostor host bridge.
// Runs a fake "bridge" on 127.0.0.1:<port> that does NOT hold the link key, starts a second ag_gateway on QNX
// pointed at it, and checks that (G01) the gateway never sends the key, and (G02) after the impostor's wrong
// proof the gateway sends nothing but its hello (no status, no events) and closes the connection.
//   node scripts/test_gateway_auth.mjs        (requires the QNX VM; uses scripts/env.sh for ssh settings)
// SPDX-License-Identifier: Apache-2.0
import net from 'node:net';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync, execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 7699;
const key = fs.readFileSync(path.join(root, 'artifacts', 'link.token'), 'utf8').trim();
const ssh = (cmd) => execFileSync('bash', ['-c', `source "${root}/scripts/env.sh"; qnx_ssh ${JSON.stringify(cmd)}`], { encoding: 'utf8' });

let rx = '', closed = false, connected = false;
const srv = net.createServer((s) => {
  connected = true;
  s.setEncoding('utf8');
  let sentAuth = false;
  s.on('data', (d) => {
    rx += d;
    if (!sentAuth && rx.includes('\n')) {
      sentAuth = true;
      const hn = crypto.randomBytes(16).toString('hex');
      s.write(JSON.stringify({ t: 'auth', hn, mac: crypto.randomBytes(32).toString('hex') }) + '\n');   // no key: guessed proof
      s.write('M 1 0.8 0\n');                                                                         // and an unauthorised move
    }
  });
  s.on('close', () => { closed = true; });
  s.on('error', () => {});
});
await new Promise((r) => srv.listen(PORT, '127.0.0.1', r));
// async: the fake bridge must keep serving while the QNX side runs (run only while the AisleGuard system is stopped)
await new Promise((r) => execFile('bash', ['-c', `source "${root}/scripts/env.sh"; qnx_ssh ${JSON.stringify(`(/data/aisleguard/bin/ag_gateway -p ${PORT} > /data/aisleguard/logs/gw_authtest.log 2>&1 &); sleep 3; slay -s TERM ag_gateway >/dev/null 2>&1; true`)}`], () => r()));
await new Promise((r) => setTimeout(r, 500));
srv.close();
const lines = rx.split('\n').filter(Boolean);
const types = lines.map((l) => { try { return JSON.parse(l).t; } catch { return '?'; } });
const log = ssh('cat /data/aisleguard/logs/gw_authtest.log');
const g1 = connected && !rx.includes(key);
const g2 = connected && types.length >= 1 && types[0] === 'hello' && types.every((t) => t === 'hello') && closed && !types.includes('status') && /failed authentication/.test(log);
console.log(`gateway connected=${connected} lines=${JSON.stringify(types)} closed=${closed}`);
console.log(log.trim().split('\n').map((l) => '  qnx: ' + l).join('\n'));
console.log(`${g1 ? 'PASS' : 'FAIL'} G01 real QNX gateway never sends the link key`);
console.log(`${g2 ? 'PASS' : 'FAIL'} G02 real QNX gateway sends nothing but hello to an unauthenticated host and disconnects`);
process.exit(g1 && g2 ? 0 : 1);
