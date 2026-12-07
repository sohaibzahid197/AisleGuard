/*
 * Local-only HTTP API + static dashboard. Binds 127.0.0.1. Rejects foreign Host headers (DNS rebinding) and
 * cross-origin POSTs; request bodies are capped at 4 KB. Server-Sent Events stream live state.
 * SPDX-License-Identifier: Apache-2.0
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { App } from './app.ts';
import { ACTIONS, ActionError, runAction } from './actions.ts';
import { summarize } from './incidents.ts';
import { aiAvailable, explainIncident } from './ai.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

export function createHttp(app: App, opts: { port: number; staticDir: string; reportsDir: string }) {
  const allowedHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`]);
  const clients = new Set<http.ServerResponse>();

  const send = (res: http.ServerResponse, code: number, body: unknown) => {
    const s = JSON.stringify(body);
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(s);
  };

  const readBody = (req: http.IncomingMessage) => new Promise<unknown>((resolve, reject) => {
    let size = 0, over = false; const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > 4096) { if (!over) reject(new ActionError('body too large')); over = true; chunks.length = 0; } else chunks.push(c); });
    req.on('end', () => { if (over) return; try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new ActionError('invalid JSON')); } });
    req.on('error', reject);
  });

  const server = http.createServer(async (req, res) => {
    try {
      if (!allowedHosts.has(req.headers.host ?? '')) return send(res, 421, { error: 'host not allowed' });
      const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
      const p = url.pathname;

      if (req.method === 'POST') {
        const origin = req.headers.origin;
        if (origin && !allowedHosts.has(origin.replace(/^https?:\/\//, ''))) return send(res, 403, { error: 'cross-origin request rejected' });
        if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 415, { error: 'content-type must be application/json' });
      }

      if (req.method === 'GET' && p === '/api/stream') {
        if (clients.size >= 16) return send(res, 503, { error: 'too many stream clients' });
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(`event: hello\ndata: ${JSON.stringify({ actions: Object.fromEntries(Object.entries(ACTIONS).map(([k, v]) => [k, { label: v.label, group: v.group }])) })}\n\n`);
        for (const e of app.store.events.slice(-300)) res.write(`event: event\ndata: ${JSON.stringify({ ...e, plant: undefined })}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        res.on('error', () => clients.delete(res));
        return;
      }
      if (req.method === 'GET' && p === '/api/state') return send(res, 200, app.view());
      if (req.method === 'GET' && p === '/api/events') return send(res, 200, app.store.events.slice(-500).map((e) => ({ ...e, plant: undefined })));
      if (req.method === 'GET' && p === '/api/incidents') return send(res, 200, app.store.list());
      const m = p.match(/^\/api\/incidents\/(\d{1,6})(\/summary|\/explain)?$/);
      if (m) {
        const inc = app.store.get(Number(m[1]));
        if (!inc) return send(res, 404, { error: 'no such incident' });
        if (req.method === 'GET' && !m[2]) return send(res, 200, inc);
        if (req.method === 'GET' && m[2] === '/summary') return send(res, 200, summarize(inc));
        if (req.method === 'POST' && m[2] === '/explain') return send(res, 200, { advisory: true, label: 'Advisory, AI-generated, cannot control the robot', ...(await explainIncident(inc)) });
      }
      if (req.method === 'GET' && p === '/api/ai') return send(res, 200, await aiAvailable());
      if (req.method === 'GET' && p === '/api/tests') {
        const f = path.join(opts.reportsDir, 'summary.json');
        return send(res, 200, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { available: false });
      }
      if (req.method === 'POST' && p === '/api/action') {
        const body = await readBody(req);
        return send(res, 200, await runAction(app, body));
      }
      if (p.startsWith('/api/')) return send(res, 404, { error: 'not found' });

      if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
      // static dashboard
      const rel = decodeURIComponent(p === '/' ? '/index.html' : p);
      const file = path.normalize(path.join(opts.staticDir, rel));
      if (file !== path.normalize(opts.staticDir) && !file.startsWith(path.normalize(opts.staticDir) + path.sep)) return send(res, 403, { error: 'forbidden' });
      const target = fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(opts.staticDir, 'index.html');
      if (!fs.existsSync(target)) return send(res, 503, { error: 'dashboard not built: run scripts/build_dashboard.sh' });
      res.writeHead(200, { 'content-type': MIME[path.extname(target)] ?? 'application/octet-stream', 'x-content-type-options': 'nosniff' });
      fs.createReadStream(target).pipe(res);
    } catch (e: any) {
      const code = e instanceof ActionError ? 400 : 502;
      send(res, code, { ok: false, error: String(e?.message ?? e) });
    }
  });

  const push = (event: string, data: unknown) => {
    const s = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of clients) {
      if (c.writableLength > 1 << 20) { clients.delete(c); c.destroy(); continue; }   // slow consumer: drop it
      c.write(s);
    }
  };
  const stateTimer = setInterval(() => push('state', app.view()), 100);
  app.on('event', (e) => push('event', { ...e, plant: undefined }));
  app.on('reply', (r) => push('reply', r));

  return {
    listen: () => new Promise<void>((r) => server.listen(opts.port, '127.0.0.1', () => r())),
    close: () => new Promise<void>((r) => { clearInterval(stateTimer); for (const c of clients) c.end(); server.close(() => r()); }),
  };
}
