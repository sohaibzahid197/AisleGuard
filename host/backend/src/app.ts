/*
 * AisleGuard host application: wires the QNX link, the plant simulator, the route autopilot and the event store.
 *
 * Authority rule: the plant moves ONLY with the latest authorisation received from the QNX safety controller
 * (status or move reply). If that authorisation is older than 300 ms, if the link is down, or if QNX reports the
 * controller unreachable, the plant gets no drive command and its drive watchdog brakes to a stop.
 * SPDX-License-Identifier: Apache-2.0
 */
import { EventEmitter } from 'node:events';
import { QnxLink } from './link.ts';
import { Plant, Autopilot } from './plant.ts';
import { EventStore } from './incidents.ts';
import * as P from './protocol.ts';

export interface AuthState { v: number; w: number; tick: number; atMs: number; state: P.SafetyState; src: 'status' | 'reply' }

export interface AppOptions { linkPort: number; logDir?: string; stepHz?: number; tokenFile?: string | null }

export class App extends EventEmitter {
  link: QnxLink;
  plant = new Plant();
  auto = new Autopilot();
  store: EventStore;
  status: P.QnxStatus | null = null;
  statusRxMs = 0;
  offline: P.QnxOffline | null = null;
  sup: P.QnxSup | null = null;
  supRxMs = 0;
  hello: P.QnxHello | null = null;
  auth: AuthState | null = null;
  manual: { v: number; w: number; until: number } | null = null;
  blackholeUntil = 0;
  private clockOffset: number | null = null;   // min(host_now - qnx_ms) on this connection: QNX time -> host time
  replies: P.QnxReply[] = [];
  static captureSeq() { return Math.floor((performance.timeOrigin + performance.now() - Date.UTC(2026, 0, 1)) / 50); }
  frameSeq = App.captureSeq();   // 50 ms capture clock: monotonic within a run, increasing across restarts, fits uint32 for years
  private timer: NodeJS.Timeout | null = null;
  private moveTimer: NodeJS.Timeout | null = null;
  private lastStep = Date.now();
  private pending = new Map<number, (r: P.QnxReply) => void>();
  appliedTrace: { t: number; v: number; state: string }[] = [];   // for tests

  static readonly AUTH_MAX_AGE_MS = 300;
  static readonly HALT_PATROL = new Set<string>(['SENSOR_FAULT', 'EMERGENCY_STOP', 'LOCKOUT', 'RECOVERY_PENDING', 'RECOVERY_VALIDATION', 'INITIALIZING', 'IDLE', 'SHUTDOWN']);

  private opts: AppOptions;

  constructor(opts: AppOptions) {
    super();
    this.opts = opts;
    this.link = new QnxLink(opts.linkPort, '127.0.0.1', opts.tokenFile ?? null);
    this.store = new EventStore(opts.logDir);
    this.link.on('message', (m: P.QnxMessage) => this.onMessage(m));
    this.link.on('connect', () => { this.clockOffset = null; this.emit('link', true); });
    this.link.on('disconnect', () => {
      this.auth = null;
      for (const [id, r] of this.pending) r({ t: 'reply', id, op: '?', ok: 0, result: 'LINK_LOST' });   // ids restart per connection
      this.pending.clear();
      this.emit('link', false);
    });
  }

  async start() {
    await this.link.listen();
    const hz = this.opts.stepHz ?? 20;
    this.timer = setInterval(() => this.tick(), 1000 / hz);
    this.moveTimer = setInterval(() => this.sendMove(), 100);
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.moveTimer) clearInterval(this.moveTimer);
    await this.link.close();
  }

  get blackhole() { return Date.now() < this.blackholeUntil; }

  private onMessage(m: P.QnxMessage) {
    if (this.blackhole) return;              // simulated network outage: nothing arrives
    const now = Date.now();
    switch (m.t) {
      case 'hello': this.hello = m; break;
      case 'status':
        if (m.online === 1) {
          this.status = m; this.statusRxMs = now; this.offline = null;
          // a fault/E-stop/LOCKOUT ends the patrol: after recovery the operator restarts it deliberately (no surprise resume)
          if (this.auto.enabled && App.HALT_PATROL.has(m.state)) { this.auto.enabled = false; this.emit('autopilot', 'stopped: ' + m.state); }
          // age the decision from when QNX made it, so a queued backlog of old status lines cannot look fresh
          const off = now - m.qnx_ms;
          if (this.clockOffset === null || off < this.clockOffset) this.clockOffset = off;
          this.takeAuth(m.auth_v, m.auth_w, m.tick, m.state, 'status', m.qnx_ms + this.clockOffset);
        } else {
          this.offline = m; this.status = null; this.auth = null;
        }
        break;
      case 'sup':
        if (m.online === 1) { this.sup = m; this.supRxMs = now; } else this.sup = null;
        break;
      case 'event': {
        this.store.lastGap = null;
        const se = this.store.add(m, this.plant.snapshot());
        if (this.store.lastGap) this.emit('event', this.store.lastGap);
        if (se) this.emit('event', se);
        break;
      }
      case 'reply':
        this.replies.push(m);
        if (this.replies.length > 200) this.replies.shift();
        if (m.state && m.state !== 'MOVING' && m.state !== 'SLOWDOWN') {
          this.auth = { v: 0, w: 0, tick: this.auth?.tick ?? 0, atMs: now, state: m.state, src: 'reply' };   // revocation needs no freshness
        } else if (m.op === 'M' && m.state && m.auth_v !== undefined && m.tick !== undefined)
          this.takeAuth(m.auth_v, m.auth_w ?? 0, m.tick, m.state, 'reply');
        this.pending.get(m.id)?.(m);
        this.pending.delete(m.id);
        this.emit('reply', m);
        break;
    }
  }

  private takeAuth(v: number, w: number, tick: number, state: P.SafetyState, src: AuthState['src'], atMs = Date.now()) {
    // ignore an out-of-order older decision, unless ours is aging (e.g. the controller restarted and its tick reset)
    if (this.auth && tick < this.auth.tick && Date.now() - this.auth.atMs < 200) return;
    this.auth = { v, w, tick, atMs, state, src };
  }

  /** The drive command the plant may use right now, or null (watchdog brake). */
  driveCommand(now = Date.now()): { v: number; w: number } | null {
    if (!this.link.connected || this.blackhole || !this.auth) return null;
    if (now - this.auth.atMs > App.AUTH_MAX_AGE_MS) return null;
    if (this.auth.state !== 'MOVING' && this.auth.state !== 'SLOWDOWN') return { v: 0, w: 0 };
    return { v: this.auth.v, w: this.auth.w };
  }

  requested(now = Date.now()): { v: number; w: number; source: string } {
    if (this.manual && now < this.manual.until) return { v: this.manual.v, w: this.manual.w, source: 'manual' };
    this.manual = null;
    if (this.auto.enabled) return { ...this.auto.request(this.plant.pose), source: 'autopilot' };
    return { v: 0, w: 0, source: 'none' };
  }

  private tick() {
    const now = Date.now();
    const dt = Math.min(0.1, (now - this.lastStep) / 1000);
    this.lastStep = now;
    const cmd = this.driveCommand(now);
    this.plant.step(dt, cmd, now);
    this.appliedTrace.push({ t: now, v: this.plant.v, state: this.auth?.state ?? 'NONE' });
    if (this.appliedTrace.length > 4000) this.appliedTrace.splice(0, 1000);
    const ranges = this.plant.scan();
    const enc = this.plant.encoders();
    if (this.link.connected && !this.blackhole) {
      // seq is the capture clock (50 ms units from a monotonic base): QNX uses it to detect transport backlog
      this.frameSeq = Math.max(this.frameSeq + 1, App.captureSeq());
      this.link.send(P.cmdFrame(this.frameSeq, enc.l, enc.r, this.plant.bumper, ranges));
    }
  }

  private sendMove() {
    if (!this.link.connected || this.blackhole) return;
    const r = this.requested();
    if (r.source === 'none') return;
    this.link.send(P.cmdMove(this.link.id(), r.v, r.w));
  }

  /** Send one allowlisted command and wait for the gateway reply. */
  command(build: (id: number) => string, timeoutMs = 3000): Promise<P.QnxReply> {
    return new Promise((resolve, reject) => {
      if (!this.link.connected) return reject(new Error('QNX gateway not connected'));
      if (this.blackhole) return reject(new Error('link in simulated outage'));
      const id = this.link.id();
      const done = (r: P.QnxReply) => { clearTimeout(t); resolve(r); };
      const t = setTimeout(() => { if (this.pending.get(id) === done) this.pending.delete(id); reject(new Error('timeout waiting for QNX reply')); }, timeoutMs);
      this.pending.set(id, done);
      this.link.send(build(id));
    });
  }

  view() {
    const now = Date.now();
    return {
      now,
      link: {
        connected: this.link.connected, since: this.link.connectedAt, rx_age_ms: this.link.lastRxMs ? now - this.link.lastRxMs : null,
        rejected_lines: this.link.rxRejected, connects: this.link.connects, blackhole_ms: Math.max(0, this.blackholeUntil - now),
        gateway: this.hello,
      },
      qnx: this.status ? { ...this.status, rx_age_ms: now - this.statusRxMs } : null,
      qnx_offline: this.offline,
      sup: this.sup ? { ...this.sup, rx_age_ms: now - this.supRxMs } : null,
      auth: this.auth ? { ...this.auth, age_ms: now - this.auth.atMs } : null,
      drive: this.driveCommand(now),
      request: this.requested(now),
      autopilot: { enabled: this.auto.enabled, cruise: this.auto.cruise },
      plant: this.plant.snapshot(),
      open_incident: this.store.openIncident?.id ?? null,
    };
  }
}
