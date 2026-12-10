import { useMemo, useState } from 'react';
import type { QEvent, View } from './types';
import { Panel, StateBadge, KV, ActBtn, SimTag, type Runner } from './ui';
import { MapCanvas } from './MapCanvas';
import { fx, int, num, clock, FAULT_MODES, stateStyle } from './util';

interface P { view: View | null; offline: boolean; events: QEvent[]; run: Runner }
const QSRC = 'from QNX ag_safety';

export function Overview({ view, offline }: P) {
  const q = view?.qnx ?? null, l = view?.link, sup = view?.sup;
  const st = offline ? null : q?.state;
  const warnings: string[] = [];
  if (!offline && q) {
    if (q.sensor_ok === 0 || (q.sensor_reason && q.sensor_reason !== 'OK')) warnings.push(`Sensor: ${q.sensor_reason ?? 'not OK'}`);
    if (q.estop) warnings.push('E-STOP latched');
    if (q.state === 'PROTECTIVE_STOP' || q.state === 'SLOWDOWN') warnings.push(`${q.state === 'SLOWDOWN' ? 'Slowdown' : 'Protective stop'}: ${q.reason} (nearest ${fx(q.dmin)} m)`);
    if (q.bumper) warnings.push('Bumper contact');
    if (q.fault_mode) warnings.push(`SIMULATED FAULT: ${FAULT_MODES[q.fault_mode] ?? q.fault_mode}`);
    if (sup?.lockout) warnings.push('LOCKOUT active');
    if (view?.plant?.watchdogBraking) warnings.push('Drive watchdog braking (plant)');
  }
  const lockout = !offline && (q?.state === 'LOCKOUT' || !!sup?.lockout);
  return (
    <Panel id="A" title="Live overview" source={QSRC}>
      <div className={`hero ${offline ? 'is-off' : ''}`}>
        <StateBadge state={st} offline={offline} big />
        <div className="hero-reason">
          {offline ? <>
            <b>QNX OFFLINE</b> — live safety values are stale and not shown as live.
            {view?.qnx_offline?.error && <div className="muted small">{view.qnx_offline.error}</div>}
          </> : <>reason <b>{q?.reason ?? '—'}</b></>}
        </div>
      </div>
      {lockout && <div className="lockout-banner">⊘ LOCKOUT — robot held by QNX supervisor. Operator LOCKOUT reset required.</div>}
      <div className="grid2">
        <KV k="Host ↔ QNX link" v={l?.connected ? <span className="ok">● connected</span> : <span className="bad">● disconnected</span>} />
        <KV k="QNX status" v={offline ? 'stale' : 'fresh'} tone={offline ? 'bad' : 'ok'} />
        <KV k="Gateway pid" v={int(l?.gateway?.gateway_pid)} />
        <KV k="Controller pid" v={int(q?.boot)} stale={offline} />
      </div>
      <div className="move-table">
        <div className="mh"><span /> <span>v m/s</span><span>w rad/s</span></div>
        <div className="mr"><span>Requested <i className="muted">({view?.request?.source ?? '—'}, host)</i></span><span>{fx(view?.request?.v)}</span><span>{fx(view?.request?.w)}</span></div>
        <div className={`mr ${offline ? 'stale' : ''}`}><span>Authorised <i className="muted">(QNX)</i></span><span>{fx(q?.auth_v)}</span><span>{fx(q?.auth_w)}</span></div>
        <div className="mr"><span>Applied <i className="muted">(plant)</i></span>
          {view?.drive ? <><span>{fx(view.drive.v)}</span><span>{fx(view.drive.w)}</span></> : <span className="bad" style={{ gridColumn: 'span 2' }}>braking (no valid auth)</span>}
        </div>
      </div>
      <div className="grid2">
        <KV k="Sensor health" v={offline ? '— (stale)' : q?.sensor_ok ? <span className="ok">✓ OK</span> : <span className="bad">✕ {q?.sensor_reason ?? '—'}</span>} stale={offline} />
        <KV k="Nearest obstacle (corridor)" v={`${fx(q?.dmin)} m`} stale={offline} />
        <KV k="Current fault" v={offline ? '—' : q?.fault_mode ? <span className="bad">{FAULT_MODES[q.fault_mode] ?? q.fault_mode} <SimTag /></span> : 'none'} stale={offline} />
        <KV k="Recovery" v={`${int(q?.valid)} / ${int(q?.n_valid)} valid`} stale={offline} />
      </div>
      <div className="warnings">
        {warnings.length ? warnings.map((w) => <span key={w} className="warn-chip">⚠ {w}</span>) : <span className="muted small">{offline ? 'No live data' : 'No active warnings'}</span>}
      </div>
    </Panel>
  );
}

export function MapPanel({ view, offline, run }: P) {
  const q = view?.qnx;
  const [kind, setKind] = useState<'person' | 'pallet'>('person');
  const [dist, setDist] = useState(2.5);
  return (
    <Panel id="B" title="Warehouse simulator" source="plant simulator (Mac) · zones from QNX" className="map-panel"
      right={<span className="small muted">click floor = place box · click obstacle = remove</span>}>
      <MapCanvas plant={view?.plant} stopDist={offline ? null : q?.stop_dist} warnDist={offline ? null : q?.warn_dist} state={q?.state} offline={offline}
        onFloor={(x, y) => void run('obstacle_at', { x, y })} onObstacle={(o) => void run('remove_obstacle', { id: o.id })} />
      <div className="toolbar">
        {view?.autopilot?.enabled
          ? <ActBtn run={run} action="autopilot_stop">■ Stop patrol</ActBtn>
          : <ActBtn run={run} action="autopilot_start" params={{ cruise: 0.6 }} kind="primary">▶ Start patrol</ActBtn>}
        <span className="sep" />
        <select value={kind} onChange={(e) => setKind(e.target.value as 'person' | 'pallet')} aria-label="obstacle kind">
          <option value="person">person</option><option value="pallet">pallet</option>
        </select>
        <input type="number" min={0.1} max={6} step={0.1} value={dist} onChange={(e) => setDist(Number(e.target.value) || 2.5)} aria-label="distance m" />
        <ActBtn run={run} action="obstacle_ahead" params={{ distance: dist, kind }}>Place ahead</ActBtn>
        <ActBtn run={run} action="worker_crossing" params={{ distance: Math.max(1, Math.min(6, dist)) }}>Worker crossing</ActBtn>
        <ActBtn run={run} action="clear_obstacles">Clear</ActBtn>
        <ActBtn run={run} action="reset_robot">Reset pose</ActBtn>
        <span className="legend"><i className="lg red" />protective {fx(q?.stop_dist)} m <i className="lg amber" />warning {fx(q?.warn_dist)} m</span>
      </div>
    </Panel>
  );
}

export function Sensors({ view, offline }: P) {
  const q = view?.qnx, prm = q?.params;
  const ranges = Array.isArray(q?.ranges) ? q!.ranges! : [];
  const stale = num(prm?.stale_ms) ?? 300;
  const age = num(q?.age_ms);
  return (
    <Panel id="C" title="Sensor monitoring" source={QSRC + ' (sensor frames via ag_sensor)'}>
      <div className="sensors">
        <Polar ranges={ranges} offline={offline} stop={num(q?.stop_dist)} />
        <div className="sens-kv">
          <KV k="sensor_ok" v={q?.sensor_ok ? '✓ 1' : '✕ 0'} tone={q?.sensor_ok ? 'ok' : 'bad'} stale={offline} />
          <KV k="sensor_reason" v={q?.sensor_reason ?? '—'} tone={q?.sensor_reason === 'OK' ? 'ok' : 'bad'} stale={offline} />
          <KV k="encoder v_enc" v={`${fx(q?.v_enc)} m/s`} stale={offline} />
          <KV k="bumper" v={offline ? '—' : q?.bumper ? '● CONTACT' : '○ clear'} tone={q?.bumper ? 'bad' : undefined} stale={offline} />
          <KV k="seq" v={int(q?.seq)} stale={offline} />
          <div className={`kv ${offline ? 'stale' : ''}`}>
            <span className="k">frame freshness</span>
            <span className="v">{age == null ? '—' : age > stale ? 'stale' : 'fresh'} (limit {stale} ms)</span>
            <div className="bar"><i style={{ width: `${Math.min(100, ((age ?? 0) / stale) * 100)}%`, background: (age ?? 0) > stale ? '#ef4444' : '#22d3ee' }} /></div>
          </div>
          <KV k="fault_mode" v={offline ? '—' : q?.fault_mode ? <>{FAULT_MODES[q.fault_mode] ?? q.fault_mode} <SimTag /></> : 'none'} tone={q?.fault_mode ? 'bad' : undefined} stale={offline} />
        </div>
      </div>
    </Panel>
  );
}

function Polar({ ranges, offline, stop }: { ranges: number[]; offline: boolean; stop: number | null }) {
  const R = 70, max = 8;
  return (
    <svg viewBox="-80 -80 160 92" className={`polar ${offline ? 'stale' : ''}`} role="img" aria-label="LiDAR 15 beams">
      {[2, 4, 6, 8].map((m) => <path key={m} d={`M ${-(m / max) * R} 0 A ${(m / max) * R} ${(m / max) * R} 0 0 1 ${(m / max) * R} 0`} className="ring" />)}
      {stop !== null && <path d={`M ${-(stop / max) * R} 0 A ${(stop / max) * R} ${(stop / max) * R} 0 0 1 ${(stop / max) * R} 0`} className="ring stop" />}
      {ranges.map((r, i) => {
        const v = num(r) ?? 0;
        // beam 0 = right (-90°), 7 = ahead (up), 14 = left
        const a = ((-90 + (i * 180) / 14) * Math.PI) / 180;
        const len = (Math.min(v, max) / max) * R;
        const x = Math.sin(a) * len * -1, y = -Math.cos(a) * len;
        return <g key={i}><line x1={0} y1={0} x2={x} y2={y} className={v < 1 ? 'beam near' : 'beam'} /><circle cx={x} cy={y} r={1.8} className={v < 1 ? 'dot near' : 'dot'} /></g>;
      })}
      <circle r={4} className="me" />
      <text x={0} y={10} className="cap">R ← LiDAR (m) → L</text>
    </svg>
  );
}

export function Safety({ view, offline, events }: P) {
  const q = view?.qnx;
  const transitions = useMemo(() => events.filter((e) => e.src === 'safety' && e.type === 'STATE').slice(-8).reverse(), [events]);
  const lastDecision = useMemo(() => [...events].reverse().find((e) => e.src === 'safety'), [events]);
  return (
    <Panel id="D" title="Safety controller" source={QSRC}>
      <div className="grid3">
        <KV k="state" v={<StateBadge state={q?.state} offline={offline} />} />
        <KV k="reason" v={q?.reason ?? '—'} stale={offline} />
        <KV k="v_cap" v={`${fx(q?.v_cap)} m/s`} stale={offline} />
        <KV k="auth v / w" v={`${fx(q?.auth_v)} / ${fx(q?.auth_w)}`} stale={offline} />
        <KV k="stop dist" v={`${fx(q?.stop_dist)} m`} stale={offline} />
        <KV k="warn dist" v={`${fx(q?.warn_dist)} m`} stale={offline} />
        <KV k="moves limited" v={int(q?.limited)} stale={offline} />
        <KV k="moves denied" v={int(q?.denied)} stale={offline} />
        <KV k="tick" v={int(q?.tick)} stale={offline} />
      </div>
      <div className="small last-dec">last decision: {lastDecision ? <><b>{lastDecision.type}</b> {lastDecision.text ?? ''}</> : <span className="muted">no events yet</span>}</div>
      <div className="trans">
        {transitions.length === 0 && <div className="muted small">No state transitions recorded yet.</div>}
        {transitions.map((e) => (
          <div key={e.key} className="tr-row">
            <span className="mono muted">{clock(e.t_ms)}</span>
            <span style={{ color: stateStyle(e.from).color }}>{e.from}</span>→<span style={{ color: stateStyle(e.to).color }}>{e.to}</span>
            <span className="muted">{e.reason}</span>
          </div>
        ))}
      </div>
    </Panel>
  );
}

export function FaultLab({ view, run }: P) {
  const [mv, setMv] = useState({ v: 0.5, w: 0, duration_ms: 1500 });
  const [loss, setLoss] = useState(2000);
  const q = view?.qnx;
  return (
    <Panel id="E" title="Fault injection lab" source="actions → POST /api/action · QNX decides">
      <div className="lab">
        <div className="lab-g">
          <h3>Movement request</h3>
          <div className="row">
            <label>v<input type="number" step={0.1} min={-1} max={1.5} value={mv.v} onChange={(e) => setMv({ ...mv, v: Number(e.target.value) })} /></label>
            <label>w<input type="number" step={0.1} min={-1.5} max={1.5} value={mv.w} onChange={(e) => setMv({ ...mv, w: Number(e.target.value) })} /></label>
            <label>ms<input type="number" step={100} min={100} max={5000} value={mv.duration_ms} onChange={(e) => setMv({ ...mv, duration_ms: Number(e.target.value) })} /></label>
            <ActBtn run={run} action="request_move" params={mv}>Request</ActBtn>
          </div>
          <div className="small muted">req {fx(q?.req_v)} → auth {fx(q?.auth_v)} m/s (QNX may limit or deny)</div>
        </div>
        <div className="lab-g">
          <h3>Sensor faults <SimTag /></h3>
          <div className="row wrap">
            {FAULT_MODES.map((m, i) => (
              <ActBtn key={m} run={run} action="fault_mode" params={{ mode: m }} kind={q?.fault_mode === i ? 'on' : ''}>{m}</ActBtn>
            ))}
          </div>
        </div>
        <div className="lab-g">
          <h3>Process faults <SimTag /></h3>
          <div className="row wrap">
            <ActBtn run={run} action="crash" params={{ child: 'sensor' }} kind="warn">Crash sensor</ActBtn>
            <ActBtn run={run} action="crash" params={{ child: 'safety' }} kind="danger" danger>Crash safety</ActBtn>
            <ActBtn run={run} action="crash" params={{ child: 'gateway' }} kind="danger" danger>Crash gateway</ActBtn>
            <ActBtn run={run} action="fail_next_restart" kind="warn">Fail next restart</ActBtn>
            <ActBtn run={run} action="repeated_crash" params={{ count: 4 }} kind="danger" danger>Repeated crash ×4 (~10 s)</ActBtn>
          </div>
        </div>
        <div className="lab-g">
          <h3>Communication <SimTag /></h3>
          <div className="row">
            <input type="number" min={200} max={20000} step={100} value={loss} onChange={(e) => setLoss(Number(e.target.value))} aria-label="loss ms" />
            <ActBtn run={run} action="comm_loss" params={{ duration_ms: loss }} kind="warn">Comm loss</ActBtn>
            <ActBtn run={run} action="drop_link" kind="warn">Drop TCP link</ActBtn>
          </div>
        </div>
        <div className="lab-g">
          <h3>Operator</h3>
          <div className="row wrap">
            <ActBtn run={run} action="estop" kind="danger">⛔ E-STOP</ActBtn>
            <ActBtn run={run} action="reset_estop">Reset E-stop</ActBtn>
          </div>
        </div>
      </div>
    </Panel>
  );
}

type StepState = 'done' | 'active' | 'pending' | 'fail';

export function Recovery({ view, offline, events, run }: P) {
  const q = view?.qnx, sup = view?.sup;
  // pick incident: open one, else latest incident id seen on events
  const incId = view?.open_incident ?? events.reduce<number | null>((m, e) => (typeof e.incident === 'number' && (m === null || e.incident > m) ? e.incident : m), null);
  const ev = useMemo(() => (incId === null ? [] : events.filter((e) => e.incident === incId)), [events, incId]);
  const live = offline ? undefined : q?.state;
  const has = (f: (e: QEvent) => boolean) => ev.some(f);
  const toS = (s: string) => (e: QEvent) => e.src === 'safety' && e.type === 'STATE' && e.to === s;
  const ack = [...ev].reverse().find((e) => e.src === 'safety' && e.type === 'ACK');
  const ackOk = ack ? !/REJECT|DENIED|FAIL/i.test(`${ack.reason} ${ack.text}`) : false;
  const lockSeen = has((e) => e.kind === 'LOCKOUT' || e.to === 'LOCKOUT');
  const lock = live === 'LOCKOUT' || (lockSeen && !has((e) => e.src === 'safety' && e.type === 'STATE' && e.from === 'LOCKOUT'));
  const ready = has((e) => e.src === 'safety' && e.type === 'STATE' && (e.to === 'READY' || e.to === 'MOVING') && e.from === 'RECOVERY_VALIDATION');
  const validation = has(toS('RECOVERY_VALIDATION'));
  const nv = num(q?.n_valid) ?? 20, v = offline ? 0 : (num(q?.valid) ?? 0);
  const s = (c: boolean, active = false): StepState => (c ? 'done' : active ? 'active' : 'pending');
  const steps: { t: string; s: StepState; extra?: React.ReactNode }[] = [
    { t: 'Fault detected', s: s(ev.length > 0) },
    { t: 'Protective stop entered', s: s(has((e) => e.src === 'safety' && e.type === 'STATE' && ['PROTECTIVE_STOP', 'SENSOR_FAULT', 'EMERGENCY_STOP', 'LOCKOUT'].includes(e.to ?? ''))) },
    { t: 'Movement blocked (auth 0)', s: s(has((e) => e.src === 'safety' && (e.type === 'MOVE_DENIED' || (e.type === 'STATE' && e.auth_v === 0)))) },
    { t: 'Supervisor notified', s: s(has((e) => e.src === 'supervisor')) },
    { t: 'Restart requested', s: s(has((e) => e.kind === 'RESTART_SCHEDULED')) },
    { t: 'Process restarted', s: has((e) => e.kind === 'RESTART_FAILED') && !has((e) => e.kind === 'RESTARTED') ? 'fail' : s(has((e) => e.kind === 'RESTARTED')) },
    { t: 'Sensor validation started', s: s(has(toS('RECOVERY_PENDING')), live === 'RECOVERY_PENDING') },
    { t: offline ? `Consecutive valid readings —/${nv} (QNX offline)` : `Consecutive valid readings ${validation ? nv : v}/${nv}`, s: s(validation, live === 'RECOVERY_PENDING'),
      extra: <div className="bar"><i style={{ width: `${validation && live !== 'RECOVERY_PENDING' ? 100 : Math.min(100, (v / nv) * 100)}%` }} /></div> },
    { t: 'RECOVERY_VALIDATION', s: s(validation, live === 'RECOVERY_VALIDATION') },
    { t: 'Operator ACK required', s: s(!!ack, live === 'RECOVERY_VALIDATION') },
    { t: ack ? (ackOk ? 'Recovery accepted' : 'Recovery rejected') : 'Recovery accepted / rejected', s: ack ? (ackOk ? 'done' : 'fail') : 'pending' },
    { t: lock ? 'LOCKOUT maintained' : lockSeen ? 'READY restored (after operator LOCKOUT reset)' : 'READY restored', s: lock ? 'fail' : s(ready) },
  ];
  const pids = Array.isArray(sup?.pids) ? sup!.pids! : [];
  const rs = Array.isArray(sup?.restarts) ? sup!.restarts! : [];
  const names = ['ag_sensor', 'ag_safety', 'ag_gateway'];
  return (
    <Panel id="F" title="Recovery & LOCKOUT" source={`incident ${incId ?? '—'} events + live QNX status`}>
      <div className="rec">
        <ol className="steps">
          {steps.map((st, i) => (
            <li key={i} className={`step ${st.s}`}>
              <span className="dot">{st.s === 'done' ? '✓' : st.s === 'fail' ? '✕' : st.s === 'active' ? '●' : i + 1}</span>
              <span>{st.t}{st.extra}</span>
            </li>
          ))}
        </ol>
        <div className="rec-side">
          <ActBtn run={run} action="ack" kind="ack" disabled={offline || live !== 'RECOVERY_VALIDATION'}
            title="Sent to QNX; QNX decides whether to accept">✔ Operator ACK</ActBtn>
          <div className="small muted">Enabled in RECOVERY_VALIDATION. QNX decides.</div>
          <div className={`sup ${offline ? 'stale' : ''}`}>
            <div className="sup-h">Supervisor <span className="src">from QNX ag_supervisor</span></div>
            {names.map((n, i) => (
              <div key={n} className="sup-r"><span>{n}</span><span className={pids[i] === -1 ? 'bad' : 'ok'}>{pids[i] === -1 ? 'down' : int(pids[i])}</span><span className="muted">↻{int(rs[i])}</span></div>
            ))}
            <KV k="failures" v={`${int(sup?.failures)} / ${int(sup?.max_failures)} in ${int(sup?.window_s)} s`} tone={(sup?.failures ?? 0) > 0 ? 'warn' : undefined} />
            <KV k="lockout" v={sup?.lockout ? <span className="bad">⊘ LOCKOUT</span> : 'no'} />
            <ActBtn run={run} action="lockout_reset" kind="danger" danger disabled={offline || !sup?.lockout}>Operator LOCKOUT reset</ActBtn>
          </div>
        </div>
      </div>
    </Panel>
  );
}
