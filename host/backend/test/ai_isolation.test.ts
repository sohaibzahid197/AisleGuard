// SPDX-License-Identifier: Apache-2.0
// Structural proof that the AI module cannot reach the control path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

test('H20 ai.ts imports only the incident module', () => {
  const t = fs.readFileSync(path.join(src, 'ai.ts'), 'utf8');
  const imports = [...t.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(imports)].sort(), ['./incidents.ts']);
  for (const bad of ['link', 'protocol', 'app', 'actions', 'cmd', 'node:net', 'child_process'])
    assert.ok(!t.split('\n').some((l) => /^\s*import\b/.test(l) && l.includes(bad)), bad);
});
test('H21 incidents.ts does not import control modules', () => {
  const t = fs.readFileSync(path.join(src, 'incidents.ts'), 'utf8');
  assert.ok(!/from '\.\/(link|app|actions)\.ts'/.test(t));
  assert.ok(!/\bcmd[A-Z]/.test(t));
});
test('H22 AI output never reaches an action/command path', () => {
  for (const f of ['actions.ts', 'app.ts', 'link.ts'])
    assert.ok(!/ai\.ts|explainIncident/.test(fs.readFileSync(path.join(src, f), 'utf8')), f);
  const http = fs.readFileSync(path.join(src, 'http.ts'), 'utf8');
  const line = http.split('\n').find((l) => l.includes('explainIncident('))!;
  assert.match(line, /send\(res, 200/);   // only returned as an HTTP response
});
