import { useMemo, useState } from 'react';
import type { QEvent } from './types';
import { Panel } from './ui';
import { clock, component, evType, severity, type Severity } from './util';

export function Audit({ events }: { events: QEvent[] }) {
  const [sev, setSev] = useState<'all' | Severity>('all');
  const [comp, setComp] = useState('all');
  const [text, setText] = useState('');
  const rows = useMemo(() => {
    const t = text.trim().toLowerCase();
    return [...events].reverse().filter((e) => (sev === 'all' || severity(e) === sev) && (comp === 'all' || component(e) === comp)
      && (!t || JSON.stringify(e).toLowerCase().includes(t))).slice(0, 500);
  }, [events, sev, comp, text]);
  const comps = useMemo(() => Array.from(new Set(events.map(component))).sort(), [events]);
  return (
    <Panel id="H" title="Audit log" source="QNX events relayed verbatim (deduped by key)" right={<span className="small muted">{rows.length} / {events.length}</span>}>
      <div className="toolbar">
        <select value={sev} onChange={(e) => setSev(e.target.value as 'all' | Severity)} aria-label="severity"><option value="all">all severities</option><option value="critical">critical</option><option value="warning">warning</option><option value="info">info</option></select>
        <select value={comp} onChange={(e) => setComp(e.target.value)} aria-label="component"><option value="all">all components</option>{comps.map((c) => <option key={c}>{c}</option>)}</select>
        <input placeholder="filter text…" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="table-wrap">
        <table className="audit">
          <thead><tr><th>time (QNX)</th><th>component</th><th>severity</th><th>type</th><th>details</th><th>transition</th><th>decision</th><th>inc</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="muted">No events.</td></tr>}
            {rows.map((e) => { const s = severity(e); return (
              <tr key={e.key} className={`sev-${s}`}>
                <td className="mono">{clock(e.t_ms)}</td><td>{component(e)}</td>
                <td><span className={`sev ${s}`}>{s === 'critical' ? '⚠' : s === 'warning' ? '◭' : 'ℹ'} {s}</span></td>
                <td>{evType(e)}</td><td>{e.text ?? ''}</td>
                <td>{e.from && e.to ? `${e.from} → ${e.to}` : ''}</td>
                <td>{e.src === 'supervisor' ? `pid ${e.pid ?? '—'}` : e.reason ?? ''}</td>
                <td>{e.incident ?? ''}</td>
              </tr>); })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
