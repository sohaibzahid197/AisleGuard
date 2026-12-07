// Shapes relayed by the backend (verbatim from QNX). Every field is treated as optional at use sites.
export interface Obstacle { id: number | string; kind: 'person' | 'pallet' | 'box' | string; x: number; y: number; r: number; label?: string; moving?: boolean }
export interface Plant {
  pose: { x: number; y: number; th: number };
  v: number; w: number; bumper: boolean; odometer: number;
  obstacles: Obstacle[]; ranges: number[]; watchdogBraking: boolean;
}
export interface QnxParams { margin?: number; warn_extra?: number; v_max?: number; v_slow?: number; t_react?: number; a_brake?: number; stale_ms?: number; cmd_timeout_ms?: number }
export interface QnxStatus {
  state?: string; reason?: string; sensor_reason?: string;
  auth_v?: number; auth_w?: number; req_v?: number; req_w?: number;
  dmin?: number; stop_dist?: number; warn_dist?: number; v_cap?: number; v_enc?: number;
  seq?: number; age_ms?: number; health?: number; fault_mode?: number; valid?: number; n_valid?: number;
  sup_bits?: number; estop?: number; bumper?: number; sensor_ok?: number; tick?: number;
  limited?: number; denied?: number; cmd_id?: number; boot?: number; last_event?: number;
  ranges?: number[]; params?: QnxParams;
  gw?: { lines?: number; bad?: number; frames?: number; frame_err?: number; dups?: number; connects?: number };
  qnx_ms?: number; rx_age_ms?: number;
}
export interface Sup {
  bits?: number; lockout?: number; pids?: number[]; restarts?: number[]; failures?: number;
  window_s?: number; max_failures?: number; test_hooks?: number; boot?: number; rx_age_ms?: number;
}
export interface Link {
  connected?: boolean; since?: number | null; rx_age_ms?: number | null; rejected_lines?: number; connects?: number; blackhole_ms?: number;
  gateway?: { gateway_pid?: number; proto?: number; test_hooks?: number; qnx?: string } | null;
}
export interface View {
  now?: number; link?: Link; qnx?: QnxStatus | null; qnx_offline?: { error?: string } | null; sup?: Sup | null;
  auth?: { v?: number; w?: number; tick?: number; atMs?: number; state?: string; src?: string; age_ms?: number } | null;
  drive?: { v?: number; w?: number } | null;
  request?: { v?: number; w?: number; source?: string };
  autopilot?: { enabled?: boolean; cruise?: number };
  plant?: Plant | null;
  open_incident?: number | null;
}
export interface QEvent {
  src?: 'safety' | 'supervisor' | string; boot?: number; id?: number; t_ms?: number;
  type?: string; from?: string; to?: string; reason?: string; sensor_reason?: string; dmin?: number; auth_v?: number;
  v_enc?: number; seq?: number; sup_bits?: number; valid?: number;
  child?: string; kind?: string; pid?: number; status?: number; failures?: number;
  text?: string; key: string; rx_ms?: number; incident?: number | null; plant?: Plant;
}
export interface IncidentMeta { id: number; opened_ms?: number; closed_ms?: number | null; trigger?: string; final_state?: string | null; events?: number }
export interface IncidentDetail { id: number; opened_ms?: number; closed_ms?: number | null; trigger?: string; final_state?: string | null; events?: QEvent[] }
export interface Summary { title?: string; lines?: string[]; stats?: Record<string, number | string> }
export interface ActionMeta { label?: string; group?: string }
export interface ActionResult { ok?: boolean; error?: string; result?: unknown; state?: unknown; [k: string]: unknown }
