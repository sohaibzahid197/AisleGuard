/*
 * AisleGuard host <-> QNX gateway protocol (see docs/COMMUNICATION_PROTOCOL.md).
 * Host -> QNX: allowlisted text commands built only by the functions below.
 * QNX -> host: JSON lines, validated field-by-field before use. Nothing here makes a safety decision.
 * SPDX-License-Identifier: Apache-2.0
 */

export const NBEAMS = 15;

export const STATES = [
  'INITIALIZING', 'IDLE', 'READY', 'MOVING', 'SLOWDOWN', 'PROTECTIVE_STOP', 'SENSOR_FAULT',
  'RECOVERY_PENDING', 'RECOVERY_VALIDATION', 'EMERGENCY_STOP', 'LOCKOUT', 'SHUTDOWN',
] as const;
export type SafetyState = (typeof STATES)[number];

export const FAULT_MODES = { none: 0, stall: 1, corrupt: 2, freeze_lidar: 3, encoder_zero: 4 } as const;
export type FaultMode = keyof typeof FAULT_MODES;
export const CHILDREN = { sensor: 0, safety: 1, gateway: 2 } as const;
export type ChildName = keyof typeof CHILDREN;

export interface QnxStatus {
  t: 'status';
  online: 1;
  state: SafetyState;
  reason: string;
  sensor_reason: string;
  auth_v: number; auth_w: number; req_v: number; req_w: number;
  dmin: number; stop_dist: number; warn_dist: number; v_cap: number; v_enc: number;
  seq: number; age_ms: number; health: number; fault_mode: number; valid: number; n_valid: number;
  sup_bits: number; estop: number; bumper: number; sensor_ok: number; tick: number;
  limited: number; denied: number; cmd_id: number; boot: number; last_event: number;
  ranges: (number | null)[];
  params: Record<string, number>;
  gw: Record<string, number>;
  qnx_ms: number;
}
export interface QnxOffline { t: 'status'; online: 0; error: string; qnx_ms: number }
export interface QnxSup {
  t: 'sup'; online: 1; bits: number; lockout: number; pids: number[]; restarts: number[];
  failures: number; window_s: number; max_failures: number; test_hooks: number; boot: number;
}
export interface QnxSupOffline { t: 'sup'; online: 0 }
export interface QnxEvent {
  t: 'event'; src: 'safety' | 'supervisor'; boot: number; id: number; t_ms: number;
  type?: string; from?: string; to?: string; reason?: string; sensor_reason?: string;
  dmin?: number | null; auth_v?: number | null; v_enc?: number | null; seq?: number; sup_bits?: number; valid?: number;
  child?: string; kind?: string; pid?: number; status?: number; failures?: number;
  text: string;
}
export interface QnxReply {
  t: 'reply'; id: number; op: string; ok: number; result: string;
  state?: SafetyState; auth_v?: number; auth_w?: number; tick?: number;
}
export interface QnxHello { t: 'hello'; gateway_pid: number; proto: number; test_hooks: number; qnx: string }
export type QnxMessage = QnxStatus | QnxOffline | QnxSup | QnxSupOffline | QnxEvent | QnxReply | QnxHello;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNumOrNull = (v: unknown) => v === null || isNum(v);
const isStr = (v: unknown, max = 128): v is string => typeof v === 'string' && v.length <= max;
const isInt = (v: unknown): v is number => isNum(v) && Number.isInteger(v) && v >= 0;

/** Parse and validate one JSON line from the QNX gateway. Returns null if anything is off. */
export function parseQnxLine(line: string): QnxMessage | null {
  if (line.length > 16384) return null;
  let m: any;
  try { m = JSON.parse(line); } catch { return null; }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  switch (m.t) {
    case 'hello':
      // only whitelisted fields survive: a link token can never travel further than the link layer
      return isInt(m.gateway_pid) && isInt(m.proto) && isStr(m.qnx)
        ? { t: 'hello', gateway_pid: m.gateway_pid, proto: m.proto, test_hooks: m.test_hooks === 1 ? 1 : 0, qnx: m.qnx } : null;
    case 'status': {
      if (m.online === 0) return isStr(m.error) ? m as QnxOffline : null;
      if (m.online !== 1) return null;
      if (!STATES.includes(m.state) || !isStr(m.reason) || !isStr(m.sensor_reason)) return null;
      for (const k of ['auth_v', 'auth_w', 'req_v', 'req_w', 'dmin', 'stop_dist', 'warn_dist', 'v_cap', 'v_enc'])
        if (!isNumOrNull(m[k])) return null;
      for (const k of ['seq', 'age_ms', 'health', 'fault_mode', 'valid', 'n_valid', 'sup_bits', 'estop', 'bumper',
        'sensor_ok', 'tick', 'limited', 'denied', 'cmd_id', 'boot', 'last_event', 'qnx_ms'])
        if (!isInt(m[k])) return null;
      if (!Array.isArray(m.ranges) || m.ranges.length !== NBEAMS || !m.ranges.every(isNumOrNull)) return null;
      if (!m.params || typeof m.params !== 'object' || !m.gw || typeof m.gw !== 'object') return null;
      // an authorisation is only meaningful as a finite number
      if (!isNum(m.auth_v) || !isNum(m.auth_w)) return null;
      return m as QnxStatus;
    }
    case 'sup':
      if (m.online === 0) return m as QnxSupOffline;
      if (m.online !== 1 || !isInt(m.bits) || !Array.isArray(m.pids) || m.pids.length !== 3 ||
        !Array.isArray(m.restarts) || !isInt(m.failures) ||
        !m.pids.every((x: unknown) => Number.isInteger(x)) || !m.restarts.every(isInt)) return null;
      return m as QnxSup;
    case 'event':
      if ((m.src !== 'safety' && m.src !== 'supervisor') || !isInt(m.id) || !isInt(m.boot) || !isInt(m.t_ms) ||
        !isStr(m.text, 200)) return null;
      for (const k of ['type', 'from', 'to', 'reason', 'sensor_reason', 'child', 'kind']) if (m[k] !== undefined && !isStr(m[k], 40)) return null;
      for (const k of ['dmin', 'auth_v', 'v_enc']) if (m[k] !== undefined && !isNumOrNull(m[k])) return null;
      for (const k of ['seq', 'sup_bits', 'valid', 'failures']) if (m[k] !== undefined && !isInt(m[k])) return null;
      if (m.pid !== undefined && !Number.isInteger(m.pid)) return null;
      return m as QnxEvent;
    case 'reply':
      if (!isInt(m.id) || !isStr(m.op, 2) || (m.ok !== 0 && m.ok !== 1) || !isStr(m.result)) return null;
      if (m.state !== undefined && !STATES.includes(m.state)) return null;
      return m as QnxReply;
    default:
      return null;
  }
}

/* ---------- host -> QNX commands (the only way to build them) ---------- */
const fmt = (x: number) => (Number.isFinite(x) ? x.toFixed(4) : 'nan');

export function cmdFrame(seq: number, encL: number, encR: number, bumper: boolean, ranges: number[]): string {
  if (ranges.length !== NBEAMS) throw new Error('bad beam count');
  if (!Number.isInteger(seq) || seq < 0 || seq > 0xffffffff) throw new Error('bad seq');
  return `F ${seq} ${fmt(encL)} ${fmt(encR)} ${bumper ? 1 : 0} ${ranges.map(fmt).join(' ')}`;
}
export function cmdMove(id: number, v: number, w: number): string {
  if (!Number.isFinite(v) || !Number.isFinite(w)) throw new Error('non-finite move');
  const clamp = (x: number) => Math.max(-5, Math.min(5, x));
  return `M ${id} ${fmt(clamp(v))} ${fmt(clamp(w))}`;
}
export const cmdAck = (id: number) => `A ${id}`;
export const cmdEstop = (id: number) => `E ${id}`;
export const cmdReset = (id: number) => `R ${id}`;
export const cmdLockoutReset = (id: number) => `L ${id}`;
export const cmdPing = (id: number) => `P ${id}`;
export const cmdFault = (id: number, mode: FaultMode) => `X ${id} ${FAULT_MODES[mode]}`;
export const cmdCrash = (id: number, child: ChildName) => `C ${id} ${CHILDREN[child]}`;
export const cmdFailNextRestart = (id: number) => `Z ${id}`;
