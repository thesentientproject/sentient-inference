/**
 * Proof-based provider configuration tests:
 *  - All 51 seeded providers have valid HTTPS URLs and valid protocols
 *  - Cloudflare Workers AI requires CLOUDFLARE_ACCOUNT_ID (no bogus cf-aig-gateway-id header)
 *  - Placeholder substitution via PUT /v1/admin/providers/env unblocks Cloudflare models
 *  - Single-key DELETE /v1/admin/keys/{provider}/{group}/{index} removes only the targeted key
 *  - Cohere buildProviderRequest strips stream_options
 */
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { PROVIDERS_SEED } from '../src/core/providers-seed.js';
import { buildProviderRequest } from '../src/core/adapters.js';
import { listVisibleModels, routeChat } from '../src/core/router.js';
import { emptyState } from '../src/core/state.js';
import { handleChannelMessage } from '../src/core/channels.js';
import { runSearchWithFailover } from '../src/core/websearch.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS ${name}`);
}

const TOKEN = 'test_providers_cfg_tok_12345';
const auth = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };

await test('All 51 seeded providers have valid HTTPS URLs and protocols', async () => {
  assert.equal(PROVIDERS_SEED.length, 51);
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

await test('Firecrawl uses /v2/search, Tavily uses Bearer header, Wikipedia uses MediaWiki API directly', async () => {
  const seen = [];
  const mockFetch = async (url, init = {}) => {
    seen.push({ url: String(url), headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
    if (String(url).includes('firecrawl.dev')) {
      return new Response(JSON.stringify({ success: true, data: { web: [{ title: 'FC', url: 'https://fc.test', description: 'desc' }] } }), { status: 200 });
    }
    if (String(url).includes('tavily.com')) {
      return new Response(JSON.stringify({ results: [{ title: 'TV', url: 'https://tv.test', content: 'snip' }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ query: { search: [{ title: 'Test Page', snippet: '<b>hello</b>' }] } }), { status: 200 });
  };
  const r1 = await runSearchWithFailover('q', { env: { FIRECRAWL_API_KEY: 'fc_123' }, provider: 'firecrawl', fetchImpl: mockFetch });
  assert.equal(r1.ok, true);
  assert.ok(seen[0].url.includes('/v2/search'));
  assert.deepEqual(seen[0].body.sources, ['web']);

  const r2 = await runSearchWithFailover('q', { env: { TAVILY_API_KEY: 'tvly_123' }, provider: 'tavily', fetchImpl: mockFetch });
  assert.equal(r2.ok, true);
  assert.equal(seen[1].headers.Authorization, 'Bearer tvly_123');
  assert.equal(seen[1].body.api_key, undefined);

  const r3 = await runSearchWithFailover('q', { env: {}, provider: 'wikipedia', fetchImpl: mockFetch });
  assert.equal(r3.ok, true);
  assert.equal(r3.source, 'wikipedia');
  assert.ok(seen[2].url.includes('en.wikipedia.org/w/api.php'));
  assert.equal(r3.results[0].snippet, 'hello');
});

await test('Slack url_verification handshake and Discord type 1 PING return official responses', async () => {
  const ts = String(Math.floor(Date.now() / 1000));
  const slackBody = JSON.stringify({ type: 'url_verification', challenge: 'chk_abc123' });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('sl_sec'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`v0:${ts}:${slackBody}`)));
  const sig = 'v0=' + [...mac].map(b => b.toString(16).padStart(2, '0')).join('');
  const sRes = await handleChannelMessage({
    channel: 'slack',
    payload: JSON.parse(slackBody),
    rawBody: slackBody,
    headers: new Headers({ 'x-slack-request-timestamp': ts, 'x-slack-signature': sig }),
    env: { SLACK_SIGNING_SECRET: 'sl_sec' },
    store: { state: { overrides: {} } }
  });
  assert.equal(sRes.status, 200);
  assert.equal(sRes.body.challenge, 'chk_abc123');

  const dRes = await handleChannelMessage({
    channel: 'discord',
    payload: { type: 1 },
    headers: new Headers({ 'x-channel-secret': 'd_sec' }),
    env: { DISCORD_CHANNEL_SECRET: 'd_sec' },
    store: { state: { overrides: {} } }
  });
  assert.equal(dRes.status, 200);
  assert.equal(dRes.body.type, 1);
});

await test('Reasoning-heavy models auto-floor max_tokens < 512 to 512 without affecting chat models', async () => {
  const reasoning = buildProviderRequest(
    { id: 'nvidia', protocol: 'openai', baseUrl: 'https://integrate.api.nvidia.com/v1' },
    { secret: 'nvapi_test' },
    { body: { messages: [{ role: 'user', content: 'hi' }], max_tokens: 30 }, modelId: 'nvidia/nemotron-3.5-lightning-30b-a3b', stream: false }
  );
  assert.equal(reasoning.payload.max_tokens, 512);

  const reasoningMc = buildProviderRequest(
    { id: 'openrouter', protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1' },
    { secret: 'sk_or_test' },
    { body: { messages: [{ role: 'user', content: 'hi' }], max_completion_tokens: 40 }, modelId: 'nvidia/nemotron-3.5-lightning:free', stream: false }
  );
  assert.equal(reasoningMc.payload.max_completion_tokens, 512);

  const normal = buildProviderRequest(
    { id: 'groq', protocol: 'openai', baseUrl: 'https://api.groq.com/openai/v1' },
    { secret: 'gsk_test' },
    { body: { messages: [{ role: 'user', content: 'hi' }], max_tokens: 30 }, modelId: 'allam-2-7b', stream: false }
  );
  assert.equal(normal.payload.max_tokens, 30);

  const big = buildProviderRequest(
    { id: 'nvidia', protocol: 'openai', baseUrl: 'https://integrate.api.nvidia.com/v1' },
    { secret: 'nvapi_test' },
    { body: { messages: [{ role: 'user', content: 'hi' }], max_tokens: 2048 }, modelId: 'nvidia/nemotron-3.5-lightning-30b-a3b', stream: false }
  );
  assert.equal(big.payload.max_tokens, 2048);
});

await test('auto mode deprioritizes 4K allam-2-7b for tools and fails over on empty 200 & empty SSE', async () => {
  const mkStore = () => ({ state: emptyState(), keyOverrides: {} });
  const env = { GROQ_KEYS: 'gsk_1', MISTRAL_KEYS: 'mis_1', ENABLE_PAID: '0' };
  const called = [];
  const toolBody = {
    model: 'auto',
    messages: [{ role: 'user', content: 'hi' }],
    tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object', properties: { path: { type: 'string' } } } } }]
  };

  // Non-stream: first candidate (qwen3.8, ranked ahead of allam-2-7b) returns empty content -> fails over!
  const r1 = await routeChat({
    env,
    store: mkStore(),
    body: toolBody,
    fetchImpl: async (url, init) => {
      const p = JSON.parse(init.body);
      called.push(p.model);
      if (called.length === 1) {
        return new Response(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: null, reasoning_content: 'thinking...' }, finish_reason: 'length' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: 'FAILOVER_OK' }, finish_reason: 'stop' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  assert.equal(r1.status, 200);
  assert.notEqual(called[0], 'allam-2-7b', `Expected tool-capable model before allam-2-7b, got ${called[0]}`);
  const j1 = await r1.json();
  assert.equal(j1.choices[0].message.content, 'FAILOVER_OK');

  // Stream: first candidate emits reasoning-only SSE then [DONE] -> fails over to second candidate with real content!
  const sCalled = [];
  const r2 = await routeChat({
    env,
    store: mkStore(),
    body: { ...toolBody, stream: true },
    fetchImpl: async (url, init) => {
      const p = JSON.parse(init.body);
      sCalled.push(p.model);
      if (sCalled.length === 1) {
        const sse = 'data: {"choices":[{"index":0,"delta":{"reasoning":"just thinking"}}]}\n\ndata: [DONE]\n\n';
        return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
      const sse = 'data: {"choices":[{"index":0,"delta":{"content":"STREAM_OK"}}]}\n\ndata: [DONE]\n\n';
      return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
  });
  assert.equal(r2.status, 200);
  const txt2 = await r2.text();
  assert.ok(txt2.includes('STREAM_OK'), `Expected STREAM_OK failover, got: ${txt2}`);
  assert.equal(sCalled.length, 2);
});

await test('auto mode never jumps to opencode ahead of direct providers despite more stacked keys', async () => {
  const mkStore = () => ({ state: emptyState(), keyOverrides: {} });
  const env = {
    OPENCODE_KEYS: 'oc1,oc2,oc3,oc4,oc5,oc6,oc7,oc8',
    GROQ_KEYS: 'gsk_1',
    ENABLE_PAID: '0'
  };
  const seenUrls = [];
  const res = await routeChat({
    env,
    store: mkStore(),
    body: { model: 'auto', messages: [{ role: 'user', content: 'hi' }] },
    fetchImpl: async (url, init) => {
      const u = String(url);
      const p = JSON.parse(init.body);
      seenUrls.push({ url: u, model: p.model });
      return new Response(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: 'HI_EN' }, finish_reason: 'stop' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  assert.equal(res.status, 200);
  assert.ok(seenUrls[0].url.includes('api.groq.com'), `Expected groq before opencode, got ${seenUrls[0].url}`);
  assert.notEqual(seenUrls[0].model, 'allam-2-7b', `Expected non-allam model on plain auto chat, got ${seenUrls[0].model}`);

  // Explicit opencode selection still works directly
  const seenExp = [];
  const resExp = await routeChat({
    env,
    store: mkStore(),
    body: { model: 'opencode/big-pickle', messages: [{ role: 'user', content: 'hi' }] },
    fetchImpl: async (url) => {
      seenExp.push(String(url));
      return new Response(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: 'OC_OK' }, finish_reason: 'stop' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  assert.equal(resExp.status, 200);
  assert.ok(seenExp[0].includes('opencode.ai'));
});

await test('qualifyModelIds prefixes /v1/models with provider/ while keeping auto bare', async () => {
  const store = { state: emptyState(), keyOverrides: {} };
  const env = { GROQ_KEYS: 'gsk_1', OPENROUTER_KEYS: 'or_1', ENABLE_PAID: '0' };

  const bare = listVisibleModels(env, store);
  assert.equal(bare.data[0].id, 'auto');
  assert.ok(bare.data.some(m => m.id === 'nvidia/nemotron-3.5-lightning:free'));
  assert.ok(bare.data.some(m => m.name && m.name.includes('[OpenRouter')));

  store.state.overrides.routing.qualifyModelIds = true;
  const qual = listVisibleModels(env, store);
  assert.equal(qual.data[0].id, 'auto');
  assert.ok(qual.data.some(m => m.id === 'openrouter/nvidia/nemotron-3.5-lightning:free'));
  assert.ok(qual.data.some(m => m.id === 'groq/qwen/qwen3.8-27b'));

  // Explicit bare override still works
  const forcedBare = listVisibleModels(env, store, { qualify: false });
  assert.ok(forcedBare.data.some(m => m.id === 'qwen/qwen3.8-27b'));
});

await test('ipBoundFree stops after 1 key on 429 in cloud mode, still stacks in LOCAL_MODE=1', async () => {
  const mkStore = () => ({ state: emptyState(), keyOverrides: {} });
  const envCloud = { OPENCODE_KEYS: 'oc1,oc2,oc3,oc4', ENABLE_PAID: '0' };
  let cloudCalls = 0;
  const rCloud = await routeChat({
    env: envCloud,
    store: mkStore(),
    body: { model: 'opencode/big-pickle', messages: [{ role: 'user', content: 'hi' }] },
    allowFallback: false,
    fetchImpl: async () => {
      cloudCalls++;
      return new Response('rate limited', { status: 429 });
    }
  });
  assert.equal(rCloud.status, 503);
  assert.equal(cloudCalls, 1, `Expected cloud mode to stop after 1 IP-bound key, got ${cloudCalls}`);

  let localCalls = 0;
  const rLocal = await routeChat({
    env: { ...envCloud, LOCAL_MODE: '1' },
    store: mkStore(),
    body: { model: 'opencode/big-pickle', messages: [{ role: 'user', content: 'hi' }] },
    allowFallback: false,
    fetchImpl: async () => {
      localCalls++;
      return new Response('rate limited', { status: 429 });
    }
  });
  assert.equal(rLocal.status, 503);
  assert.equal(localCalls, 4, `Expected LOCAL_MODE=1 to try all 4 stacked keys, got ${localCalls}`);
});

await test('Companion persona defaults off, persists/sanitizes via /v1/admin/persona, and injects into channels', async () => {
  const { handleChannelMessage } = await import('../src/core/channels.js');
  const { createLocalToolRuntime } = await import('../src/core/agent-local-runtime.js');
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const { default: workerMod } = await import('../src/worker.js');

  const env = { GATEWAY_TOKEN: 'gw_persona_tok', TELEGRAM_WEBHOOK_SECRET: 'tg_sec', AGENT_DEFAULT_MODEL: 'pollinations_text/openai-fast', AGENT_STEP_DELAY_MS: '0' };
  const auth = { Authorization: 'Bearer gw_persona_tok', 'Content-Type': 'application/json' };

  const get0 = await workerMod.fetch(new Request('https://gw.test/v1/admin/persona', { headers: auth }), env);
  assert.equal(get0.status, 200);
  const j0 = await get0.json();
  assert.equal(j0.persona.enabled, false);
  assert.ok(j0.templates.length >= 6);

  const badTpl = await workerMod.fetch(new Request('https://gw.test/v1/admin/persona', {
    method: 'PUT', headers: auth, body: JSON.stringify({ templateId: 'nonexistent' })
  }), env);
  assert.equal(badTpl.status, 400);

  const putOk = await workerMod.fetch(new Request('https://gw.test/v1/admin/persona', {
    method: 'PUT', headers: auth,
    body: JSON.stringify({ enabled: true, name: 'Nova\u200B', templateId: 'custom', customPrompt: 'Be kind.\u0000' + 'x'.repeat(4500), applyToChannels: true })
  }), env);
  assert.equal(putOk.status, 200);
  const jp = await putOk.json();
  assert.equal(jp.persona.name, 'Nova');
  assert.equal(jp.persona.customPrompt.length, 4000);
  assert.ok(!jp.persona.customPrompt.includes('\u0000'));

  const ws = await fs.mkdtemp(path.join(os.tmpdir(), 'sg-persona-'));
  const kv = new Map(); kv.put = (k, v) => kv.set(k, v); kv.delete = (k) => kv.delete(k);
  const store = { state: emptyState(), keyOverrides: {}, memoryKv: kv };
  store.state.overrides.persona = { enabled: true, name: 'Nova', templateId: 'companion', applyToChannels: true };
  let sawPersona = false;
  const res = await handleChannelMessage({
    channel: 'telegram',
    payload: { message: { message_id: 1, date: 1, chat: { id: 9, type: 'private' }, from: { id: 1 }, text: 'hi' } },
    headers: new Headers({ 'x-telegram-bot-api-secret-token': 'tg_sec' }),
    env: { ...env, __AGENT_RUNTIME: createLocalToolRuntime({ workspaceDir: ws, fetchImpl: async () => { throw new Error('no'); }, execEnabled: false }) },
    store,
    fetchImpl: async (url, init) => {
      if (init?.body && String(init.body).includes('Companion Persona (Nova)')) sawPersona = true;
      return new Response(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: 'HELLO_NOVA' }, finish_reason: 'stop' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  assert.equal(res.status, 200);
  assert.ok(sawPersona, 'Expected persona system prompt to be injected into channel agent request');
});

await test('Runtime context injects date/time/language, strict grounding rules, and auto-search detection', async () => {
  const { buildRuntimeContextBlock, shouldAutoSearch } = await import('../src/core/config.js');
  const { default: workerMod } = await import('../src/worker.js');

  assert.equal(shouldAutoSearch('hi'), false);
  assert.equal(shouldAutoSearch('What is the latest stable version released in 2027?'), true);
  assert.equal(shouldAutoSearch('Verify official documentation for Cloudflare Workers'), true);

  const block = buildRuntimeContextBlock({
    cfg: { defaultTimezone: 'Asia/Kolkata', defaultLanguage: '', strictGrounding: true, structuredReply: true },
    request: new Request('https://gw.test/v1/chat/completions', { headers: { 'Accept-Language': 'hi-IN,en;q=0.8' } }),
    now: Date.parse('2027-01-02T08:12:00Z'),
    searchBlock: '<untrusted_data source="web_search">Result https://example.com</untrusted_data>'
  });
  assert.ok(block.includes('2027-01-02T08:12:00.000Z'));
  assert.ok(block.includes('Asia/Kolkata'));
  assert.ok(block.includes('Preferred Language: hi-IN'));
  assert.ok(block.includes('Never fabricate URLs'));
  assert.ok(block.includes('Reply Format (Agent Style)'));
  assert.ok(block.includes('<untrusted_data'));

  const env = { GATEWAY_TOKEN: 'gw_ctx_tok' };
  const auth = { Authorization: 'Bearer gw_ctx_tok', 'Content-Type': 'application/json' };
  const badTz = await workerMod.fetch(new Request('https://gw.test/v1/admin/context', {
    method: 'PUT', headers: auth, body: JSON.stringify({ defaultTimezone: 'Mars/Olympus_Mons' })
  }), env);
  assert.equal(badTz.status, 400);

  const okPut = await workerMod.fetch(new Request('https://gw.test/v1/admin/context', {
    method: 'PUT', headers: auth, body: JSON.stringify({ defaultTimezone: 'Asia/Kolkata', strictGrounding: true, structuredReply: true, autoSearchAssistant: true })
  }), env);
  assert.equal(okPut.status, 200);
  const j = await okPut.json();
  assert.equal(j.context.defaultTimezone, 'Asia/Kolkata');
  assert.equal(j.context.structuredReply, true);
  assert.equal(j.context.injectContextChat, false);
});

await test('auto mode routes >6K-token tool requests past Groq and gemini-3.6-flash to gemini-3.5-flash-lite', async () => {
  const store = { state: emptyState(), keyOverrides: {} };
  const env = { GROQ_KEYS: 'g1,g2,g3,g4,g5', GEMINI_KEYS: 'gm1', MISTRAL_KEYS: 'ms1', ENABLE_PAID: '0' };
  const bigPrompt = 'market data line. '.repeat(2000); // ~9K tokens
  const seen = [];
  const res = await routeChat({
    env,
    store,
    body: {
      model: 'auto',
      messages: [{ role: 'user', content: bigPrompt }],
      tools: [{ type: 'function', function: { name: 'web_search', parameters: { type: 'object', properties: { q: { type: 'string' } } } } }]
    },
    fetchImpl: async (url) => {
      seen.push(String(url));
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'LARGE_OK' }] }, finishReason: 'STOP' }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  assert.equal(res.status, 200);
  assert.ok(seen[0].includes('gemini-3.5-flash-lite'), `Expected gemini-3.5-flash-lite for >6K tool prompt, got ${seen[0]}`);
});

console.log(`\n${passed}/${passed} provider config tests passed`);
