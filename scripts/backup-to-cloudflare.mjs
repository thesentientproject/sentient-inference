/**
 * Backup everything to Cloudflare KV.
 *
 * Uploads the full gateway source tree, the bundled deployable worker, the
 * Cloudflare API credentials needed to redeploy, and a manifest — so wiping
 * the phone loses nothing. Restore / re-download any of it from the gateway:
 *
 *   GET /v1/admin/backup                 -> manifest + file list
 *   GET /v1/admin/backup/src/<file>     -> download one source file
 *   GET /v1/admin/backup/worker         -> download the bundled deployable worker
 *   GET /v1/admin/backup/credentials    -> download redeploy credentials (admin only)
 *   GET /v1/admin/backup/providers      -> download the local provider key vault
 *
 * Usage: node scripts/backup-to-cloudflare.mjs
 */

import { readFileSync, readdirSync, writeFileSync, existsSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { resolveTmpDir } from './env-helper.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const SRC = join(ROOT, 'src');
const SCRIPTS = join(ROOT, 'scripts');
const SECRETS = join(ROOT, '.secrets.local.json');
const BUNDLE = join(resolveTmpDir(), 'bundle', 'worker-bundled.js');

// Credentials come from the local secrets file first, then the environment —
// so the script works out of the box locally and stays safe to publish.
const localSecrets = existsSync(SECRETS) ? JSON.parse(readFileSync(SECRETS, 'utf-8')) : {};
const localCf = localSecrets.cloudflare || {};

const KV_ACCOUNT = localCf.accountId || process.env.CF_ACCOUNT_ID || '';
const KV_NS = localCf.kvNamespaceId || process.env.CF_KV_NAMESPACE_ID || ''; // ai-gateway-state
const KV_API = 'https://api.cloudflare.com/client/v4/accounts/' + KV_ACCOUNT + '/storage/kv/namespaces/' + KV_NS + '/values';

const CF_AUTH = {
  'X-Auth-Email': process.env.CF_EMAIL || localCf.email || '',
  'X-Auth-Key': process.env.CF_GLOBAL_API_KEY || localCf.globalApiKey || ''
};

if (!KV_ACCOUNT || !KV_NS || !CF_AUTH['X-Auth-Key']) {
  console.error('Missing Cloudflare credentials. Set CF_ACCOUNT_ID, CF_KV_NAMESPACE_ID, CF_EMAIL and CF_GLOBAL_API_KEY,');
  console.error('or keep them in .secrets.local.json (which is gitignored).');
  process.exit(1);
}

async function kvPut(key, value) {
  const r = await fetch(`${KV_API}/${encodeURIComponent(key)}`, {
    method: 'PUT',
    headers: { ...CF_AUTH, 'Content-Type': 'text/plain' },
    body: typeof value === 'string' ? value : JSON.stringify(value)
  });
  if (!r.ok) throw new Error(`KV PUT ${key} failed: HTTP ${r.status} ${await r.text()}`);
}

async function kvGet(key) {
  const r = await fetch(`${KV_API}/${encodeURIComponent(key)}`, { headers: CF_AUTH });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`KV GET ${key}: HTTP ${r.status}`);
  return await r.text();
}

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.js') || e.name.endsWith('.mjs') || e.name.endsWith('.md') || e.name.endsWith('.json')) {
      out.push(p);
    }
  }
  return out;
}

console.log('Backing up gateway to Cloudflare KV (namespace: ai-gateway-state)\n');

let count = 0;
const manifest = { backedUpAt: new Date().toISOString(), files: {}, worker: null, credentials: false, providerVault: false };

// 1. All source files -> backup:src/<name>
const srcFiles = walk(SRC);
for (const f of srcFiles) {
  const rel = f.replace(SRC + '/', '');
  const size = statSync(f).size;
  await kvPut(`backup:src/${rel}`, readFileSync(f, 'utf-8'));
  manifest.files[`src/${rel}`] = { size, sha: String(size) };
  console.log(`  src/${rel.padEnd(28)} ${String(size).padStart(6)} bytes`);
  count++;
}

// 2. Scripts (excluding the backup script itself would still be fine to include)
const scriptFiles = walk(SCRIPTS).filter(f => !f.endsWith('backup-to-cloudflare.mjs'));
for (const f of scriptFiles) {
  const rel = f.replace(SCRIPTS + '/', '');
  const size = statSync(f).size;
  await kvPut(`backup:scripts/${rel}`, readFileSync(f, 'utf-8'));
  manifest.files[`scripts/${rel}`] = { size, sha: String(size) };
  console.log(`  scripts/${rel.padEnd(24)} ${String(size).padStart(6)} bytes`);
  count++;
}

// 3. Bundled deployable worker (the artifact actually PUT to Cloudflare)
if (existsSync(BUNDLE)) {
  const content = readFileSync(BUNDLE, 'utf-8');
  const size = statSync(BUNDLE).size;
  await kvPut('backup:worker-bundle', content);
  manifest.worker = { size, sha: String(size), note: 'Bundled deployable worker — PUT this to /workers/scripts/ai-gateway' };
  console.log(`  worker-bundle.js          ${String(size).padStart(6)} bytes  <-- deployable artifact`);
  count++;
} else {
  console.log('  ! bundle not found at ' + BUNDLE + ' (run the bundler first)');
}

// 4. Redeploy credentials (Cloudflare API) — needed to push a new deploy from anywhere
if (existsSync(SECRETS)) {
  const secrets = JSON.parse(readFileSync(SECRETS, 'utf-8'));
  const cf = secrets.cloudflare || {};
  const creds = {
    accountId: cf.accountId,
    apiToken: cf.apiToken,
    globalApiKey: cf.globalApiKey,
    email: process.env.CF_EMAIL || '',
    workerName: 'ai-gateway',
    kvNamespaceId: KV_NS,
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['streams_enable_constructors'],
    bindings: [
      { type: 'ai', name: 'AI' },
      { type: 'kv_namespace', name: 'GATEWAY_KV', namespace_id: KV_NS }
    ],
    note: 'Cloudflare API credentials for redeploying the worker. Handled like a secret.'
  };
  await kvPut('backup:credentials', creds);
  manifest.credentials = true;
  console.log('  credentials               Cloudflare API creds + binding manifest');
  count++;
}

// 5. Full local provider key vault (25 providers; 11 are active in the worker, the rest spare)
if (existsSync(SECRETS)) {
  const secrets = JSON.parse(readFileSync(SECRETS, 'utf-8'));
  if (secrets.providers) {
    await kvPut('backup:provider-vault', secrets.providers);
    manifest.providerVault = true;
    const total = Object.values(secrets.providers).reduce((n, a) => n + (Array.isArray(a) ? a.length : 1), 0);
    console.log(`  provider-vault            ${Object.keys(secrets.providers).length} providers, ${total} keys`);
    count++;
  }
}

// 6. Gateway master token (it is also a Worker secret, but keep a copy for convenience)
if (existsSync(SECRETS) && SECRETS) {
  const secrets = JSON.parse(readFileSync(SECRETS, 'utf-8'));
  if (secrets.gatewayToken) {
    await kvPut('backup:gateway-token', { token: secrets.gatewayToken, note: 'GATEWAY_TOKEN — also set as a Worker secret' });
    console.log('  gateway-token             master admin token');
    count++;
  }
}

// 7. Manifest last
manifest.totalFiles = count;
await kvPut('backup:manifest', manifest);

console.log(`\nBackup complete: ${count} items written to Cloudflare KV.`);
console.log('Download them any time from GET /v1/admin/backup on the gateway.');