import { useCallback, useState } from 'react';
import { postAction, useStream } from './api';
import { isOffline } from './util';
import { Overview, MapPanel, Sensors, Safety, FaultLab, Recovery } from './Live';
import { Replay } from './Replay';
import { Audit } from './Audit';
import { Tests, QnxProof } from './Tests';
import { StateBadge } from './ui';

interface Toast { id: number; action: string; ok: boolean; body: string }
type Tab = 'live' | 'replay' | 'audit' | 'tests';

export function App() {
  const { view, events, status, streamStale } = useStream();
  const offline = isOffline(view) || streamStale;
  const [tab, setTab] = useState<Tab>('live');
  const [toasts, setToasts] = useState<Toast[]>([]);

  const run = useCallback(async (action: string, params: Record<string, unknown> = {}) => {
    const r = await postAction(action, params);
    const id = Date.now() + Math.random();
    const ok = r.ok === true;
    const { ok: _o, ...rest } = r;
    void _o;
    setToasts((t) => [...t.slice(-3), { id, action, ok, body: JSON.stringify(rest) }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ok ? 4000 : 8000);
    return r;
  }, []);

  const p = { view, offline, events, run };
  return (
    <div className={`app ${offline ? 'offline' : ''}`}>
      <header className="top">
        <Logo />
        <div className="brand">
          <div className="wordmark">AisleGuard <span>Autonomous Robot Safety Command Center</span></div>
          <div className="tagline">Every movement has a safety boundary. Every failure has a controlled response.</div>
        </div>
        <nav className="tabs">
          {([['live', 'Live (A–F)'], ['replay', 'Incident replay'], ['audit', `Audit log (${events.length})`], ['tests', 'Tests & QNX proof']] as [Tab, string][]).map(([k, l]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
          ))}
        </nav>
        <div className="top-status">
          <span className={`sse ${status}`}>{status === 'open' ? '● stream live' : status === 'connecting' ? '◌ connecting…' : '◌ reconnecting…'}</span>
          <StateBadge state={view?.qnx?.state} offline={offline} />
        </div>
        <div className="disclaimer">Simulation / engineering demonstrator — not a certified safety system</div>
      </header>
      {offline && view && <div className="offline-bar">✕ QNX OFFLINE — {view.link?.connected ? `no fresh status (rx age ${view.qnx?.rx_age_ms ?? '—'} ms)` : 'host ↔ QNX link down'}{view.qnx_offline?.error ? ` · ${view.qnx_offline.error}` : ''}. Live safety values are stale.</div>}
      {!view ? <div className="loading"><span className="spin" /> Connecting to AisleGuard backend…</div> : (
        <main className={`tab-${tab}`}>
          {tab === 'live' && (
            <div className="live">
              <div className="col c1"><Overview {...p} /><Safety {...p} /></div>
              <div className="col c2"><MapPanel {...p} /><Sensors {...p} /></div>
              <div className="col c3"><Recovery {...p} /><FaultLab {...p} /></div>
            </div>
          )}
          {tab === 'replay' && <Replay openIncident={view.open_incident} />}
          {tab === 'audit' && <Audit events={events} />}
          {tab === 'tests' && <div className="tests-tab"><QnxProof view={view} offline={offline} /><Tests /></div>}
        </main>
      )}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.ok ? 'ok' : 'err'}`}><b>{t.ok ? '✓' : '✕'} {t.action}</b><code>{t.body}</code></div>
        ))}
      </div>
    </div>
  );
}

function Logo() {
  return (
    <svg width="36" height="36" viewBox="0 0 32 32" aria-label="AisleGuard mark" className="logo">
      <path d="M16 2 29 8v9c0 7-6 12-13 13C9 29 3 24 3 17V8z" fill="#0e2a3a" stroke="#22d3ee" strokeWidth="1.6" />
      <path d="M10 22V12M22 22V12" stroke="#22d3ee" strokeWidth="1.6" />
      <path d="M16 21l-3-4h6z" fill="#22d3ee" />
      <path d="M16 16v-6" stroke="#5eead4" strokeWidth="1.6" strokeDasharray="1.5 1.2" />
    </svg>
  );
}
