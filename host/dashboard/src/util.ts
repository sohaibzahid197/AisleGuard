import type { QEvent, View } from './types';

export const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
export const fx = (x: unknown, d = 2, unit = ''): string => { const n = num(x); return n === null ? '—' : n.toFixed(d) + unit; };
export const int = (x: unknown): string => { const n = num(x); return n === null ? '—' : String(Math.round(n)); };
export const clock = (ms: unknown): string => {
  const n = num(ms); if (n === null) return '—';
  const d = new Date(n);
  return d.toLocaleTimeString([], { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
};

/** Offline per hard rule: link down, no QNX status, or status older than 500 ms. */
export function isOffline(v: View | null): boolean {
  if (!v || !v.link || v.link.connected !== true || !v.qnx) return true;
  const age = num(v.qnx.rx_age_ms);
  return age === null || age > 500;
}

export interface StateStyle { color: string; glyph: string; label: string; cls: string }
const S: Record<string, StateStyle> = {
  INITIALIZING: { color: '#94a3b8', glyph: '◌', label: 'INITIALIZING', cls: 's-init' },
  IDLE: { color: '#7dd3fc', glyph: '◇', label: 'IDLE', cls: 's-idle' },
  READY: { color: '#22c55e', glyph: '✓', label: 'READY', cls: 's-ready' },
  MOVING: { color: '#2dd4bf', glyph: '➤', label: 'MOVING', cls: 's-moving' },
  SLOWDOWN: { color: '#f59e0b', glyph: '◭', label: 'SLOWDOWN', cls: 's-slow' },
  PROTECTIVE_STOP: { color: '#f9572f', glyph: '■', label: 'PROTECTIVE STOP', cls: 's-pstop' },
  SENSOR_FAULT: { color: '#ef4444', glyph: '⚠', label: 'SENSOR FAULT', cls: 's-fault' },
  RECOVERY_PENDING: { color: '#a78bfa', glyph: '↻', label: 'RECOVERY PENDING', cls: 's-rec' },
  RECOVERY_VALIDATION: { color: '#818cf8', glyph: '⧗', label: 'RECOVERY VALIDATION', cls: 's-rec' },
  EMERGENCY_STOP: { color: '#ef4444', glyph: '⛔', label: 'EMERGENCY STOP', cls: 's-estop' },
  LOCKOUT: { color: '#e879f9', glyph: '⊘', label: 'LOCKOUT', cls: 's-lockout' },
  SHUTDOWN: { color: '#64748b', glyph: '⏻', label: 'SHUTDOWN', cls: 's-init' },
};
export const OFFLINE_STYLE: StateStyle = { color: '#6b7280', glyph: '✕', label: 'QNX OFFLINE', cls: 's-offline' };
export const stateStyle = (s: unknown): StateStyle =>
  (typeof s === 'string' && S[s]) || { color: '#94a3b8', glyph: '?', label: typeof s === 'string' && s ? s : 'UNKNOWN', cls: 's-init' };

export const FAULT_MODES = ['none', 'stall', 'corrupt', 'freeze_lidar', 'encoder_zero'];

export type Severity = 'critical' | 'warning' | 'info';
export function severity(e: QEvent): Severity {
  const s = [e.type, e.kind, e.to, e.reason].filter(Boolean).join(' ');
  if (/LOCKOUT|EMERGENCY|ESTOP|SENSOR_FAULT|EXITED|RESTART_FAILED|WATCHDOG_KILL/.test(s)) return 'critical';
  if (/PROTECTIVE|DENIED|VALIDATION|RESET|TEST_CRASH|RESTART_SCHEDULED/.test(s)) return 'warning';
  return 'info';
}
export const component = (e: QEvent): string => (e.src === 'supervisor' ? `supervisor/${e.child ?? '?'}` : e.src === 'safety' ? 'ag_safety' : String(e.src ?? '?'));
export const evType = (e: QEvent): string => (e.src === 'supervisor' ? e.kind ?? '?' : e.type ?? '?');
