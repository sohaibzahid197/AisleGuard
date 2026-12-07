import { useEffect, useRef } from 'react';
import type { Obstacle, Plant } from './types';
import { num, stateStyle, OFFLINE_STYLE } from './util';

export const WORLD = { w: 24, h: 14 };
const SHELVES: [number, number, number, number][] = [
  [3, 2.2, 8, 1.2], [13, 2.2, 8, 1.2], [3, 6.4, 8, 1.2], [13, 6.4, 8, 1.2], [3, 10.6, 8, 1.2], [13, 10.6, 8, 1.2],
];
const ROUTE: [number, number][] = [[2, 4.9], [22, 4.9], [22, 9.1], [2, 9.1]];
const R_BODY = 0.35;

interface Props {
  plant: Plant | null | undefined;
  stopDist?: number | null;
  warnDist?: number | null;
  state?: string | null;
  offline: boolean;
  /** Click on floor (world metres) or on an obstacle. Omit for read-only (replay). */
  onFloor?: (x: number, y: number) => void;
  onObstacle?: (o: Obstacle) => void;
  smooth?: boolean;
}

interface Pose { x: number; y: number; th: number }

export function MapCanvas(p: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const cvs = useRef<HTMLCanvasElement>(null);
  const props = useRef(p);
  props.current = p;
  const anim = useRef<{ from: Pose | null; to: Pose | null; t0: number }>({ from: null, to: null, t0: 0 });
  const geo = useRef({ s: 1, ox: 0, oy: 0 });

  // Retarget interpolation when a new pose arrives (10 Hz).
  const pose = p.plant?.pose;
  useEffect(() => {
    if (!pose || num(pose.x) === null || num(pose.y) === null) return;
    const a = anim.current;
    const now = performance.now();
    const cur = a.to && a.from ? lerpPose(a.from, a.to, Math.min(1, (now - a.t0) / 100)) : null;
    a.from = cur ?? { x: pose.x, y: pose.y, th: pose.th ?? 0 };
    a.to = { x: pose.x, y: pose.y, th: num(pose.th) ?? 0 };
    a.t0 = now;
  }, [pose?.x, pose?.y, pose?.th]);

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (t - last < 16) return; // cap ~60 fps
      last = t;
      draw(t);
    };
    const draw = (t: number) => {
      const c = cvs.current, w = wrap.current;
      if (!c || !w) return;
      const dpr = window.devicePixelRatio || 1;
      const W = w.clientWidth, H = w.clientHeight;
      if (W < 10 || H < 10) return;
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
        c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
        c.style.width = W + 'px'; c.style.height = H + 'px';
      }
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const s = Math.min(W / WORLD.w, H / WORLD.h);
      const ox = (W - WORLD.w * s) / 2, oy = (H - WORLD.h * s) / 2;
      geo.current = { s, ox, oy };
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.translate(ox, oy);
      ctx.scale(s, s);
      const P = props.current;
      drawFloor(ctx, s);
      const plant = P.plant;
      if (plant) {
        const a = anim.current;
        const ps: Pose | null = P.smooth !== false && a.from && a.to ? lerpPose(a.from, a.to, Math.min(1, (performance.now() - a.t0) / 100))
          : plant.pose ? { x: plant.pose.x, y: plant.pose.y, th: plant.pose.th } : null;
        for (const o of Array.isArray(plant.obstacles) ? plant.obstacles : []) drawObstacle(ctx, o, s);
        if (ps) drawRobot(ctx, ps, plant.ranges, P, s, t);
      }
      if (P.offline) {
        ctx.fillStyle = 'rgba(11,18,32,0.35)';
        ctx.fillRect(0, 0, WORLD.w, WORLD.h);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const onClick = (e: React.MouseEvent) => {
    const P = props.current;
    if (!P.onFloor && !P.onObstacle) return;
    const r = (e.target as HTMLElement).getBoundingClientRect();
    const g = geo.current;
    const x = (e.clientX - r.left - g.ox) / g.s, y = (e.clientY - r.top - g.oy) / g.s;
    if (x < 0 || y < 0 || x > WORLD.w || y > WORLD.h) return;
    const obs = Array.isArray(P.plant?.obstacles) ? P.plant!.obstacles : [];
    const hit = obs.find((o) => Math.hypot(o.x - x, o.y - y) <= (num(o.r) ?? 0.3) + 0.25);
    if (hit) P.onObstacle?.(hit);
    else P.onFloor?.(Math.round(x * 100) / 100, Math.round(y * 100) / 100);
  };

  return (
    <div ref={wrap} className="map-wrap">
      <canvas ref={cvs} onClick={onClick} style={{ cursor: p.onFloor ? 'crosshair' : 'default' }} />
    </div>
  );
}

function lerpPose(a: Pose, b: Pose, k: number): Pose {
  let d = b.th - a.th;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, th: a.th + d * k };
}

function drawFloor(ctx: CanvasRenderingContext2D, s: number) {
  ctx.fillStyle = '#111b2e';
  ctx.fillRect(0, 0, WORLD.w, WORLD.h);
  // grid
  ctx.strokeStyle = 'rgba(148,163,184,0.06)';
  ctx.lineWidth = 1 / s;
  ctx.beginPath();
  for (let x = 0; x <= WORLD.w; x++) { ctx.moveTo(x, 0); ctx.lineTo(x, WORLD.h); }
  for (let y = 0; y <= WORLD.h; y++) { ctx.moveTo(0, y); ctx.lineTo(WORLD.w, y); }
  ctx.stroke();
  // aisle edge markings (yellow floor tape)
  ctx.strokeStyle = 'rgba(250,204,21,0.35)';
  ctx.lineWidth = 0.05;
  ctx.setLineDash([0.4, 0.25]);
  for (const y of [3.9, 5.9, 8.1, 10.1]) { ctx.beginPath(); ctx.moveTo(1.2, y); ctx.lineTo(22.8, y); ctx.stroke(); }
  ctx.setLineDash([]);
  // route
  ctx.strokeStyle = 'rgba(34,211,238,0.35)';
  ctx.lineWidth = 0.06;
  ctx.setLineDash([0.3, 0.2]);
  ctx.beginPath();
  ROUTE.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);
  for (const [x, y] of ROUTE) { ctx.fillStyle = 'rgba(34,211,238,0.6)'; ctx.beginPath(); ctx.arc(x, y, 0.1, 0, 7); ctx.fill(); }
  // shelves with rack detail
  for (const [x, y, w, h] of SHELVES) {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#3b4a63';
    ctx.lineWidth = 0.06;
    ctx.strokeRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(96,165,250,0.25)';
    ctx.lineWidth = 0.03;
    ctx.beginPath();
    for (let bx = x + 1; bx < x + w; bx += 1) { ctx.moveTo(bx, y); ctx.lineTo(bx, y + h); }
    ctx.moveTo(x, y + h / 2); ctx.lineTo(x + w, y + h / 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(245,158,11,0.18)';
    for (let bx = x + 0.15; bx < x + w - 0.5; bx += 1) { ctx.fillRect(bx, y + 0.12, 0.7, 0.4); ctx.fillRect(bx, y + 0.68, 0.7, 0.4); }
  }
  // walls
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 0.12;
  ctx.strokeRect(0.06, 0.06, WORLD.w - 0.12, WORLD.h - 0.12);
}

function drawObstacle(ctx: CanvasRenderingContext2D, o: Obstacle, s: number) {
  const x = num(o.x), y = num(o.y);
  if (x === null || y === null) return;
  const r = num(o.r) ?? 0.3;
  if (o.kind === 'person') {
    ctx.fillStyle = 'rgba(250,204,21,0.18)';
    ctx.beginPath(); ctx.arc(x, y, r + 0.25, 0, 7); ctx.fill();
    ctx.fillStyle = '#facc15';
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    ctx.fillStyle = '#0b1220';
    ctx.beginPath(); ctx.arc(x, y, r * 0.45, 0, 7); ctx.fill(); // head (top view)
  } else {
    ctx.fillStyle = o.kind === 'pallet' ? '#b45309' : '#a16207';
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 0.03;
    ctx.strokeRect(x - r, y - r, 2 * r, 2 * r);
    ctx.beginPath(); ctx.moveTo(x - r, y); ctx.lineTo(x + r, y); ctx.moveTo(x, y - r); ctx.lineTo(x, y + r); ctx.stroke();
  }
  label(ctx, s, x, y + r + 0.35, o.kind === 'person' ? 'PERSON' : String(o.label || o.kind || 'obstacle').toUpperCase(), o.kind === 'person' ? '#facc15' : '#fcd34d');
}

function label(ctx: CanvasRenderingContext2D, s: number, x: number, y: number, text: string, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1 / s, 1 / s);
  ctx.font = '600 10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function drawRobot(ctx: CanvasRenderingContext2D, p: Pose, ranges: unknown, P: Props, s: number, t: number) {
  const st = P.offline ? OFFLINE_STYLE : stateStyle(P.state);
  // LiDAR rays (plant simulator ranges)
  if (Array.isArray(ranges)) {
    ranges.forEach((rv, i) => {
      const r = num(rv);
      if (r === null) return;
      const a = p.th + ((-90 + (i * 180) / 14) * Math.PI) / 180;
      const sx = p.x + R_BODY * Math.cos(a), sy = p.y + R_BODY * Math.sin(a);
      const ex = sx + r * Math.cos(a), ey = sy + r * Math.sin(a);
      ctx.strokeStyle = r < 1 ? 'rgba(248,113,113,0.55)' : 'rgba(34,211,238,0.22)';
      ctx.lineWidth = 0.025;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
      if (r < 7.9) { ctx.fillStyle = r < 1 ? '#f87171' : '#67e8f9'; ctx.beginPath(); ctx.arc(ex, ey, 0.05, 0, 7); ctx.fill(); }
    });
  }
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.th);
  // zones from QNX (warning amber, protective red) — drawn only when QNX values are present
  const warn = num(P.warnDist), stop = num(P.stopDist);
  const alpha = P.offline ? 0.25 : 1;
  if (warn !== null && warn > 0) {
    ctx.fillStyle = `rgba(245,158,11,${0.12 * alpha})`;
    ctx.strokeStyle = `rgba(245,158,11,${0.7 * alpha})`;
    ctx.lineWidth = 0.03;
    ctx.fillRect(R_BODY, -0.5, warn, 1); ctx.strokeRect(R_BODY, -0.5, warn, 1);
  }
  if (stop !== null && stop > 0) {
    ctx.fillStyle = `rgba(239,68,68,${0.22 * alpha})`;
    ctx.strokeStyle = `rgba(239,68,68,${0.9 * alpha})`;
    ctx.lineWidth = 0.04;
    ctx.fillRect(R_BODY, -0.5, stop, 1); ctx.strokeRect(R_BODY, -0.5, stop, 1);
  }
  // state glow
  const pulse = 0.5 + 0.5 * Math.sin(t / 250);
  const g = ctx.createRadialGradient(0, 0, R_BODY, 0, 0, R_BODY + 0.6);
  g.addColorStop(0, hexA(st.color, 0.55 * (0.6 + 0.4 * pulse)));
  g.addColorStop(1, hexA(st.color, 0));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0, 0, R_BODY + 0.6, 0, 7); ctx.fill();
  // AMR body: rounded square chassis + circular safety skirt
  ctx.fillStyle = '#0f172a';
  ctx.strokeStyle = st.color;
  ctx.lineWidth = 0.06;
  ctx.beginPath(); ctx.arc(0, 0, R_BODY, 0, 7); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#334155';
  roundRect(ctx, -0.22, -0.2, 0.42, 0.4, 0.06); ctx.fill();
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(-0.2, -0.33, 0.26, 0.06); ctx.fillRect(-0.2, 0.27, 0.26, 0.06); // wheels
  ctx.fillStyle = '#22d3ee';
  ctx.beginPath(); ctx.arc(0.18, 0, 0.07, 0, 7); ctx.fill(); // lidar head
  ctx.fillStyle = st.color;
  ctx.beginPath(); ctx.moveTo(0.34, 0); ctx.lineTo(0.22, -0.09); ctx.lineTo(0.22, 0.09); ctx.closePath(); ctx.fill();
  ctx.restore();
  // state banner above robot
  ctx.save();
  ctx.translate(p.x, p.y - R_BODY - 0.45);
  ctx.scale(1 / s, 1 / s);
  ctx.font = '700 11px system-ui, sans-serif';
  const text = `${st.glyph} ${st.label}`;
  const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = 'rgba(11,18,32,0.9)';
  ctx.strokeStyle = st.color;
  ctx.lineWidth = 1.5;
  roundRect(ctx, -w / 2, -11, w, 18, 4); ctx.fill(); ctx.stroke();
  ctx.fillStyle = st.color;
  ctx.textAlign = 'center';
  ctx.fillText(text, 0, 2);
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function hexA(hex: string, a: number) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
