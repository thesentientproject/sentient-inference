import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadSecrets, buildWorkerEnv } from './env-helper.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SCRIPT_NAME = process.env.CF_WORKER_NAME || 'ai-gateway';

async function cfRequest(url, headers, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { ...headers, ...(opts.headers || {}) }
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, json, text };
}

async function main() {
  // Keep the Worker-served Command Center and OpenAPI spec in sync before uploading src/*.js.
  execSync(`"${process.execPath}" "${path.join(__dirname, 'sync-command-center.mjs')}"`, { stdio: 'inherit' });
  execSync(`"${process.execPath}" "${path.join(__dirname, 'sync-openapi.mjs')}"`, { stdio: 'inherit' });
  const secrets = loadSecrets();
  const accountId = secrets.cloudflare?.accountId;
  if (!accountId) throw new Error('Missing CF_ACCOUNT_ID (set in .env, environment, or .secrets.local.json)');

  const cfEmail = secrets.cloudflare?.email;
  const globalKey = secrets.cloudflare?.globalApiKey;
  const apiToken = secrets.cloudflare?.apiToken;

  let authHeaders;
  if (cfEmail && globalKey) {
    console.log('Using Cloudflare Global API Key + X-Auth-Email');
    authHeaders = {
      'X-Auth-Email': cfEmail,
      'X-Auth-Key': globalKey
    };
  } else if (apiToken) {
    console.log('Using Cloudflare Bearer API Token');
    authHeaders = {
      Authorization: `Bearer ${apiToken}`
    };
  } else {
    throw new Error('No Cloudflare credentials configured');
  }

  // 0. Ensure KV namespace exists for persistent catalog & dynamic key management
  const kvList = await cfRequest(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces?per_page=100`,
    authHeaders
  );
  let kvId = (kvList.json?.result || []).find(n => n.title === 'ai-gateway-state')?.id;
  if (!kvId) {
    const kvCreate = await cfRequest(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces`,
      authHeaders,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'ai-gateway-state' })
      }
    );
    if (!kvCreate.ok || !kvCreate.json?.success) {
      throw new Error(`Failed to create KV namespace: ${kvCreate.status} ${kvCreate.text}`);
    }
    kvId = kvCreate.json.result.id;
    console.log(`✓ Created KV namespace "ai-gateway-state" (${kvId})`);
  } else {
    console.log(`✓ Reusing KV namespace "ai-gateway-state" (${kvId})`);
  }

  // 0b. Ensure D1 database exists (Free Plan: 5 GB SQL, zero credit card required)
  let d1Id = null;
  const d1List = await cfRequest(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database?per_page=100`,
    authHeaders
  );
  d1Id = (d1List.json?.result || []).find(d => d.name === 'ai-gateway-soul')?.uuid || null;
  if (!d1Id) {
    const d1Create = await cfRequest(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database`,
      authHeaders,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'ai-gateway-soul' })
      }
    );
    if (d1Create.ok && d1Create.json?.result?.uuid) {
      d1Id = d1Create.json.result.uuid;
      console.log(`✓ Created D1 database "ai-gateway-soul" (${d1Id})`);
    } else {
      console.warn(`Warning: D1 database auto-create skipped (${d1Create.status}); falling back cleanly to KV.`);
    }
  } else {
    console.log(`✓ Reusing D1 database "ai-gateway-soul" (${d1Id})`);
  }

  // 1. Upload multi-module ESM Worker with AI + KV + D1 bindings
  const srcDir = path.resolve(process.cwd(), 'src');
  const files = [
    'worker.js',
    'command-center-html.js',
    'openapi-json.js',
    'core/log.js',
    'core/redact.js',
    'core/http.js',
    'core/egress-policy.js',
    'store/d1.js',
    'core/devices.js',
    'core/state.js',
    'core/keys.js',
    'core/providers-seed.js',
    'core/config.js',
    'core/canonical.js',
    'core/adapters.js',
    'core/compat.js',
    'core/catalog.js',
    'core/router.js',
    'core/keystore.js',
    'core/agent-tools.js',
    'core/websearch.js',
    'core/agent.js',
    'core/agent-harness.js',
    'core/agent-runtime.js',
    'skills.js',
    'core/channels.js',
    'core/update-check.js',
    'core/update-apply.js',
    'core/doctor-bot.js'
  ];
  for (const file of files) {
    if (!fs.existsSync(path.join(srcDir, file))) throw new Error(`Missing module for upload: src/${file}`);
  }
  const form = new FormData();
  const bindings = [
    { type: 'ai', name: 'AI' },
    { type: 'kv_namespace', name: 'GATEWAY_KV', namespace_id: kvId },
    ...(d1Id ? [{ type: 'd1', name: 'SOUL_DB', id: d1Id }] : [])
    // NOTE: RENDER_URL / RENDER_SHARED_SECRET are NOT added here on purpose —
    // buildWorkerEnv() (step 2 below) already syncs secrets.render.* as secrets,
    // and a duplicate plain_text binding collides with them (error 10053).
    // Secrets are readable as env.RENDER_URL at runtime, so no KV write and no
    // plain-text binding is needed for the Render Bridge to survive restarts.
  ];
  form.append('metadata', new Blob([JSON.stringify({
    main_module: 'worker.js',
    compatibility_date: '2026-12-01',
    compatibility_flags: ['streams_enable_constructors'],
    bindings
  })], { type: 'application/json' }));

  for (const file of files) {
    const code = fs.readFileSync(path.join(srcDir, file), 'utf8');
    form.append(file, new Blob([code], { type: 'application/javascript+module' }), file);
  }

  const uploadUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${SCRIPT_NAME}`;
  const up = await cfRequest(uploadUrl, authHeaders, { method: 'PUT', body: form });
  if (!up.ok || !up.json?.success) {
    console.error('Worker upload failed:', up.status, up.text);
    process.exit(1);
  }
  console.log(`✓ Uploaded Worker script "${SCRIPT_NAME}" (${files.length} ESM modules)`);

  // 2. Upload Secrets
  const workerEnv = buildWorkerEnv(secrets);
  for (const [name, value] of Object.entries(workerEnv)) {
    const secUrl = `${uploadUrl}/secrets`;
    const secRes = await cfRequest(secUrl, authHeaders, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, text: value, type: 'secret_text' })
    });
    if (!secRes.ok || !secRes.json?.success) {
      console.error(`Failed to set secret ${name}:`, secRes.status, secRes.text);
      process.exit(1);
    }
  }
  console.log(`✓ Synced ${Object.keys(workerEnv).length} secret bindings to Cloudflare`);

  // 3. Enable workers.dev subdomain
  const subEnable = await cfRequest(`${uploadUrl}/subdomain`, authHeaders, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true })
  });
  if (!subEnable.ok) {
    console.warn('Warning: could not enable workers.dev subdomain:', subEnable.status, subEnable.text);
  } else {
    console.log('✓ Enabled workers.dev route');
  }

  // 4. Resolve live workers.dev URL
  const subInfo = await cfRequest(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/subdomain`,
    authHeaders
  );
  const sub = subInfo.json?.result?.subdomain;
  if (sub) {
    console.log(`\nLive URL: https://${SCRIPT_NAME}.${sub}.workers.dev`);
  } else {
    console.log('\nDeployed! Check your Cloudflare Workers dashboard for the workers.dev URL.');
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
