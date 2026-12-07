// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../src/protocol.ts';

const status = (o: Record<string, unknown> = {}) => JSON.stringify({
  t: 'status', online: 1, state: 'READY', reason: 'OK', sensor_reason: 'OK', auth_v: 0, auth_w: 0, req_v: 0, req_w: 0,
  dmin: 3, stop_dist: 0.5, warn_dist: 1.5, v_cap: 1, v_enc: 0, seq: 1, age_ms: 10, health: 0, fault_mode: 0, valid: 20,
  n_valid: 20, sup_bits: 13, estop: 0, bumper: 0, sensor_ok: 1, tick: 5, limited: 0, denied: 0, cmd_id: 0, boot: 1,
  last_event: 0, ranges: Array(15).fill(3), params: {}, gw: {}, qnx_ms: 1, ...o,
});

test('H01 valid status parses', () => assert.equal(P.parseQnxLine(status())?.t, 'status'));
test('H02 unknown state rejected', () => assert.equal(P.parseQnxLine(status({ state: 'TURBO' })), null));
test('H03 non-finite / missing authorisation rejected', () => {
  assert.equal(P.parseQnxLine(status({ auth_v: null })), null);
  assert.equal(P.parseQnxLine(status({ auth_v: '1' })), null);
});
test('H04 wrong beam count rejected', () => assert.equal(P.parseQnxLine(status({ ranges: [1, 2] })), null));
test('H05 garbage lines rejected', () => {
  for (const l of ['', 'x', '[]', 'null', '{"t":"nope"}', '{"t":"reply","id":-1,"op":"M","ok":1,"result":"OK"}', 'a'.repeat(20000)])
    assert.equal(P.parseQnxLine(l), null, l.slice(0, 30));
});
test('H06 reply with bad state rejected', () =>
  assert.equal(P.parseQnxLine('{"t":"reply","id":1,"op":"M","ok":1,"result":"OK","state":"X"}'), null));
test('H07 move builder clamps and refuses non-finite', () => {
  assert.equal(P.cmdMove(1, 99, -99), 'M 1 5.0000 -5.0000');
  assert.throws(() => P.cmdMove(1, NaN, 0));
});
test('H08 frame builder validates seq and beams, NaN encoded', () => {
  assert.throws(() => P.cmdFrame(-1, 0, 0, false, Array(15).fill(1)));
  assert.throws(() => P.cmdFrame(1, 0, 0, false, [1]));
  assert.match(P.cmdFrame(7, 0, 0, true, [NaN, ...Array(14).fill(1)]), /^F 7 0\.0000 0\.0000 1 nan /);
});
