/**
 * Proof-based provider configuration tests:
 *  - All 50 seeded providers have valid HTTPS URLs and valid protocols
 *  - Cloudflare Workers AI requires CLOUDFLARE_ACCOUNT_ID (no bogus cf-aig-gateway-id header)
 *  - Placeholder substitution via PUT /v1/admin/providers/env unblocks Cloudflare models
 *  - Single-key DELETE /v1/admin/keys/{provider}/{group}/{index} removes only the targeted key
 *  - Cohere buildProviderRequest strips stream_options
 */
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { PROVIDERS_SEED } from '../src/core/providers-seed.js';
import { buildProviderRequest } from '../src/core/adapters.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS ${name}`);
}

const TOKEN = 'test_providers_cfg_tok_12345';
const auth = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };

await test('All 50 seeded providers have valid HTTPS URLs and protocols', async () => {
  assert.equal(PROVIDERS_SEED.length, 50);
  for (const p of PROVIDERS_SEED) {
    assert.ok(['openai', 'anthropic', 'gemini'].includes(p.protocol), `Bad protocol for ${p.id}: ${p.protocol}`);
    assert.ok(/^https:\/\//.test(p.baseUrl), `Expected https:// for ${p.id}: ${p.baseUrl}`);
    assert.ok(Array.isArray(p.groups) && p.groups.length > 0, `Missing groups for ${p.id}`);
  }
});

await test('Cloudflare seed declares CLOUDFLARE_ACCOUNT_ID and has no bogus cf-aig-gateway-id header', async () => {
  const cf = PROVIDERS_SEED.find(p => p.id === 'cloudflare');
  assert.ok(cf);
  assert.equal(cf.headers, undefined);
  assert.ok(cf.extraEnvs.some(e => e.env === 'CLOUDFLARE_ACCOUNT_ID' && e.required && e.replaces === '{ACCOUNT_ID}'));
});

await test('Cloudflare missing CLOUDFLARE_ACCOUNT_ID hides model with missing_config; setting it resolves baseUrl', async () => {
  const env = { GATEWAY_TOKEN: TOKEN, CLOUDFLARE_KEYS: 'cf_test_token_abc123' };

  // Without account ID -> missing_config
  const cat1 = await (await worker.fetch(new Request('https://gw.test/v1/admin/catalog', { headers: auth }), env)).json();
  const cfModel1 = cat1.models.find(m => m.provider === 'cloudflare' && m.tier === 'free');
  assert.ok(cfModel1);
  assert.equal(cfModel1.visible, false);
  assert.equal(cfModel1.hiddenReason, 'missing_config:CLOUDFLARE_ACCOUNT_ID');

  // Undeclared env var rejected (400)
  const badEnv = await worker.fetch(new Request('https://gw.test/v1/admin/providers/env', {
    method: 'PUT', headers: auth,
    body: JSON.stringify({ provider: 'cloudflare', env: 'ARBITRARY_SECRET', value: 'x' })
  }), env);
  assert.equal(badEnv.status, 400);

  // Set CLOUDFLARE_ACCOUNT_ID -> resolves {ACCOUNT_ID} & unblocks model
  const setRes = await worker.fetch(new Request('https://gw.test/v1/admin/providers/env', {
    method: 'PUT', headers: auth,
    body: JSON.stringify({ provider: 'cloudflare', env: 'CLOUDFLARE_ACCOUNT_ID', value: '8aca8e22fa6fbc3883cc5628921c8a43' })
  }), env);
  assert.equal(setRes.status, 200);
  const setJson = await setRes.json();
  assert.equal(setJson.provider.baseUrl, 'https://api.cloudflare.com/client/v4/accounts/8aca8e22fa6fbc3883cc5628921c8a43/ai/v1');
  assert.deepEqual(setJson.provider.missingConfig, []);

  const cat2 = await (await worker.fetch(new Request('https://gw.test/v1/admin/catalog', { headers: auth }), env)).json();
  const cfModel2 = cat2.models.find(m => m.provider === 'cloudflare' && m.tier === 'free');
  assert.equal(cfModel2.visible, true);
});

await test('DELETE /v1/admin/keys/:provider/:group/:index removes only the targeted key', async () => {
  const env = { GATEWAY_TOKEN: TOKEN, GROQ_KEYS: 'gsk_aaa1111,gsk_bbb2222,gsk_ccc3333' };
  const keys1 = await (await worker.fetch(new Request('https://gw.test/v1/admin/keys', { headers: auth }), env)).json();
  const groq1 = keys1.groups.find(g => g.provider === 'groq' && g.group === 'free');
  assert.equal(groq1.keys.length, 3);
  const midFp = groq1.keys[1].fingerprint;

  const delRes = await worker.fetch(new Request(`https://gw.test/v1/admin/keys/groq/free/1?fingerprint=${encodeURIComponent(midFp)}`, {
    method: 'DELETE', headers: auth
  }), env);
  assert.equal(delRes.status, 200);
  const delJson = await delRes.json();
  assert.equal(delJson.remainingCount, 2);

  const keys2 = await (await worker.fetch(new Request('https://gw.test/v1/admin/keys', { headers: auth }), env)).json();
  const groq2 = keys2.groups.find(g => g.provider === 'groq' && g.group === 'free');
  assert.deepEqual(groq2.keys.map(k => k.masked), ['…1111', '…3333']);
});

await test('Cohere buildProviderRequest strips stream_options', async () => {
  const built = buildProviderRequest(
    { id: 'cohere', protocol: 'openai', baseUrl: 'https://api.cohere.com/compatibility/v1' },
    { secret: 'co_key_123' },
    { body: { messages: [{ role: 'user', content: 'hi' }], stream_options: { include_usage: true } }, modelId: 'command-r', stream: true }
  );
  assert.equal(built.payload.stream_options, undefined);
  assert.equal(built.url, 'https://api.cohere.com/compatibility/v1/chat/completions');
});

console.log(`\n${passed}/${passed} provider config tests passed`);
