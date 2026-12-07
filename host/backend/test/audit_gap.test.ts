// SPDX-License-Identifier: Apache-2.0
// Missing QNX event ids must show up as an explicit AUDIT_GAP entry, never disappear silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventStore } from '../src/incidents.ts';

const ev = (id: number, src: 'safety' | 'supervisor' = 'safety', boot = 1) =>
  ({ t: 'event', src, boot, id, t_ms: 1000 + id, type: 'STATE', from: 'READY', to: 'MOVING', reason: 'OK', text: 'x' }) as any;

test('H10 a gap in the QNX event ids is recorded as AUDIT_GAP; replayed duplicates add nothing', () => {
  const s = new EventStore();
  s.add(ev(1), null); s.add(ev(2), null); s.add(ev(5), null);
  const gaps = s.events.filter((e) => e.type === 'AUDIT_GAP');
  assert.equal(gaps.length, 1);
  assert.match(gaps[0].text, /events 3-4 not received/);
  assert.equal(s.add(ev(5), null), null, 'duplicate ignored');
  s.add(ev(6), null); s.add(ev(1, 'safety', 2), null); s.add(ev(2, 'supervisor'), null);
  assert.equal(s.events.filter((e) => e.type === 'AUDIT_GAP').length, 1, 'new boot / other stream start fresh');
});
