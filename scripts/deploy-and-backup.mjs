/**
 * Deploy + Backup in one step.
 *
 *   node scripts/deploy-and-backup.mjs
 *
 * 1. Bundles src/*.js into a single deployable worker
 * 2. PUTs it to Cloudflare (with compatibility flags + AI/KV bindings)
 * 3. Immediately re-uploads the bundle and all source to the Cloudflare KV backup
 *
 * Running this instead of a bare deploy guarantees the KV backup is never stale.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const TMP = process.env.TMPDIR || tmpdir();
const BUNDLE = join(TMP, 'bundle', 'worker-bundled.js');

const secrets = JSON.parse(readFileSync(join(ROOT, '.secrets.local.json'), 'utf-8'));
const cf = secrets.cloudflare;

const ACCOUNT = process.env.CF_ACCOUNT_ID || cf.accountId || '';
const EMAIL = process.env.CF_EMAIL || cf.email || '';
const GKEY = process.env.CF_GLOBAL_API_KEY || cf.globalApiKey || '';
const WORKER = 'ai-gateway';
const KV_NS = process.env.CF_KV_NAMESPACE_ID || cf.kvNamespaceId || '';
const D1_ID = process.env.CF_D1_DATABASE_ID || cf.d1DatabaseId || '5cb7385f-ba87-44df-848e-9ce1b533fccc';
const COMPAT_DATE = '2026-12-01';
const COMPAT_FLAGS = ['streams_enable_constructors'];

console.log('STEP 1/3 — bundling source...');
execSync(`node ${join(__dirname, 'bundle.mjs')}`, { stdio: 'inherit' });
const size = existsSync(BUNDLE) ? execSync(`wc -c < ${BUNDLE}`).toString().trim() : '?';
console.log(`  bundled: ${size} bytes\n`);

console.log('STEP 2/3 — deploying to Cloudflare...');
const bindings = [
  { type: 'ai', name: 'AI' },
  { type: 'kv_namespace', name: 'GATEWAY_KV', namespace_id: KV_NS },
  ...(D1_ID ? [{ type: 'd1', name: 'SOUL_DB', id: D1_ID }] : [])
];
const deploy = execSync(
  `curl -s -X PUT "https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/${WORKER}" ` +
  `-H "X-Auth-Email: ${EMAIL}" -H "X-Auth-Key: ${GKEY}" ` +
  `-F 'metadata={"main_module":"worker.js","compatibility_date":"${COMPAT_DATE}","compatibility_flags":${JSON.stringify(COMPAT_FLAGS)},"bindings":${JSON.stringify(bindings)}};type=application/json' ` +
  `-F 'worker.js=@${BUNDLE};type=application/javascript+module;filename=worker.js'`
).toString();
const dj = JSON.parse(deploy);
if (!dj.success) {
  console.error('  DEPLOY FAILED:', JSON.stringify(dj.errors || dj));
  process.exit(1);
}
console.log(`  deployed: tag=${dj.result?.tag} handlers=${(dj.result?.handlers || []).join(',')}\n`);

console.log('STEP 3/3 — backing up to Cloudflare KV...');
execSync(`node ${join(__dirname, 'backup-to-cloudflare.mjs')}`, { stdio: 'inherit' });

console.log('\nDONE — live code and the KV backup are in sync.');