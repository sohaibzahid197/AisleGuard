import { useEffect, useMemo, useState } from 'react';
import type { IncidentDetail, IncidentMeta, QEvent, Summary } from './types';
import { getJson } from './api';
import { Panel, StateBadge } from './ui';
import { MapCanvas } from './MapCanvas';
import { clock, component, evType, fx, int } from './util';

interface Explain { advisory?: boolean; label?: string; ok?: boolean; text?: string; model?: string; ms?: number; error?: string }

export function Replay({ openIncident }: { openIncident: number | null | undefined }) {
  const [list, setList] = useState<IncidentMeta[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [det, setDet] = useState<IncidentDetail | null>(null);
  const [sum, setSum] = useState<Summary | null>(null);
  const [idx, setIdx] = useState(0);
  const [play, setPlay] = useState(false);
  const [ai, setAi] = useState<Explain | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let dead = false;
    const load = () => getJson<IncidentMeta[]>('api/incidents').then((l) => { if (!dead) { setList(Array.isArray(l) ? l : []); setErr(null); } }).catch((e: Error) => !dead && setErr(e.message));
    load();
    const t = setInterval(load, 3000);
    return () => { dead = true; clearInterval(t); };
  }, []);

  useEffect(() => {
    if (sel === null) return;
    let dead = false;
    setDet(null); setSum(null); setAi(null); setIdx(0); setPlay(false);
    getJson<IncidentDetail>(`api/incidents/${sel}`).then((d) => !dead && setDet(d)).catch((e: Error) => !dead && setErr(e.message));
    getJson<Summary>(`api/incidents/${sel}/summary`).then((d) => !dead && setSum(d)).catch(() => {});
    return () => { dead = true; };
  }, [sel, reload]);

  const evs: QEvent[] = useMemo(() => (Array.isArray(det?.events) ? det!.events! : []), [det]);
  useEffect(() => {
    if (!play) return;
    const t = setInterval(() => setIdx((i) => { if (i >= evs.length - 1) { setPlay(false); return i; } return i + 1; }), 900);
    return () => clearInterval(t);
  }, [play, evs.length]);

  const cur = evs[Math.min(idx, evs.length - 1)];
  // state at this step: latest safety STATE "to" up to idx
  const stateAt = useMemo(() => { for (let i = Math.min(idx, evs.length - 1); i >= 0; i--) { const e = evs[i]; if (e?.src === 'safety' && e.to) return e.to; } return null; }, [evs, idx]);

  const explain = async () => {
    if (sel === null) return;
    setAiBusy(true); setAi(null);
    try { setAi(await getJson<Explain>(`api/incidents/${sel}/explain`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })); }
    catch (e) { setAi({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
    finally { setAiBusy(false); }
  };

  return (
    <div className="replay">
      <Panel id="G" title="Incidents" source="recorded QNX events (host log)">
        {err && <div className="bad small">{err}</div>}
        {list === null ? <div className="muted">Loading…</div> : list.length === 0 ? <div className="muted">No incidents recorded yet. Inject a fault to create one.</div> : (
          <ul className="inc-list">
            {[...list].reverse().map((i) => (
              <li key={i.id} className={sel === i.id ? 'sel' : ''} onClick={() => setSel(i.id)}>
                <b>#{i.id}</b> <span className="muted mono">{clock(i.opened_ms)}</span>
                <div>{i.trigger ?? '—'}</div>
                <div className="small">{i.closed_ms ? <>closed → <StateBadge state={i.final_state} /></> : <span className="warn">● open</span>} · {int(i.events)} events</div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel id="G" title={sel === null ? 'Replay' : `Replay incident #${sel}`} source="event + plant snapshot at receipt"
        right={sel !== null && <button className="btn sm" onClick={() => setReload((r) => r + 1)}>{openIncident === sel ? '↻ reload (open)' : '↻ reload'}</button>}>
        {sel === null ? <div className="muted">Select an incident.</div> : !det ? <div className="muted">Loading…</div> : evs.length === 0 ? <div className="muted">Incident has no events.</div> : (
          <div className="rp">
            <div className="rp-map" style={{ position: 'relative' }}>
              <div style={{ position: 'absolute', top: 8, left: 8, zIndex: 2, padding: '2px 8px', background: '#7c3aed', color: '#fff', fontWeight: 700, borderRadius: 4, letterSpacing: 1 }}>REPLAY — recorded, not live</div>
              <MapCanvas plant={cur?.plant ?? null} state={stateAt} offline={false} smooth={false} />
            </div>
            <div className="rp-ctl">
              <button className="btn" onClick={() => setIdx(0)}>⏮</button>
              <button className="btn" onClick={() => setIdx((i) => Math.max(0, i - 1))}>◀ step</button>
              <button className="btn primary" onClick={() => setPlay(!play)}>{play ? '❚❚ pause' : '▶ play'}</button>
              <button className="btn" onClick={() => setIdx((i) => Math.min(evs.length - 1, i + 1))}>step ▶</button>
              <input type="range" min={0} max={evs.length - 1} value={Math.min(idx, evs.length - 1)} onChange={(e) => setIdx(Number(e.target.value))} />
              <span className="mono">{Math.min(idx, evs.length - 1) + 1}/{evs.length}</span>
            </div>
            {cur && (
              <div className="rp-ev">
                <div><span className="k">time</span>{clock(cur.t_ms)}</div>
                <div><span className="k">id</span>{cur.boot}:{cur.id}</div>
                <div><span className="k">source</span>{component(cur)}</div>
                <div><span className="k">type</span>{evType(cur)}</div>
                <div><span className="k">sensor</span>{cur.sensor_reason ?? '—'}</div>
                <div><span className="k">state</span>{cur.from && cur.to ? `${cur.from} → ${cur.to}` : stateAt ?? '—'}</div>
                <div><span className="k">decision</span>{cur.reason ?? '—'} {cur.auth_v !== undefined && `(auth ${fx(cur.auth_v)})`}</div>
                <div><span className="k">supervisor</span>{cur.src === 'supervisor' ? `${cur.kind} pid ${int(cur.pid)} failures ${int(cur.failures)}` : '—'}</div>
                <div><span className="k">valid</span>{int(cur.valid)}</div>
                <div className="full"><span className="k">text</span>{cur.text ?? ''}</div>
              </div>
            )}
          </div>
        )}
      </Panel>
      <Panel id="G" title="Incident summary" source="deterministic (host, from recorded events)">
        {sel === null ? <div className="muted">—</div> : !sum ? <div className="muted">Loading…</div> : (
          <div>
            <h3>{sum.title}</h3>
            <ul className="sum-lines">{(sum.lines ?? []).map((l, i) => <li key={i}>{l}</li>)}</ul>
            {sum.stats && <div className="stats">{Object.entries(sum.stats).map(([k, v]) => <span key={k}><i>{k}</i> {String(v)}</span>)}</div>}
          </div>
        )}
        {sel !== null && (
          <div className="ai">
            <div className="ai-h">Advisory, AI-generated, cannot control the robot</div>
            <button className="btn" disabled={aiBusy} onClick={explain}>{aiBusy ? <><span className="spin" /> Asking local AI (up to ~60 s)…</> : 'Explain with local AI'}</button>
            {ai && (
              <div className="ai-b">
                {ai.label && <div className="small muted">{ai.label} · {ai.model ?? ''} · {int(ai.ms)} ms</div>}
                {ai.ok === false ? <div className="bad">AI unavailable: {ai.error ?? ai.text ?? 'error'}</div> : <pre>{ai.text}</pre>}
              </div>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}
