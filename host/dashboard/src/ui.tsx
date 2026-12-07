import { useState, type ReactNode } from 'react';
import { stateStyle, OFFLINE_STYLE } from './util';

export function Panel(p: { id: string; title: string; source?: string; children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <section className={'panel ' + (p.className ?? '')} aria-labelledby={`h-${p.id}`}>
      <header className="panel-h">
        <span className="panel-id">{p.id}</span>
        <h2 id={`h-${p.id}`}>{p.title}</h2>
        {p.source && <span className="src">{p.source}</span>}
        {p.right && <span className="panel-right">{p.right}</span>}
      </header>
      <div className="panel-b">{p.children}</div>
    </section>
  );
}

export function StateBadge(p: { state?: string | null; offline?: boolean; big?: boolean }) {
  const st = p.offline ? OFFLINE_STYLE : stateStyle(p.state);
  return (
    <span className={`badge ${st.cls} ${p.big ? 'big' : ''}`} style={{ ['--c' as string]: st.color }}>
      <span className="glyph" aria-hidden>{st.glyph}</span>{st.label}
    </span>
  );
}

export function KV(p: { k: string; v: ReactNode; stale?: boolean; tone?: 'ok' | 'warn' | 'bad' | 'muted' }) {
  return (
    <div className={`kv ${p.stale ? 'stale' : ''} ${p.tone ?? ''}`}>
      <span className="k">{p.k}</span>
      <span className="v">{p.v}</span>
    </div>
  );
}

export type Runner = (action: string, params?: Record<string, unknown>) => Promise<unknown>;

/** Button that posts an action; `danger` requires a second confirming click. */
export function ActBtn(p: { run: Runner; action: string; params?: Record<string, unknown>; children: ReactNode; danger?: boolean; disabled?: boolean; kind?: string; title?: string }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const click = async () => {
    if (p.danger && !armed) { setArmed(true); setTimeout(() => setArmed(false), 4000); return; }
    setArmed(false); setBusy(true);
    try { await p.run(p.action, p.params); } finally { setBusy(false); }
  };
  return (
    <button className={`btn ${p.kind ?? ''} ${armed ? 'armed' : ''}`} disabled={p.disabled || busy} onClick={click} title={p.title ?? p.action}>
      {armed ? '⚠ Click again to confirm' : p.children}
    </button>
  );
}

export const SimTag = () => <span className="simtag">SIMULATED FAULT</span>;
