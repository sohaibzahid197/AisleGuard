/*
 * TCP endpoint for the QNX gateway. Listens on 127.0.0.1 only (the QNX VM reaches it as 10.0.2.2 through
 * QEMU user-mode NAT). Exactly one gateway connection at a time; lines are size-limited and validated.
 * SPDX-License-Identifier: Apache-2.0
 */
import net from 'node:net';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { parseQnxLine, type QnxMessage } from './protocol.ts';

const MAX_LINE = 16384;
const HELLO_TIMEOUT_MS = 2000;

/** HMAC-SHA-256 over "tag|a|b" with the link key, hex (must match ag_gateway.c link_mac). */
export function linkMac(key: Buffer, tag: string, a: string, b: string): string {
  return crypto.createHmac('sha256', key).update(`${tag}|${a}|${b}`).digest('hex');
}

/** Reads the shared link token (64 hex chars). Re-read on every connection so a fresh deploy needs no restart. */
export function readToken(file: string | null): Buffer | null {
  if (!file) return null;
  try {
    const t = fs.readFileSync(file, 'utf8').trim();
    return /^[0-9a-f]{64}$/.test(t) ? Buffer.from(t, 'hex') : null;
  } catch { return null; }
}

export class QnxLink extends EventEmitter {
  private server: net.Server;
  private sock: net.Socket | null = null;
  private buf = '';
  private nextId = 1;
  connectedAt = 0;
  lastRxMs = 0;
  rxLines = 0;
  rxRejected = 0;
  connects = 0;

  private port: number;
  private host: string;

  private tokenFile: string | null;
  authRejected = 0;

  /** tokenFile: path of the shared token. Without a readable token every gateway connection is refused (fail closed). */
  constructor(port: number, host = '127.0.0.1', tokenFile: string | null = null) {
    super();
    this.port = port;
    this.host = host;
    this.tokenFile = tokenFile;
    this.server = net.createServer((s) => this.onConnection(s));
  }

  listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, this.host, () => resolve());
    });
  }

  close(): Promise<void> {
    this.sock?.destroy();
    return new Promise((r) => this.server.close(() => r()));
  }

  get connected() { return this.sock !== null; }

  /** Allocate a strictly increasing command id (the gateway rejects non-increasing ids). */
  id() { return this.nextId++; }

  send(line: string): boolean {
    if (!this.sock || line.includes('\n')) return false;
    this.sock.write(line + '\n');
    return true;
  }

  /** Drop the connection (used by the communication-loss fault scenario). */
  dropConnection() {
    this.sock?.destroy();
  }

  private onConnection(s: net.Socket) {
    const remote = s.remoteAddress ?? '';
    if (!['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(remote)) { s.destroy(); return; }
    // Mutual HMAC-SHA-256 challenge-response; the key itself never crosses the link. A candidate holds nothing
    // until both sides have proven the key; an idle or wrong peer is dropped after HELLO_TIMEOUT_MS.
    let buf = '';
    let hello: any = null;
    let hn = '';
    let key: Buffer | null = null;
    s.setEncoding('utf8');
    const fail = () => { this.authRejected++; s.destroy(); };
    const timer = setTimeout(fail, HELLO_TIMEOUT_MS);
    const onFirst = (d: string) => {
      buf += d;
      for (;;) {
        const i = buf.indexOf('\n');
        if (i < 0) { if (buf.length > 512) { clearTimeout(timer); fail(); } return; }
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m: any = null;
        try { m = line.length <= 512 ? JSON.parse(line) : null; } catch { m = null; }
        if (!hello) {
          key = readToken(this.tokenFile);
          if (!key || !m || m.t !== 'hello' || typeof m.gn !== 'string' || !/^[0-9a-f]{32}$/.test(m.gn) || 'token' in m) { clearTimeout(timer); fail(); return; }
          hello = m;
          hn = crypto.randomBytes(16).toString('hex');
          s.write(JSON.stringify({ t: 'auth', hn, mac: linkMac(key, 'AG1-H', m.gn, hn) }) + '\n');
          continue;
        }
        clearTimeout(timer);
        s.off('data', onFirst);
        const want = Buffer.from(linkMac(key!, 'AG1-G', hn, hello.gn), 'hex');
        const got = m && m.t === 'auth' && typeof m.mac === 'string' && /^[0-9a-f]{64}$/.test(m.mac) ? Buffer.from(m.mac, 'hex') : null;
        if (!got || !crypto.timingSafeEqual(want, got)) { fail(); return; }
        delete hello.gn;
        if (this.sock) this.sock.destroy();                 // an authenticated gateway replaces a stale one
        this.adopt(s, hello, buf);
        return;
      }
    };
    s.on('data', onFirst);
    s.on('error', () => { /* close follows */ });
    s.on('close', () => clearTimeout(timer));
  }

  private adopt(s: net.Socket, hello: unknown, rest: string) {
    this.sock = s;
    this.buf = '';
    this.nextId = 1;                                          // the gateway resets its id check per connection
    this.connectedAt = Date.now();
    this.connects++;
    s.setNoDelay(true);
    this.emit('connect');
    const h = parseQnxLine(JSON.stringify(hello));
    if (h) { this.lastRxMs = Date.now(); this.emit('message', h as QnxMessage); }
    s.on('data', (d: string) => this.onData(d));
    s.on('close', () => {
      if (this.sock === s) { this.sock = null; this.emit('disconnect'); }
    });
    if (rest) this.onData(rest);
  }

  private onData(d: string) {
    this.buf += d;
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      this.rxLines++;
      const m = parseQnxLine(line);
      if (!m) { this.rxRejected++; continue; }
      this.lastRxMs = Date.now();
      this.emit('message', m as QnxMessage);
    }
    if (this.buf.length > MAX_LINE) { this.buf = ''; this.rxRejected++; }   // only an unterminated partial line is discarded
  }
}
