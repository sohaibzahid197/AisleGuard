/*
 * Allowlisted operator / test actions. The browser can only name one of these actions with validated
 * parameters; it can never send a raw protocol line, an authorisation, or a state.
 * Movement actions only create REQUESTS; the QNX controller decides what is authorised.
 * SPDX-License-Identifier: Apache-2.0
 */
import type { App } from './app.ts';
import * as P from './protocol.ts';

type Params = Record<string, unknown>;
const num = (p: Params, k: string, lo: number, hi: number, def?: number): number => {
  const v = p[k] ?? def;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new ActionError(`parameter ${k} must be a number in [${lo}, ${hi}]`);
  return v;
};

export class ActionError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(app: App, pred: () => boolean, timeoutMs: number, what: string) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > timeoutMs) throw new ActionError(`timeout waiting for ${what}`);
    await sleep(50);
  }
}

export const ACTIONS: Record<string, { label: string; group: string; run: (app: App, p: Params) => Promise<unknown> }> = {
  /* --- driving (requests only) --- */
  autopilot_start: { label: 'Start route patrol', group: 'drive', run: async (app, p) => { app.auto.enabled = true; app.auto.cruise = num(p, 'cruise', 0.1, 1.0, 0.6); return { ok: true }; } },
  autopilot_stop: { label: 'Stop route patrol', group: 'drive', run: async (app) => { app.auto.enabled = false; return { ok: true }; } },
  request_move: {
    label: 'Send movement request', group: 'drive',
    run: async (app, p) => {
      const v = num(p, 'v', -1, 1.5), w = num(p, 'w', -1.5, 1.5, 0), ms = num(p, 'duration_ms', 100, 5000, 1500);
      app.manual = { v, w, until: Date.now() + ms };
      const r = await app.command((id) => P.cmdMove(id, v, w));
      return { ok: r.ok === 1, result: r.result, state: r.state, auth_v: r.auth_v, requested_v: v };
    },
  },
  reset_robot: { label: 'Reset robot position', group: 'drive', run: async (app) => { app.auto.enabled = false; app.auto.wp = 1; app.manual = null; app.plant.reset(); return { ok: true }; } },

  /* --- environment (plant) --- */
  obstacle_ahead: {
    label: 'Place obstacle ahead', group: 'world',
    run: async (app, p) => {
      const d = num(p, 'distance', 0.1, 6, 1.5);
      const ob = app.plant.obstacleAhead(d, p.kind === 'pallet' ? 'pallet' : 'person', p.kind === 'pallet' ? 0.45 : 0.3);
      return { ok: true, obstacle: ob.id };
    },
  },
  obstacle_at: {
    label: 'Place obstacle at map position', group: 'world',
    run: async (app, p) => {
      const ob = app.plant.addObstacle({ kind: 'box', x: num(p, 'x', 0, 24), y: num(p, 'y', 0, 14), r: 0.35, vx: 0, vy: 0, label: 'box' });
      return { ok: true, obstacle: ob.id };
    },
  },
  worker_crossing: {
    label: 'Worker crosses the aisle', group: 'world',
    run: async (app, p) => {
      const ahead = num(p, 'distance', 1, 6, 3.2);
      const { x, y, th } = app.plant.pose;
      const d = 0.35 + ahead;
      const side = 2.0;
      const ox = x + Math.cos(th) * d + Math.sin(th) * side, oy = y + Math.sin(th) * d - Math.cos(th) * side;
      const speed = 0.9;
      const ob = app.plant.addObstacle({ kind: 'person', r: 0.3, x: ox, y: oy, vx: -Math.sin(th) * speed, vy: Math.cos(th) * speed, label: 'worker', until: Date.now() + (side / speed) * 1000 });
      return { ok: true, obstacle: ob.id };
    },
  },
  remove_obstacle: { label: 'Remove obstacle', group: 'world', run: async (app, p) => { app.plant.removeObstacle(num(p, 'id', 0, 1e9)); return { ok: true }; } },
  clear_obstacles: { label: 'Clear all obstacles', group: 'world', run: async (app) => { app.plant.clearObstacles(); return { ok: true }; } },

  /* --- operator commands to QNX --- */
  ack: { label: 'Operator acknowledge recovery', group: 'operator', run: async (app) => replyOf(await app.command(P.cmdAck)) },
  estop: { label: 'Emergency stop', group: 'operator', run: async (app) => replyOf(await app.command(P.cmdEstop)) },
  reset_estop: { label: 'Reset emergency stop', group: 'operator', run: async (app) => replyOf(await app.command(P.cmdReset)) },
  lockout_reset: { label: 'Operator LOCKOUT reset', group: 'operator', run: async (app) => replyOf(await app.command(P.cmdLockoutReset)) },

  /* --- simulated faults (clearly labelled) --- */
  fault_mode: {
    label: 'Simulated sensor fault mode', group: 'fault',
    run: async (app, p) => {
      const mode = String(p.mode ?? '');
      if (!(mode in P.FAULT_MODES)) throw new ActionError('mode must be one of ' + Object.keys(P.FAULT_MODES).join(', '));
      return replyOf(await app.command((id) => P.cmdFault(id, mode as P.FaultMode)));
    },
  },
  crash: {
    label: 'Simulated process crash (SIGKILL via supervisor)', group: 'fault',
    run: async (app, p) => {
      const child = String(p.child ?? 'sensor');
      if (!(child in P.CHILDREN)) throw new ActionError('child must be sensor, safety or gateway');
      return replyOf(await app.command((id) => P.cmdCrash(id, child as P.ChildName)));
    },
  },
  fail_next_restart: { label: 'Simulated failed restart', group: 'fault', run: async (app) => replyOf(await app.command(P.cmdFailNextRestart)) },
  repeated_crash: {
    label: 'Repeated sensor crashes (4 within 60 s)', group: 'fault',
    run: async (app, p) => {
      const n = num(p, 'count', 1, 6, 4);
      const log: unknown[] = [];
      for (let i = 0; i < n; i++) {
        await waitFor(app, () => !!app.sup && app.sup.pids[0] > 0, 15000, 'sensor process running');
        const pid = app.sup!.pids[0];
        log.push(replyOf(await app.command((id) => P.cmdCrash(id, 'sensor'))));
        if (i < n - 1) await waitFor(app, () => !!app.sup && (app.sup.pids[0] > 0 && app.sup.pids[0] !== pid || app.sup.lockout === 1), 15000, 'restart');
        if (app.sup?.lockout) break;
      }
      return { ok: true, steps: log };
    },
  },
  comm_loss: {
    label: 'Simulated communication loss (host <-> QNX)', group: 'fault',
    run: async (app, p) => { const ms = num(p, 'duration_ms', 200, 20000, 3000); app.blackholeUntil = Date.now() + ms; return { ok: true, duration_ms: ms }; },
  },
  drop_link: { label: 'Drop TCP link (gateway reconnects)', group: 'fault', run: async (app) => { app.link.dropConnection(); return { ok: true }; } },
};

function replyOf(r: P.QnxReply) {
  return { ok: r.ok === 1, result: r.result, op: r.op, state: r.state ?? null, auth_v: r.auth_v ?? null };
}

export async function runAction(app: App, body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ActionError('body must be a JSON object');
  const { action, ...params } = body as Params;
  if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(ACTIONS, action)) throw new ActionError('unknown action');
  for (const k of Object.keys(params)) if (!/^[a-z_]{1,24}$/.test(k)) throw new ActionError('bad parameter name');
  return ACTIONS[action].run(app, params);
}
