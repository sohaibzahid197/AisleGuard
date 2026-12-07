/*
 * Event store + incident grouping + deterministic incident summaries.
 * Every event originates from QNX (ag_safety or ag_supervisor) via the gateway. Nothing is invented here;
 * the only host-side data attached is the plant snapshot at the moment the event arrived (for replay),
 * which is labelled as such.
 * SPDX-License-Identifier: Apache-2.0
 */
import fs from 'node:fs';
import path from 'node:path';
import type { QnxEvent } from './protocol.ts';

export interface StoredEvent extends QnxEvent {
  key: string;
  rx_ms: number;
  plant?: unknown;     // plant snapshot when the event was received (host side, for replay)
  incident?: number;
}

export interface Incident {
  id: number;
  opened_ms: number;
  closed_ms?: number;
  trigger: string;
  final_state?: string;
  events: StoredEvent[];
}

const FAULT_STATES = new Set(['PROTECTIVE_STOP', 'SENSOR_FAULT', 'EMERGENCY_STOP', 'LOCKOUT']);
const OK_STATES = new Set(['READY', 'MOVING']);

export class EventStore {
  events: StoredEvent[] = [];
  incidents: Incident[] = [];
  private seen = new Set<string>();
  private lastId = new Map<string, number>();   // per src:boot, to expose gaps in the QNX event stream
  lastGap: StoredEvent | null = null;           // set by add() when it inserted an AUDIT_GAP marker
  private open: Incident | null = null;
  private nextIncident = 1;
  private logFile: string | null;

  constructor(logDir?: string) {
    this.logFile = null;
    if (logDir) {
      fs.mkdirSync(logDir, { recursive: true });
      this.logFile = path.join(logDir, `events-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
    }
  }

  /** Returns the stored event, or null if it is a duplicate (the gateway replays history on reconnect). */
  add(e: QnxEvent, plant: unknown): StoredEvent | null {
    const key = `${e.src}:${e.boot}:${e.id}`;
    if (this.seen.has(key)) return null;
    this.seen.add(key);
    if (this.seen.size > 20000) this.seen = new Set([...this.seen].slice(-10000));
    const stream = `${e.src}:${e.boot}`;
    const last = this.lastId.get(stream);
    if (last !== undefined && e.id > last + 1) {
      // never let missing QNX events disappear silently from the host audit trail
      const lo = last + 1, hi = e.id - 1;
      const gap: StoredEvent = {
        t: 'event', src: e.src, boot: e.boot, id: -1, t_ms: e.t_ms, type: 'AUDIT_GAP',
        text: `AUDIT GAP: QNX ${e.src} event${lo === hi ? ' ' + lo : 's ' + lo + '-' + hi} not received by the host (link outage); the authoritative record is events.log on QNX`,
        key: `${stream}:gap:${lo}-${hi}`, rx_ms: Date.now(), plant,
      };
      this.events.push(gap);
      this.lastGap = gap;
      if (this.logFile) fs.appendFile(this.logFile, JSON.stringify({ ...gap, plant: undefined }) + '\n', () => {});
    }
    if (last === undefined || e.id > last) this.lastId.set(stream, e.id);
    const se: StoredEvent = { ...e, key, rx_ms: Date.now(), plant };
    this.events.push(se);
    if (this.events.length > 5000) this.events.splice(0, 1000);
    this.track(se);
    if (this.logFile) fs.appendFile(this.logFile, JSON.stringify({ ...se, plant: undefined }) + '\n', () => {});
    return se;
  }

  private track(e: StoredEvent) {
    const entersFault = e.src === 'safety' && e.type === 'STATE' && FAULT_STATES.has(e.to ?? '');
    const supFault = e.src === 'supervisor' && (e.kind === 'EXITED' || e.kind === 'LOCKOUT' || e.kind === 'TEST_CRASH');
    if (!this.open && (entersFault || supFault)) {
      this.open = {
        id: this.nextIncident++, opened_ms: e.t_ms,
        trigger: e.src === 'safety' ? `${e.to} (${e.reason})` : `${e.child} ${e.kind}`, events: [],
      };
      this.incidents.push(this.open);
      if (this.incidents.length > 200) this.incidents.shift();
    }
    if (this.open) {
      e.incident = this.open.id;
      this.open.events.push(e);
      if (this.open.events.length > 500) this.open.events.splice(200, 1);   // keep the first 200 (onset) + the latest 300
      if (e.src === 'safety' && e.type === 'STATE' && OK_STATES.has(e.to ?? '')) {
        this.open.closed_ms = e.t_ms;
        this.open.final_state = e.to;
        this.open = null;
      }
    }
  }

  get openIncident() { return this.open; }

  list() {
    return this.incidents.map((i) => ({
      id: i.id, opened_ms: i.opened_ms, closed_ms: i.closed_ms ?? null, trigger: i.trigger,
      final_state: i.final_state ?? null, events: i.events.length,
    }));
  }

  get(id: number) { return this.incidents.find((i) => i.id === id) ?? null; }
}

/** Deterministic, template-based explanation built only from recorded events. Always available. */
export function summarize(inc: Incident): { title: string; lines: string[]; stats: Record<string, number | string> } {
  const ev = inc.events;
  const lines: string[] = [];
  const t0 = ev.length ? Math.min(...ev.map((e) => e.t_ms)) : inc.opened_ms;
  const rel = (t: number) => `+${((t - t0) / 1000).toFixed(2)}s`;
  const states = ev.filter((e) => e.src === 'safety' && e.type === 'STATE');
  const exits = ev.filter((e) => e.src === 'supervisor' && e.kind === 'EXITED');
  const restarts = ev.filter((e) => e.src === 'supervisor' && e.kind === 'RESTARTED');
  const lockouts = ev.filter((e) => e.src === 'supervisor' && e.kind === 'LOCKOUT');
  const resets = ev.filter((e) => e.type === 'VALIDATION');
  const acks = ev.filter((e) => e.type === 'ACK');
  const denied = ev.filter((e) => e.type === 'MOVE_DENIED');

  // every timeline line carries its QNX timestamp and the list is sorted chronologically (stable), so the summary
  // and anything derived from it (the AI analyst) see events in the order QNX recorded them
  const tl: { t: number; s: string }[] = [];
  const at = (t: number, s: string) => tl.push({ t, s });
  const first = ev[0];
  if (first) {
    if (first.src === 'safety') {
      at(first.t_ms, `The QNX safety controller moved from ${first.from} to ${first.to} because of ${first.reason}` +
        (typeof first.dmin === 'number' && first.reason?.startsWith('OBSTACLE') ? ` (nearest obstacle ${first.dmin.toFixed(2)} m).` : '.'));
    } else {
      at(first.t_ms, `The QNX supervisor reported ${first.child} ${first.kind}: ${first.text}.`);
    }
  }
  for (const e of exits) at(e.t_ms, `Supervisor detected that ${e.child} exited (${e.text}).`);
  for (const e of restarts) at(e.t_ms, `Supervisor restarted ${e.child}: ${e.text}. A restart alone does not restore motion.`);
  for (const e of lockouts) at(e.t_ms, `Restart budget exceeded: ${e.text}. Operator intervention required.`);
  for (const e of ev.filter((x) => x.src === 'supervisor' && x.kind === 'LOCKOUT_RESET')) at(e.t_ms, `Operator LOCKOUT reset at the supervisor: ${e.text}.`);
  for (const e of resets) at(e.t_ms, `Recovery validation counter reset: ${e.text}.`);
  for (const e of states.filter((x) => x !== first && (x.to === 'LOCKOUT' || x.to === 'EMERGENCY_STOP' || x.to === 'PROTECTIVE_STOP' || x.to === 'SENSOR_FAULT')))
    at(e.t_ms, `The QNX safety controller moved from ${e.from} to ${e.to} because of ${e.reason}.`);
  for (const e of states.filter((x) => x.to === 'RECOVERY_VALIDATION')) at(e.t_ms, `Sensor data passed validation (${e.text}).`);
  for (const e of acks) at(e.t_ms, `${e.text}.`);
  tl.sort((x, y) => x.t - y.t);
  for (const x of tl) lines.push(`${rel(x.t)} ${x.s}`);
  if (denied.length) lines.push(`Movement authorisation was denied ${denied.length} time(s) during the incident; first reason: ${denied[0].reason}.`);
  if (inc.closed_ms) lines.push(`${rel(inc.closed_ms)} Incident closed: controller returned to ${inc.final_state}.`);
  else lines.push('Incident still open: motion remains denied by the QNX controller.');

  const dur = ((inc.closed_ms ?? ev[ev.length - 1]?.t_ms ?? t0) - t0) / 1000;
  return {
    title: `Incident #${inc.id}: ${inc.trigger}`,
    lines,
    stats: {
      duration_s: Number(dur.toFixed(2)), events: ev.length, state_changes: states.length, process_exits: exits.length,
      restarts: restarts.length, validation_resets: resets.length, acks: acks.length, denied_moves: denied.length,
      final_state: inc.final_state ?? 'OPEN',
    },
  };
}
