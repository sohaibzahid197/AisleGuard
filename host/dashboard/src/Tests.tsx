import { useEffect, useRef, useState } from 'react';
import type { View } from './types';
import { getJson } from './api';
import { Panel } from './ui';
import { int } from './util';

interface Suite { name?: string; total?: number; pass?: number; fail?: number; blocked?: number; not_run?: number }
interface TestSum { available?: boolean; generated?: string | number; suites?: Suite[]; [k: string]: unknown }

export function Tests() {
  const [t, setT] = useState<TestSum | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let dead = false;
    const load = () => getJson<TestSum>('api/tests').then((d) => !dead && (setT(d), setErr(null))).catch((e: Error) => !dead && setErr(e.message));
    load(); const i = setInterval(load, 10000);
    return () => { dead = true; clearInterval(i); };
  }, []);
  const suites = Array.isArray(t?.suites) ? t!.suites! : [];
  return (
    <Panel id="T" title="Test results" source="reports/summary.json (test runner)">
      {err && <div className="bad small">{err}</div>}
      {!t ? <div className="muted">Loading…</div> : t.available === false ? <div className="muted">No test summary available yet.</div> : (
        <>
          <div className="small muted">generated {String(t.generated ?? '—')}</div>
          <table className="audit">
            <thead><tr><th>suite</th><th>total</th><th>pass</th><th>fail</th><th>blocked</th><th>not run</th></tr></thead>
            <tbody>{suites.map((s, i) => (
              <tr key={i}><td>{s.name ?? '—'}</td><td>{int(s.total)}</td><td className="ok">{int(s.pass)}</td><td className={s.fail ? 'bad' : ''}>{int(s.fail)}</td><td className={s.blocked ? 'warn' : ''}>{int(s.blocked)}</td><td>{int(s.not_run)}</td></tr>
            ))}</tbody>
          </table>
          <details><summary className="small">raw JSON</summary><pre className="raw">{JSON.stringify(t, null, 2)}</pre></details>
        </>
      )}
    </Panel>
  );
}

export function QnxProof({ view, offline }: { view: View | null; offline: boolean }) {
  const q = view?.qnx, l = view?.link, sup = view?.sup;
  const prev = useRef<{ tick: number; at: number } | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const tick = typeof q?.tick === 'number' ? q.tick : null;
  useEffect(() => {
    if (tick === null) return;
    const now = Date.now();
    if (prev.current && now - prev.current.at > 2000) { setRate(((tick - prev.current.tick) * 1000) / (now - prev.current.at)); prev.current = { tick, at: now }; }
    else if (!prev.current) prev.current = { tick, at: now };
  }, [tick]);
  const pids = Array.isArray(sup?.pids) ? sup!.pids! : [];
  return (
    <Panel id="Q" title="QNX proof" source="hello + status from QNX">
      <div className={`proof ${offline ? 'stale' : ''}`}>
        <div><span className="k">OS</span>{l?.gateway?.qnx ?? '—'}</div>
        <div><span className="k">gateway pid</span>{int(l?.gateway?.gateway_pid)}</div>
        <div><span className="k">controller pid</span>{int(q?.boot)}</div>
        <div><span className="k">supervisor pid</span>{int(sup?.boot)}</div>
        <div><span className="k">sensor / safety / gw</span>{pids.map((p) => (p === -1 ? 'down' : String(p))).join(' / ') || '—'}</div>
        <div><span className="k">tick</span><b className="mono">{int(tick)}</b> {rate !== null && <span className="muted">{offline ? '(stale)' : rate > 0 ? '(ticking)' : '(stopped)'}</span>}</div>
        <div><span className="k">gw frames / bad</span>{int(q?.gw?.frames)} / {int(q?.gw?.bad)}</div>
        <div><span className="k">test hooks</span>{l?.gateway?.test_hooks ? 'enabled' : 'off'}</div>
      </div>
    </Panel>
  );
}
