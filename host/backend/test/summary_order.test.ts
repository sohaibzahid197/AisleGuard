// SPDX-License-Identifier: Apache-2.0
// The deterministic incident summary (also the only input of the AI analyst) must list events in QNX time order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, type Incident } from '../src/incidents.ts';

const e = (t: number, x: Record<string, unknown>) => ({ key: String(t) + JSON.stringify(x), rx_ms: t, t_ms: t, ...x }) as any;
const inc: Incident = {
  id: 7, opened_ms: 1000, closed_ms: 30000, trigger: 'SENSOR_FAULT (SENSOR_LOST)', final_state: 'READY',
  events: [
    e(1000, { src: 'safety', type: 'STATE', from: 'READY', to: 'SENSOR_FAULT', reason: 'SENSOR_LOST', text: 'x' }),
    e(1001, { src: 'supervisor', kind: 'EXITED', child: 'ag_sensor', text: 'pid 1 killed by signal 9' }),
    e(3000, { src: 'supervisor', kind: 'RESTARTED', child: 'ag_sensor', text: 'restarted as pid 2' }),
    e(4000, { src: 'supervisor', kind: 'EXITED', child: 'ag_sensor', text: 'pid 2 killed by signal 9' }),
    e(6000, { src: 'supervisor', kind: 'RESTARTED', child: 'ag_sensor', text: 'restarted as pid 3' }),
    e(9000, { src: 'supervisor', kind: 'LOCKOUT', child: 'ag_sensor', text: '4 failures' }),
    e(9001, { src: 'safety', type: 'STATE', from: 'RECOVERY_PENDING', to: 'LOCKOUT', reason: 'LOCKOUT', text: 'x' }),
    e(12000, { src: 'safety', type: 'ACK', text: 'operator ACK rejected: state is LOCKOUT' }),
    e(15000, { src: 'supervisor', kind: 'LOCKOUT_RESET', child: 'ag_sensor', text: 'operator LOCKOUT reset' }),
    e(20000, { src: 'safety', type: 'STATE', from: 'RECOVERY_PENDING', to: 'RECOVERY_VALIDATION', reason: 'VALIDATED', text: '20 valid frames' }),
    e(21000, { src: 'safety', type: 'ACK', text: 'operator ACK accepted' }),
  ],
};
test('H09 incident summary is chronological and includes LOCKOUT reset before the accepted ACK', () => {
  const s = summarize(inc);
  const ts = s.lines.map((l) => l.match(/^\+(-?\d+\.\d+)s/)).filter(Boolean).map((m) => Number(m![1]));
  assert.ok(ts.length >= 10, 'timestamped lines');
  for (let i = 1; i < ts.length; i++) assert.ok(ts[i] >= ts[i - 1], `line ${i} out of order: ${s.lines.join(' | ')}`);
  assert.ok(ts.every((t) => t >= 0), 'no negative offsets');
  const txt = s.lines.join('\n');
  assert.ok(txt.indexOf('rejected') < txt.indexOf('LOCKOUT reset') && txt.indexOf('LOCKOUT reset') < txt.indexOf('ACK accepted'));
});
