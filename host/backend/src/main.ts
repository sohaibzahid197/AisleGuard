/*
 * AisleGuard host bridge entry point.
 *   node src/main.ts            -> QNX link on 127.0.0.1:7600, dashboard/API on http://127.0.0.1:7601
 * SPDX-License-Identifier: Apache-2.0
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { App } from './app.ts';
import { createHttp } from './http.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const linkPort = Number(process.env.AG_LINK_PORT ?? 7600);
const httpPort = Number(process.env.AG_HTTP_PORT ?? 7601);

const tokenFile = process.env.AG_LINK_TOKEN_FILE ?? path.join(root, 'artifacts', 'link.token');
const app = new App({ linkPort, logDir: path.join(root, 'artifacts', 'runtime_logs'), tokenFile });
const web = createHttp(app, {
  port: httpPort,
  staticDir: path.join(root, 'host', 'dashboard', 'dist'),
  reportsDir: path.join(root, 'tests', 'reports'),
});

await app.start();
await web.listen();
console.log(`AisleGuard bridge: waiting for QNX gateway on 127.0.0.1:${linkPort} (guest dials 10.0.2.2:${linkPort})`);
console.log(`AisleGuard Command Center: http://127.0.0.1:${httpPort}`);
app.on('link', (up) => console.log(up ? 'QNX gateway connected' : 'QNX gateway disconnected'));

const shutdown = async () => { await web.close(); await app.stop(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
