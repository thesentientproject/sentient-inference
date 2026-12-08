/**
 * Localhost Admin Command Center server for The Sentient Project AI Gateway.
 *
 * Usage:
 *   node scripts/command-center.mjs
 *   PORT=4311 node scripts/command-center.mjs
 *
 * Serves the static Command Center SPA from ../command-center/index.html
 * with zero third-party dependencies and zero embedded secrets.
 * All gateway authentication uses your Server Endpoint + Gateway Token at login.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(__dirname, '..', 'command-center');
const INDEX_HTML = path.join(UI_DIR, 'index.html');
const PORT = Number(process.env.PORT || 4311);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

const server = http.createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0];
  if (reqPath === '/local/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, service: 'sentient-command-center', port: PORT }));
    return;
  }

  let filePath = reqPath === '/' ? INDEX_HTML : path.normalize(path.join(UI_DIR, reqPath));
  if (!filePath.startsWith(UI_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = INDEX_HTML;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`Sentient Command Center running at http://${HOST}:${PORT}`);
  console.log('Login with your Gateway Endpoint (e.g. https://ai-gateway.shashikantkashyap900.workers.dev) and Gateway Token.');
});
