import { useEffect, useRef, useState } from 'react';
import type { ActionMeta, ActionResult, QEvent, View } from './types';

export type SseStatus = 'connecting' | 'open' | 'reconnecting';
const MAX_EVENTS = 2000;

/** Subscribes to /api/stream. Keeps the latest view and events deduped by `key`. */
export function useStream() {
  const [view, setView] = useState<View | null>(null);
  const [events, setEvents] = useState<QEvent[]>([]);
  const [actions, setActions] = useState<Record<string, ActionMeta>>({});
  const [status, setStatus] = useState<SseStatus>('connecting');
  const [lastMsg, setLastMsg] = useState(0);
  const store = useRef(new Map<string, QEvent>());
  const pending = useRef(false);

  useEffect(() => {
    const es = new EventSource('api/stream');
    const flush = () => {
      pending.current = false;
      const arr = Array.from(store.current.values());
      arr.sort((a, b) => (a.rx_ms ?? 0) - (b.rx_ms ?? 0) || (a.t_ms ?? 0) - (b.t_ms ?? 0));
      if (arr.length > MAX_EVENTS) {
        for (const e of arr.slice(0, arr.length - MAX_EVENTS)) store.current.delete(e.key);
        arr.splice(0, arr.length - MAX_EVENTS);
      }
      setEvents(arr);
    };
    const parse = (d: string): unknown => { try { return JSON.parse(d); } catch { return null; } };
    es.onopen = () => setStatus('open');
    es.onerror = () => setStatus(es.readyState === EventSource.CLOSED ? 'reconnecting' : 'reconnecting');
    es.addEventListener('hello', (m) => {
      const d = parse((m as MessageEvent).data) as { actions?: Record<string, ActionMeta> } | null;
      if (d && d.actions && typeof d.actions === 'object') setActions(d.actions);
    });
    es.addEventListener('state', (m) => {
      const d = parse((m as MessageEvent).data);
      if (d && typeof d === 'object') { setView(d as View); setLastMsg(Date.now()); setStatus('open'); }
    });
    es.addEventListener('event', (m) => {
      const d = parse((m as MessageEvent).data) as QEvent | null;
      if (!d || typeof d !== 'object') return;
      const key = typeof d.key === 'string' && d.key ? d.key : `${d.src}:${d.boot}:${d.id}:${d.kind ?? d.type}`;
      store.current.set(key, { ...d, key });
      if (!pending.current) { pending.current = true; setTimeout(flush, 50); }
    });
    return () => es.close();
  }, []);

  // If no state frames arrive for 2 s, treat the view as unavailable (never show stale as live).
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 500); return () => clearInterval(t); }, []);
  const streamStale = lastMsg > 0 && Date.now() - lastMsg > 2000;
  return { view, events, actions, status: streamStale && status === 'open' ? ('reconnecting' as SseStatus) : status, streamStale };
}

export async function postAction(action: string, params: Record<string, unknown> = {}): Promise<ActionResult> {
  try {
    const r = await fetch('api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...params }) });
    const txt = await r.text();
    let body: ActionResult;
    try { body = JSON.parse(txt) as ActionResult; } catch { body = { ok: false, error: txt || `HTTP ${r.status}` }; }
    if (!r.ok && body.ok === undefined) body.ok = false;
    return body;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const body = (await r.json()) as T;
  if (!r.ok) throw new Error((body as { error?: string })?.error || `HTTP ${r.status}`);
  return body;
}
