// SPDX-License-Identifier: Apache-2.0
// H23: with Ollama unreachable the analyst reports "unavailable" and never throws; the safety path does not depend on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.AG_OLLAMA_URL = 'http://127.0.0.1:9';   // discard port: nothing listens
const { aiAvailable, explainIncident } = await import('../src/ai.ts');

test('H23 AI analyst unavailable => explicit "unavailable" result, no exception', async () => {
  const a = await aiAvailable();
  assert.equal(a.ok, false);
  const r = await explainIncident({ id: 1, opened_ms: 0, trigger: 'SENSOR_FAULT (SENSOR_LOST)', events: [] });
  assert.equal(r.ok, false);
  assert.match(r.text, /unavailable/i);
});
