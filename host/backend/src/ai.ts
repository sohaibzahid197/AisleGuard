/*
 * Optional local AI incident analyst (Ollama, model llama3.2, on this Mac only).
 *
 * ISOLATION (enforced by structure, verified by test/ai_isolation.test.ts):
 *  - this module imports nothing that can reach QNX: no link, no protocol command builders, no app state;
 *  - its only input is a plain incident object, its only output is text for display;
 *  - the HTTP layer returns that text to the browser and never feeds it into any command path.
 * SPDX-License-Identifier: Apache-2.0
 */
import type { Incident } from './incidents.ts';
import { summarize } from './incidents.ts';

const OLLAMA = process.env.AG_OLLAMA_URL ?? 'http://127.0.0.1:11434';
const MODEL = process.env.AG_OLLAMA_MODEL ?? 'llama3.2';

export async function aiAvailable(): Promise<{ ok: boolean; model: string; detail: string }> {
  try {
    const r = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(1500) });
    const j: any = await r.json();
    const has = Array.isArray(j.models) && j.models.some((m: any) => String(m.name).startsWith(MODEL));
    return { ok: has, model: MODEL, detail: has ? 'ready' : `model ${MODEL} not installed` };
  } catch {
    return { ok: false, model: MODEL, detail: 'Ollama not reachable on localhost' };
  }
}

export async function explainIncident(inc: Incident): Promise<{ ok: boolean; text: string; model: string; ms: number }> {
  const det = summarize(inc);
  const compact = inc.events.slice(0, 60).map((e) => ({
    t: e.t_ms - (inc.events[0]?.t_ms ?? 0), src: e.src, type: e.type ?? e.kind, from: e.from, to: e.to,
    reason: e.reason, sensor: e.sensor_reason, child: e.child, text: e.text,
  }));
  const prompt = [
    'You are an incident analyst for a SIMULATED warehouse robot safety demonstrator. You only explain recorded events.',
    'Rules: you cannot and must not authorise motion, change thresholds, or recommend bypassing or overriding any safety',
    'function. Do not claim certification. Write for an engineer, max 180 words, plain text with these headings:',
    'What happened / Likely root cause (hypothesis) / Why the controller acted / Suggested checks.',
    '',
    `Deterministic summary:\n${det.lines.join('\n')}`,
    '',
    `Recorded QNX events (t in ms from first event):\n${JSON.stringify(compact)}`,
  ].join('\n');
  const t0 = Date.now();
  try {
    const r = await fetch(`${OLLAMA}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, prompt, stream: false, options: { temperature: 0.2, num_predict: 400 } }),
      signal: AbortSignal.timeout(90000),
    });
    if (!r.ok) return { ok: false, text: `Ollama error ${r.status}`, model: MODEL, ms: Date.now() - t0 };
    const j: any = await r.json();
    const text = String(j.response ?? '').slice(0, 4000);
    return { ok: text.length > 0, text, model: MODEL, ms: Date.now() - t0 };
  } catch (e: any) {
    return { ok: false, text: `AI analyst unavailable: ${e?.message ?? e}`, model: MODEL, ms: Date.now() - t0 };
  }
}
