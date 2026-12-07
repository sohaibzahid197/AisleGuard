/*
 * Warehouse "plant" simulator: the physical world and the robot hardware (motors, LiDAR, encoders, bumper).
 * It has NO safety logic. It drives the motors only with the velocity most recently authorised by the QNX
 * safety controller; without a fresh authorisation its drive watchdog brakes to a stop (like a real motor
 * drive whose command stream stops).
 * SPDX-License-Identifier: Apache-2.0
 */
import { NBEAMS } from './protocol.ts';

export interface Rect { x: number; y: number; w: number; h: number }
export interface Obstacle { id: number; kind: 'person' | 'pallet' | 'box'; x: number; y: number; r: number; vx: number; vy: number; until?: number; label?: string }
export interface Pose { x: number; y: number; th: number }

export const WORLD = { w: 24, h: 14 };
export const ROBOT_RADIUS = 0.35;
export const WHEEL_BASE = 0.5;
export const LIDAR_MAX = 8.0;
export const LIDAR_MIN = 0.05;

/** Shelving: three racks with two long aisles between them, plus a cross aisle. */
export const SHELVES: Rect[] = [
  { x: 3, y: 2.2, w: 8, h: 1.2 }, { x: 13, y: 2.2, w: 8, h: 1.2 },
  { x: 3, y: 6.4, w: 8, h: 1.2 }, { x: 13, y: 6.4, w: 8, h: 1.2 },
  { x: 3, y: 10.6, w: 8, h: 1.2 }, { x: 13, y: 10.6, w: 8, h: 1.2 },
];

/** Patrol route (a loop through both aisles). */
export const ROUTE: { x: number; y: number }[] = [
  { x: 2, y: 4.9 }, { x: 22, y: 4.9 }, { x: 22, y: 9.1 }, { x: 2, y: 9.1 },
];

export interface DriveCmd { v: number; w: number; tick: number; atMs: number }

export class Plant {
  pose: Pose = { x: 2, y: 4.9, th: 0 };
  v = 0;           // actual linear speed m/s
  w = 0;           // actual angular speed rad/s
  obstacles: Obstacle[] = [];
  bumper = false;
  odometer = 0;
  seq = 0;
  lastRanges: number[] = new Array(NBEAMS).fill(LIDAR_MAX);
  private nextObs = 1;
  private noiseState = 1;
  watchdogBraking = false;

  static readonly ACCEL = 1.0;        // m/s^2
  static readonly DECEL = 2.5;        // m/s^2 (drive braking)
  static readonly DRIVE_WATCHDOG_MS = 300;

  reset() {
    this.pose = { x: 2, y: 4.9, th: 0 };
    this.v = 0; this.w = 0; this.obstacles = []; this.bumper = false; this.odometer = 0;
  }

  addObstacle(o: Omit<Obstacle, 'id'>): Obstacle {
    const ob = { ...o, id: this.nextObs++ };
    this.obstacles.push(ob);
    return ob;
  }
  removeObstacle(id: number) { this.obstacles = this.obstacles.filter((o) => o.id !== id); }
  clearObstacles() { this.obstacles = []; }

  /** Place an obstacle a given distance ahead of the robot (body edge to obstacle surface). */
  obstacleAhead(dist: number, kind: Obstacle['kind'] = 'person', r = 0.3, lateral = 0): Obstacle {
    const d = ROBOT_RADIUS + dist + r;
    const { x, y, th } = this.pose;
    return this.addObstacle({
      kind, r,
      x: x + Math.cos(th) * d - Math.sin(th) * lateral,
      y: y + Math.sin(th) * d + Math.cos(th) * lateral,
      vx: 0, vy: 0, label: kind === 'person' ? 'worker' : kind,
    });
  }

  private noise() {
    // small deterministic pseudo-noise so consecutive LiDAR frames are never bit-identical
    this.noiseState = (this.noiseState * 1103515245 + 12345) & 0x7fffffff;
    return (this.noiseState / 0x7fffffff - 0.5) * 0.01;
  }

  beamAngle(i: number) { return -Math.PI / 2 + (i * Math.PI) / (NBEAMS - 1); }

  /** Ray-cast every beam against walls, shelves and obstacles. Range is measured from the robot body edge. */
  scan(): number[] {
    const out: number[] = [];
    for (let i = 0; i < NBEAMS; i++) {
      const a = this.pose.th + this.beamAngle(i);
      const dx = Math.cos(a), dy = Math.sin(a);
      const ox = this.pose.x + dx * ROBOT_RADIUS, oy = this.pose.y + dy * ROBOT_RADIUS;
      let best = LIDAR_MAX;
      // walls
      if (dx > 1e-9) best = Math.min(best, (WORLD.w - ox) / dx);
      if (dx < -1e-9) best = Math.min(best, -ox / dx);
      if (dy > 1e-9) best = Math.min(best, (WORLD.h - oy) / dy);
      if (dy < -1e-9) best = Math.min(best, -oy / dy);
      for (const s of SHELVES) best = Math.min(best, rayRect(ox, oy, dx, dy, s));
      for (const o of this.obstacles) best = Math.min(best, rayCircle(ox, oy, dx, dy, o.x, o.y, o.r));
      const r = Math.max(LIDAR_MIN, Math.min(LIDAR_MAX, best + this.noise()));
      out.push(r);
    }
    this.lastRanges = out;
    return out;
  }

  /** Advance physics by dt seconds with the drive command (already gated by the caller). */
  step(dt: number, cmd: { v: number; w: number } | null, nowMs: number) {
    // obstacles move
    for (const o of this.obstacles) {
      o.x += o.vx * dt; o.y += o.vy * dt;
      if (o.until !== undefined && nowMs >= o.until) { o.vx = 0; o.vy = 0; delete o.until; }
    }
    this.obstacles = this.obstacles.filter((o) => o.x > -2 && o.x < WORLD.w + 2 && o.y > -2 && o.y < WORLD.h + 2);

    this.watchdogBraking = cmd === null;
    const tv = cmd ? cmd.v : 0;
    const tw = cmd ? cmd.w : 0;
    if (this.v < tv) this.v = Math.min(tv, this.v + Plant.ACCEL * dt);
    else this.v = Math.max(tv, this.v - Plant.DECEL * dt);
    const dw = 3.0 * dt;
    this.w = this.w < tw ? Math.min(tw, this.w + dw) : Math.max(tw, this.w - dw);

    const nx = this.pose.x + Math.cos(this.pose.th) * this.v * dt;
    const ny = this.pose.y + Math.sin(this.pose.th) * this.v * dt;
    const nth = normAngle(this.pose.th + this.w * dt);
    if (this.collides(nx, ny)) {
      this.bumper = true;     // physical contact: the robot cannot move into the obstacle
      this.v = 0;
    } else {
      this.bumper = false;
      this.odometer += Math.hypot(nx - this.pose.x, ny - this.pose.y);
      this.pose = { x: nx, y: ny, th: nth };
    }
    if (this.collides(this.pose.x, this.pose.y)) this.bumper = true;
  }

  collides(x: number, y: number): boolean {
    const r = ROBOT_RADIUS;
    if (x - r < 0 || y - r < 0 || x + r > WORLD.w || y + r > WORLD.h) return true;
    for (const s of SHELVES) {
      const cx = Math.max(s.x, Math.min(x, s.x + s.w)), cy = Math.max(s.y, Math.min(y, s.y + s.h));
      if (Math.hypot(x - cx, y - cy) < r) return true;
    }
    for (const o of this.obstacles) if (Math.hypot(x - o.x, y - o.y) < r + o.r) return true;
    return false;
  }

  /** Encoders report what the wheels actually do. */
  encoders(): { l: number; r: number } {
    return { l: this.v - (this.w * WHEEL_BASE) / 2, r: this.v + (this.w * WHEEL_BASE) / 2 };
  }

  snapshot() {
    return {
      pose: { ...this.pose }, v: this.v, w: this.w, bumper: this.bumper, odometer: this.odometer,
      obstacles: this.obstacles.map((o) => ({ id: o.id, kind: o.kind, x: o.x, y: o.y, r: o.r, label: o.label, moving: o.vx !== 0 || o.vy !== 0 })),
      ranges: this.lastRanges.slice(), watchdogBraking: this.watchdogBraking,
    };
  }
}

/** Pure-pursuit style route follower. Produces a REQUEST only; QNX decides what is authorised. */
export class Autopilot {
  enabled = false;
  cruise = 0.6;
  wp = 1;
  request(p: Pose): { v: number; w: number } {
    if (!this.enabled) return { v: 0, w: 0 };
    let tgt = ROUTE[this.wp];
    if (Math.hypot(tgt.x - p.x, tgt.y - p.y) < 0.6) { this.wp = (this.wp + 1) % ROUTE.length; tgt = ROUTE[this.wp]; }
    const err = normAngle(Math.atan2(tgt.y - p.y, tgt.x - p.x) - p.th);
    const w = Math.max(-1.0, Math.min(1.0, 2.0 * err));
    const v = Math.abs(err) > 0.5 ? 0.05 : this.cruise * Math.max(0.3, 1 - Math.abs(err));
    return { v, w };
  }
}

export function normAngle(a: number) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

function rayRect(ox: number, oy: number, dx: number, dy: number, r: Rect): number {
  let tmin = -Infinity, tmax = Infinity;
  for (const [o, d, lo, hi] of [[ox, dx, r.x, r.x + r.w], [oy, dy, r.y, r.y + r.h]] as const) {
    if (Math.abs(d) < 1e-12) { if (o < lo || o > hi) return Infinity; continue; }
    let t1 = (lo - o) / d, t2 = (hi - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
  }
  if (tmax < Math.max(tmin, 0)) return Infinity;
  return tmin >= 0 ? tmin : 0;
}

function rayCircle(ox: number, oy: number, dx: number, dy: number, cx: number, cy: number, r: number): number {
  const fx = ox - cx, fy = oy - cy;
  const b = fx * dx + fy * dy, c = fx * fx + fy * fy - r * r;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const s = Math.sqrt(disc);
  const t1 = -b - s, t2 = -b + s;
  if (t1 >= 0) return t1;
  if (t2 >= 0) return 0;
  return Infinity;
}
