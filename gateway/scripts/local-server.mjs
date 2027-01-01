/**
 * Cross-platform self-hosted Node.js runtime for Sentient Gateway.
 * Runs the complete Cloudflare Worker gateway (OpenAI / Anthropic / Gemini adapters, Command Center)
 * natively on Linux, macOS, Windows, Docker, Raspberry Pi, and Termux with zero dependencies.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../src/worker.js';
import { loadSecrets, buildWorkerEnv, loadDotEnvFile, updateDotEnvFile, collectProviderEnvNames } from './env-helper.mjs';
import { createLocalKV } from './local-kv.mjs';
import { createLocalToolRuntime } from '../src/core/agent-local-runtime.js';
import { fetchViaEgressProxy, probeEgressProxy } from '../src/core/egress.js';
import { registerNodeUpdater } from './node-updater.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseCliArgs(argv) {
  const inDocker = fs.existsSync('/.dockerenv') || process.env.DOCKER === 'true';
  const out = {
    host: process.env.HOST || (inDocker ? '0.0.0.0' : '127.0.0.1'),
    port: Number(process.env.PORT || 8787),
    dataDir: process.env.DATA_DIR || path.join(ROOT, '.data'),
    cron: process.env.DISABLE_LOCAL_CRON !== '1'
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--host' && argv[i + 1]) out.host = argv[++i];
    else if (a === '--port' && argv[i + 1]) out.port = Number(argv[++i]);
    else if (a === '--data-dir' && argv[i + 1]) out.dataDir = path.resolve(argv[++i]);
    else if (a === '--no-cron') out.cron = false;
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/local-server.mjs [--host 0.0.0.0] [--port 8787] [--data-dir ./.data] [--no-cron]');
      process.exit(0);
    }
  }
  return out;
}

const opts = parseCliArgs(process.argv.slice(2));
const secrets = loadSecrets({ rootDir: ROOT, dataDir: opts.dataDir });
const localKv = createLocalKV(opts.dataDir);
const dotenvPath = path.join(ROOT, '.env');
const dotenv = loadDotEnvFile(dotenvPath);
const env = {
  ...buildWorkerEnv(secrets),
  LOCAL_MODE: '1',
  GATEWAY_KV: localKv,
  AGENT_WORKSPACE: path.join(opts.dataDir, 'workspace')
};
// Runtime agent/channel knobs are process.env, while the worker env object is
// built from .env/secrets; copy the namespaces so local, Docker and InstaBox
// pick up the same settings the Command Center shows.
const RUNTIME_ENV_KEYS = new Set([
  'TELEGRAM_WEBHOOK_SECRET', 'TELEGRAM_BOT_TOKEN',
  'SLACK_SIGNING_SECRET', 'SLACK_BOT_TOKEN',
  'DISCORD_CHANNEL_SECRET', 'WEBHOOK_CHANNEL_SECRET'
]);
for (const [key, value] of Object.entries(process.env)) {
  if ((key.startsWith('AGENT_') || RUNTIME_ENV_KEYS.has(key)) && value !== undefined) env[key] = value;
}
env.__EGRESS_FETCH = fetchViaEgressProxy;
env.__EGRESS_PROBE = probeEgressProxy;
for (const key of ['EGRESS_PROXY_URL', 'HTTPS_PROXY', 'https_proxy']) {
  if (process.env[key] && !env[key]) env[key] = process.env[key];
}
env.__AGENT_RUNTIME = createLocalToolRuntime({
  workspaceDir: env.AGENT_WORKSPACE,
  fetchImpl: fetch,
  execEnabled: process.env.AGENT_EXEC_ENABLED === undefined ? true : process.env.AGENT_EXEC_ENABLED === '1',
  execAllowlist: process.env.AGENT_EXEC_ALLOWLIST,
  execTimeoutMs: process.env.AGENT_EXEC_TIMEOUT_MS,
  execMaxOutputChars: process.env.AGENT_EXEC_MAX_OUTPUT_CHARS
});
// CUSTOM_PROVIDERS_JSON may be supplied in .env, so collect any provider env
// names it references after loadSecrets() has read .env.
for (const name of collectProviderEnvNames(ROOT)) {
  const raw = process.env[name] !== undefined && String(process.env[name]).trim() !== ''
    ? process.env[name]
    : dotenv[name];
  if (raw !== undefined && String(raw).trim() !== '') env[name] = String(raw).trim();
}
// Injected only by the Node runtime: dashboard key saves write gateway/.env and
// hot-reload the live env object (Cloudflare Workers never has this function).
env.__writeEnv = async (name, value) => {
  const text = String(value ?? '');
  if (text) env[name] = text;
  else env[name] = '';
  updateDotEnvFile(dotenvPath, { [name]: text });
};

// In-process apply for the local Node runtime. Workers never register an
// updater, so their /update approve reports "Apply is not enabled".
if (process.env.UPDATE_APPLY === '1') {
  try {
    registerNodeUpdater({
      kv: env.GATEWAY_KV,
      target: process.env.UPDATE_TARGET,
      backupDir: process.env.UPDATE_BACKUP_DIR,
      restartCmd: process.env.UPDATE_RESTART_CMD,
      healthUrl: process.env.UPDATE_HEALTH_URL,
      adminToken: process.env.UPDATE_ADMIN_TOKEN
    });
    console.log(`[update] in-process apply enabled (target: ${process.env.UPDATE_TARGET || 'not set'})`);
  } catch (err) {
    console.error(`[update] apply disabled: ${err.message}`);
  }
}

const ctx = {
  waitUntil(promise) {
    Promise.resolve(promise).catch(err => console.error('[waitUntil]', err?.message || err));
  },
  passThroughOnException() {}
};

const server = http.createServer(async (req, res) => {
  try {
    const reqHost = req.headers.host || `${opts.host === '0.0.0.0' ? '127.0.0.1' : opts.host}:${opts.port}`;
    const url = `http://${reqHost}${req.url || '/'}`;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;

    const webReq = new Request(url, {
      method: req.method,
      headers: req.headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body
    });

    const webRes = await worker.fetch(webReq, env, ctx);
    res.statusCode = webRes.status;
    webRes.headers.forEach((v, k) => {
      if (k.toLowerCase() !== 'transfer-encoding') res.setHeader(k, v);
    });

    if (!webRes.body) {
      res.end();
      return;
    }

    const reader = webRes.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: err?.message || String(err) }));
  }
});

let cronTimer = null;
if (opts.cron && typeof worker.scheduled === 'function') {
  const intervalMs = Math.max(60000, Number(process.env.CANARY_INTERVAL_MS || 600000));
  cronTimer = setInterval(() => {
    Promise.resolve(worker.scheduled({ cron: '*/10 * * * *' }, env, ctx)).catch(err => {
      console.error('[local-cron]', err?.message || err);
    });
  }, intervalMs);
  if (typeof cronTimer.unref === 'function') cronTimer.unref();
}

function shutdown(signal) {
  console.log(`\nShutting down (${signal}) — flushing local KV state...`);
  if (cronTimer) clearInterval(cronTimer);
  try { localKv.flushSync(); } catch {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(opts.port, opts.host, () => {
  const shownHost = opts.host === '0.0.0.0' ? 'localhost' : opts.host;
  console.log(`Sentient Gateway (${process.platform}/${process.arch}) listening on http://${opts.host}:${opts.port}`);
  console.log(`Local endpoint: http://${shownHost}:${opts.port}  |  Command Center: http://${shownHost}:${opts.port}/app`);
  console.log(`KV storage: ${path.resolve(opts.dataDir)}`);
  if (!process.env.GATEWAY_TOKEN && !secrets.hasFileSecrets) {
    console.log(`Gateway Token: ${secrets.gatewayToken}`);
  }
});
