/**
 * Cross-platform Deploy + Backup in one step (Linux, macOS, Windows, Raspberry Pi, Termux).
 *
 *   node scripts/deploy-and-backup.mjs
 *
 * 1. Bundles src/*.js into a single deployable worker
 * 2. PUTs it to Cloudflare via Fetch API (with compatibility flags + AI/KV/D1 bindings)
 * 3. Immediately re-uploads the bundle and source to the Cloudflare KV backup (when KV credentials exist)
 */
import { readFileSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { loadSecrets } from './env-helper.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const TMP = process.env.TMPDIR || tmpdir();
const BUNDLE = join(TMP, 'bundle', 'worker-bundled.js');
const DEPLOY_BUNDLE = join(ROOT, '.deploy', 'worker-bundled.js');

const secrets = loadSecrets({ rootDir: ROOT });
const cf = secrets.cloudflare || {};

const ACCOUNT = cf.accountId;
const EMAIL = cf.email;
const GKEY = cf.globalApiKey;
const API_TOKEN = cf.apiToken;
const WORKER = cf.workerName || 'ai-gateway';
const KV_NS = cf.kvNamespaceId;
const D1_ID = cf.d1DatabaseId;
const COMPAT_DATE = '2026-12-01';
const COMPAT_FLAGS = ['streams_enable_constructors'];

if (!ACCOUNT) {
  console.error('Missing Cloudflare Account ID (set CF_ACCOUNT_ID in .env or .secrets.local.json).');
  process.exit(1);
}
const authHeaders = (EMAIL && GKEY)
  ? { 'X-Auth-Email': EMAIL, 'X-Auth-Key': GKEY }
  : API_TOKEN
    ? { Authorization: `Bearer ${API_TOKEN}` }
    : null;
if (!authHeaders) {
  console.error('Missing Cloudflare auth (set CF_EMAIL + CF_GLOBAL_API_KEY, or CF_API_TOKEN).');
  process.exit(1);
}

console.log('STEP 1/3 — bundling source...');
execSync(`node "${join(__dirname, 'bundle.mjs')}"`, { cwd: ROOT, stdio: 'inherit' });
const bundlePath = existsSync(DEPLOY_BUNDLE) ? DEPLOY_BUNDLE : BUNDLE;
const size = existsSync(bundlePath) ? statSync(bundlePath).size : '?';
console.log(`  bundled: ${size} bytes\n`);

console.log('STEP 2/3 — deploying to Cloudflare...');
const bindings = [
  { type: 'ai', name: 'AI' },
  ...(KV_NS ? [{ type: 'kv_namespace', name: 'GATEWAY_KV', namespace_id: KV_NS }] : []),
  ...(D1_ID ? [{ type: 'd1', name: 'SOUL_DB', id: D1_ID }] : [])
];

const form = new FormData();
form.append('metadata', new Blob([JSON.stringify({
  main_module: 'worker.js',
  compatibility_date: COMPAT_DATE,
  compatibility_flags: COMPAT_FLAGS,
  bindings
})], { type: 'application/json' }));
form.append('worker.js', new Blob([readFileSync(bundlePath, 'utf8')], { type: 'application/javascript+module' }), 'worker.js');

const deployRes = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/${WORKER}`, {
  method: 'PUT',
  headers: authHeaders,
  body: form
});
const dj = await deployRes.json();
if (!dj?.success) {
  console.error('  DEPLOY FAILED:', JSON.stringify(dj?.errors || dj));
  process.exit(1);
}
console.log(`  deployed: tag=${dj.result?.tag} handlers=${(dj.result?.handlers || []).join(',')}\n`);

if (KV_NS && ((EMAIL && GKEY) || API_TOKEN)) {
  console.log('STEP 3/3 — backing up to Cloudflare KV...');
  execSync(`node "${join(__dirname, 'backup-to-cloudflare.mjs')}"`, { cwd: ROOT, stdio: 'inherit' });
} else {
  console.log('STEP 3/3 — skipped KV backup (CF_KV_NAMESPACE_ID not configured).');
}

console.log('\nDONE — Cloudflare deployment finished cleanly.');
