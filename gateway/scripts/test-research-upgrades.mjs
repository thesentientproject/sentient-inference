/**
 * Offline unit tests for the research-backed upgrades:
 *  - UCB bandit routing + TokenSpend token utility (state.js)
 *  - Query-aware extractive compaction (quota.js)
 *  - BM25 hybrid ranking (websearch.js)
 *  - Verified near-duplicate semantic-cache index (semcache.js)
 *  - Structured schema validation feedback (structured.js)
 *
 * No network, no secrets: `npm run test:unit`
 */
import assert from 'node:assert/strict';

let pass = 0;
let fail = 0;
const t = (name, fn) => {
  try {
    fn();
    pass++;
    console.log('  ok  ' + name);
  } catch (e) {
    fail++;
    console.log('FAIL  ' + name + ' :: ' + e.message);
  }
};
const at = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log('  ok  ' + name);
  } catch (e) {
    fail++;
    console.log('FAIL  ' + name + ' :: ' + e.message);
  }
};

const {
  recordModelPerf,
  getModelPerfScore
} = await import('../src/state.js');
const {
  applyQuotaSaver,
  queryTermsFromMessages,
  relevantExcerpt,
  recordQuotaExhaustion,
  getQuotaCooldown,
  clearAllQuotaCooldowns
} = await import('../src/quota.js');
const { rankResults } = await import('../src/websearch.js');
const {
  buildCacheSignature,
  createNearDupIndex
} = await import('../src/semcache.js');
const {
  validateAgainstSchema,
  executeStructuredJson
} = await import('../src/structured.js');

console.log('--- bandit routing: UCB exploration + token-cost utility ---');
t('unknown model has no perf score', () => {
  assert.equal(getModelPerfScore('nobody', 'never-seen'), null);
});
t('UCB bonus: under-sampled model outranks a proven equal model', () => {
  for (let i = 0; i < 60; i++) recordModelPerf('ua', 'proven', { ok: true, latencyMs: 200, completionTokens: 500 });
  for (let i = 0; i < 2; i++) recordModelPerf('ub', 'fresh', { ok: true, latencyMs: 200, completionTokens: 500 });
  const proven = getModelPerfScore('ua', 'proven', 'adaptive');
  const fresh = getModelPerfScore('ub', 'fresh', 'adaptive');
  assert.ok(fresh > proven, `fresh(${fresh}) should edge out proven(${proven}) via exploration bonus`);
});
t('token utility: verbose model loses to an equal frugal model', () => {
  for (let i = 0; i < 60; i++) recordModelPerf('tokc', 'verbose', { ok: true, latencyMs: 200, completionTokens: 6000 });
  for (let i = 0; i < 60; i++) recordModelPerf('tokd', 'frugal', { ok: true, latencyMs: 200, completionTokens: 200 });
  const verbose = getModelPerfScore('tokc', 'verbose', 'adaptive');
  const frugal = getModelPerfScore('tokd', 'frugal', 'adaptive');
  assert.ok(frugal > verbose, `frugal(${frugal}) should beat verbose(${verbose})`);
  assert.ok(verbose > 0, 'token penalty must stay a tiebreaker, not a demotion');
});

console.log('--- query-aware extractive compaction ---');
const filler = (n, from = 0) => Array.from({ length: n }, (_, i) => `routine heartbeat log line ${from + i} nominal status ok`).join('\n');
const needle = 'ERROR database connection pool timeout after 30 seconds while waiting for a free connection';
t('relevantExcerpt keeps the query-relevant middle line', () => {
  const text = `boot sequence start\n${filler(40)}\n${needle}\n${filler(40, 100)}`;
  const terms = queryTermsFromMessages([{ role: 'user', content: 'why did the database connection pool timeout?' }]);
  const out = relevantExcerpt(text, terms, { budgetChars: 500 });
  assert.ok(out.includes('database connection pool timeout'), 'needle line must survive compaction');
  assert.ok(out.length < text.length * 0.4, `expected heavy shrinkage, got ${out.length}/${text.length}`);
  assert.ok(out.includes('gateway compacted'), 'marker must explain the drop');
});
t('relevantExcerpt falls back to head+tail without query terms', () => {
  const text = `HEADMARKER ${filler(50)}\nTAILMARKER`;
  const out = relevantExcerpt(text, [], { budgetChars: 300 });
  assert.ok(out.startsWith('HEADMARKER'), 'head preserved');
  assert.ok(out.includes('TAILMARKER'), 'tail preserved');
});
t('relevantExcerpt leaves short text untouched', () => {
  assert.equal(relevantExcerpt('short text', ['short'], { budgetChars: 900 }), 'short text');
});
t('applyQuotaSaver compacts old tool turns around the current query', () => {
  const bigTool = `tool boot\n${filler(120)}\n${needle}\n${filler(120, 500)}`;
  const messages = [
    { role: 'system', content: 'be helpful' },
    { role: 'user', content: 'investigate the production incident please' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'logs', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', name: 'logs', content: bigTool },
    { role: 'assistant', content: 'checking the logs' },
    { role: 'user', content: 'and the database side?' },
    { role: 'assistant', content: 'looking into it' },
    { role: 'user', content: 'any errors there?' },
    { role: 'assistant', content: 'scanning output' },
    { role: 'user', content: 'what about timeouts?' },
    { role: 'assistant', content: 'almost done' },
    { role: 'user', content: 'why did the database connection pool timeout?' }
  ];
  const res = applyQuotaSaver(
    { model: 'coding', messages },
    'coding',
    { estimatedTokens: 40000, hasTools: true, isLightweight: false },
    8192
  );
  assert.equal(res.compacted, true);
  assert.ok(res.savedTokens > 0, 'must report saved tokens');
  const toolMsg = res.payload.messages.find(m => m.role === 'tool');
  assert.ok(toolMsg.content.includes('database connection pool timeout'), 'relevant middle line kept');
  assert.ok(toolMsg.content.length < bigTool.length * 0.5, 'tool turn actually shrunk');
});

console.log('--- BM25 hybrid ranking ---');
t('BM25: relevant doc wins, keyword-stuffed doc is filtered, buried doc ranks last', () => {
  const results = [
    { title: 'database stuffing page', url: 'https://stuff.example.com/a', snippet: 'database '.repeat(60).trim() },
    { title: 'Long generic tutorial', url: 'https://blog.example.com/b', snippet: `connection ${filler(30).replaceAll('\n', ' ')} pool` },
    { title: 'Fixing the database connection pool timeout', url: 'https://docs.example.com/c', snippet: 'The database connection pool timeout happens when every connection is busy. Raise the pool maximum size or fix the leaked connection in transactions.' }
  ];
  const ranked = rankResults(results, 'database connection pool timeout', 10);
  assert.equal(ranked[0].url, 'https://docs.example.com/c', 'targeted doc must rank first');
  assert.ok(!ranked.some(r => r.url.includes('stuff.example.com')), 'single-term stuffing must be filtered out');
});

console.log('--- verified near-duplicate cache index ---');
const sigFor = (text, extra = {}) => buildCacheSignature({
  messages: [{ role: 'user', content: text }],
  model: 'assistant',
  temperature: 0,
  ...extra
});
t('signature eligibility: single-turn low-temp substantive prompt only', () => {
  assert.ok(sigFor('Explain how database connection pooling works in production systems and when to tune maximum pool size limits'));
  assert.equal(sigFor('Explain how database connection pooling works in production systems', { temperature: 0.8 }), null);
  assert.equal(buildCacheSignature({
    messages: [
      { role: 'user', content: 'Explain how database connection pooling works in production systems please now' },
      { role: 'assistant', content: 'sure' },
      { role: 'user', content: 'and what about transaction leaks in that setup exactly?' }
    ],
    model: 'assistant', temperature: 0
  }), null, 'multi-turn must be ineligible');
  assert.equal(sigFor('hi there'), null, 'tiny prompts must be ineligible');
});
t('index decisions: serve / abstain / miss', () => {
  const idx = createNearDupIndex();
  const base = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet';
  assert.ok(idx.add(sigFor(base), 'k-base'));
  const fillerVariant = sigFor(base + ' please');
  assert.equal(idx.lookup(fillerVariant).decision, 'serve', 'filler-only variant must serve');
  const plusOne = sigFor(base + ' kilo');
  const serve = idx.lookup(plusOne);
  assert.equal(serve.decision, 'serve', `one extra content word on 10 must serve, got ${serve.decision} j=${serve.similarity}`);
  const gray = sigFor('alpha bravo charlie delta echo foxtrot golf hotel kilo lima');
  assert.equal(idx.lookup(gray).decision, 'abstain', 'gray-zone candidate must abstain, not serve');
  const alien = sigFor('quantum photon violin trumpet saddle glacier mosaic pebble anchor beacon');
  assert.equal(idx.lookup(alien).decision, 'miss');
  const st = idx.stats();
  assert.ok(st.served >= 2 && st.abstains >= 1 && st.misses >= 1, `stats must track decisions: ${JSON.stringify(st)}`);
});
t('LFU eviction keeps frequently served entries', () => {
  const idx = createNearDupIndex({ capacity: 10 });
  const mk = (i) => [`tok${i}a`, `tok${i}b`, `tok${i}c`, `tok${i}d`, `tok${i}e`, `tok${i}f`].join(' ');
  const sigs = [];
  for (let i = 0; i < 10; i++) { const s = sigFor(mk(i)); sigs.push(s); idx.add(s, `k${i}`); }
  idx.lookup(sigs[0]); idx.lookup(sigs[0]); idx.lookup(sigs[0]);
  for (let i = 10; i < 14; i++) idx.add(sigFor(mk(i)), `k${i}`);
  const st = idx.stats();
  assert.ok(st.evictions >= 4, `expected evictions, got ${st.evictions}`);
  assert.equal(idx.lookup(sigs[0]).decision, 'serve', 'hot entry must survive LFU eviction');
  assert.equal(idx.lookup(sigs[1]).decision, 'miss', 'cold entry must have been evicted');
});

t('snapshot/restore round-trips through KV-shaped JSON', () => {
  const src = createNearDupIndex();
  const s = sigFor('Explain how database connection pooling works in production systems and when to tune maximum pool size limits');
  src.add(s, 'k-snap');
  const wire = JSON.parse(JSON.stringify(src.snapshot()));
  const dst = createNearDupIndex();
  assert.equal(dst.restore(wire), 1);
  const q = sigFor('Explain how database connection pooling works in production systems and when to tune maximum pool size limits please');
  assert.equal(dst.lookup(q).decision, 'serve');
});

console.log('--- structured validation feedback ---');
t('validator: hard errors vs soft warnings', () => {
  const schema = {
    type: 'object',
    required: ['language', 'score'],
    properties: { language: { type: 'string' }, score: { type: 'number', minimum: 0 } }
  };
  assert.equal(validateAgainstSchema({ language: 'TS', score: 10 }, schema).valid, true);
  const missing = validateAgainstSchema({ language: 'TS' }, schema);
  assert.equal(missing.valid, false);
  assert.ok(missing.errors.some(e => e.includes('score')), `errors must name the field: ${missing.errors}`);
  const soft = validateAgainstSchema({ language: 'TS', score: '10' }, schema);
  assert.equal(soft.valid, true, 'soft type mismatch must not invalidate');
  assert.ok(soft.warnings.some(w => w.includes('$.score')), `warnings must name the path: ${soft.warnings}`);
  const rootType = validateAgainstSchema({ a: 1 }, { type: 'array' });
  assert.deepEqual(rootType.errors, ['Expected JSON array']);
});

await at('executeStructuredJson repair prompt carries the specific errors', async () => {
  const bodies = [];
  const realFetch = globalThis.fetch;
  let call = 0;
  globalThis.fetch = async (url, opts) => {
    call++;
    try { bodies.push(JSON.parse(opts?.body || '{}')); } catch {}
    const content = call === 1
      ? '{"language":"TypeScript"}'
      : '{"language":"TypeScript","score":10}';
    return new Response(JSON.stringify({
      id: 'x', object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 }
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const env = {
      GATEWAY_TOKEN: 'x',
      GROQ_KEYS: JSON.stringify(['k1']),
      GATEWAY_KV: {
        get: async () => null, put: async () => {}, delete: async () => {},
        list: async () => ({ keys: [], list_complete: true, cache: false })
      }
    };
    const ctx = { waitUntil() {}, passThroughOnException() {} };
    const r = await executeStructuredJson({
      env, ctx,
      payload: { model: 'groq:ci-structured', messages: [{ role: 'user', content: 'emit json' }] },
      schema: { type: 'object', required: ['language', 'score'], properties: { language: { type: 'string' }, score: { type: 'number' } } }
    });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    assert.equal(r.jsonStatus, 'REPAIRED');
    assert.equal(r.parsed.score, 10);
    const repairText = JSON.stringify(bodies[bodies.length - 1]?.messages || []);
    assert.ok(repairText.includes('missing required field'), 'repair prompt must name the missing field');
    assert.ok(repairText.includes('score'), 'repair prompt must mention score');
    assert.ok(call >= 2, 'repair call must happen');
  } finally {
    globalThis.fetch = realFetch;
  }
});

console.log('--- memory files (R2) ---');
{
  const mem = await import('../src/memory.js');
  const fakeStore = new Map();
  const fakeEnv = { GATEWAY_KV: { get: async (k, type) => { const v = fakeStore.get(k); return v === undefined ? null : (type === 'json' ? JSON.parse(v) : v); }, put: async (k, v) => { fakeStore.set(k, v); }, delete: async (k) => { fakeStore.delete(k); } } };
  t('scope normalization', () => {
    assert.equal(mem.normalizeMemoryScope('Shared'), 'shared');
    assert.equal(mem.normalizeMemoryScope('vt_AbC123'), 'vt_abc123');
    assert.equal(mem.normalizeMemoryScope('../etc'), null);
    assert.equal(mem.normalizeMemoryScope(''), null);
    assert.equal(mem.normalizeMemoryScope('has space'), null);
  });
  t('content validation', () => {
    assert.equal(mem.validateMemoryContent('ok').ok, true);
    assert.equal(mem.validateMemoryContent(42).ok, false);
    assert.equal(mem.validateMemoryContent('x'.repeat(100001)).ok, false);
  });
  t('injection lands after client system, before user', () => {
    const msgs = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi there friend' }];
    const out = mem.injectMemoryMessage(msgs, 'shared', 'MEMORY-CONTENT-1');
    assert.equal(out.injected, true);
    assert.equal(out.messages[1].role, 'system');
    assert.ok(out.messages[1].content.includes('MEMORY-CONTENT-1'));
    assert.equal(out.messages[2].role, 'user');
    assert.equal(mem.injectMemoryMessage(msgs, 'shared', '   ').injected, false);
  });
  await at('KV roundtrip set/get/delete', async () => {
    mem.clearMemoryCache();
    await mem.setMemory(fakeEnv, 'ci-proj', 'remember the codeword');
    const got = await mem.getMemory(fakeEnv, 'ci-proj');
    assert.equal(String(got?.content || '').includes('remember the codeword'), true, 'KV roundtrip set/get/delete');
    const gone = await mem.deleteMemory(fakeEnv, 'ci-proj');
    assert.equal(gone, true, 'delete reports existed');
    const after = await mem.getMemory(fakeEnv, 'ci-proj');
    assert.equal(String(after?.content || '').includes('(manual_note) remember the codeword'), false, 'deleted scope is empty');
  });
}

console.log('--- agent profiles (R3) ---');
{
  const sk = await import('../src/skills.js');
  t('applyProfileDefaults fills gaps only', () => {
    const prof = { group: 'text', temperature: 0, skill: 'bug-hunt', persona: 'kawaii' };
    const a = sk.applyProfileDefaults(prof, {}, null);
    assert.equal(a.forcedGroup, 'text');
    assert.equal(a.body.model, 'text');
    assert.equal(a.body.temperature, 0);
    assert.equal(a.body.skill, 'bug-hunt');
    const b = sk.applyProfileDefaults(prof, { model: 'groq:x', temperature: 0.7 }, 'coding');
    assert.equal(b.forcedGroup, 'coding');
    assert.equal(b.body.model, 'groq:x');
    assert.equal(b.body.temperature, 0.7);
    assert.equal(b.applied.includes('temperature'), false);
  });
  await at('profile save/get/delete with fake KV', async () => {
    const store = new Map();
    const env2 = { GATEWAY_KV: { get: async (k, type) => { const v = store.get(k); return v === undefined ? null : (type === 'json' ? JSON.parse(v) : v); }, put: async (k, v) => { store.set(k, v); } } };
    const saved = await sk.saveProfile(env2, { id: 'CI-Prof', group: 'text', temperature: 0, fusionVision: true });
    assert.equal(saved.id, 'ci-prof');
    assert.equal(saved.temperature, 0);
    assert.equal(saved.fusionVision, true);
    assert.equal(sk.getProfile('ci-prof').group, 'text');
    assert.equal(await sk.deleteProfile(env2, 'ci-prof'), true);
    assert.equal(sk.getProfile('ci-prof'), null);
  });
}

console.log('--- plan mode (R1) ---');
await at('clarifying questions + explicit-steps plan lifecycle', async () => {
  const { generatePlanClarifyingQuestions, planSoulWorkflow, cancelSoulPlan } = await import('../src/agent.js');
  const { getSoulPlan } = await import('../src/state.js');
  const store = new Map();
  const env3 = {
    GATEWAY_TOKEN: 'x',
    GROQ_KEYS: JSON.stringify(['k1']),
    GATEWAY_KV: {
      get: async (k, type) => { const v = store.get(k); return v === undefined ? null : (type === 'json' ? JSON.parse(v) : v); },
      put: async (k, v) => { store.set(k, v); },
      delete: async (k) => { store.delete(k); },
      list: async () => ({ keys: [], list_complete: true, cache: false })
    }
  };
  const ctx3 = { waitUntil() {}, passThroughOnException() {} };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    id: 'x', object: 'chat.completion',
    choices: [{ index: 0, message: { role: 'assistant', content: '{"questions":["Which region should this target?"]}' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 }
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    const qs = await generatePlanClarifyingQuestions({ env: env3, ctx: ctx3, goal: 'Deploy the service' });
    assert.deepEqual(qs, ['Which region should this target?']);
    const plan = await planSoulWorkflow({
      env: env3, ctx: ctx3, goal: 'Deploy the service',
      explicitSteps: [{ id: 's1', title: 'Check status', kind: 'llm_reason', toolName: 'llm_reason', args: { prompt: 'check' }, dependsOn: [], riskLevel: 1 }]
    });
    assert.equal(plan.steps.length, 1);
    assert.equal(plan.status, 'planned');
    const fetched = await getSoulPlan(env3, plan.id);
    assert.equal(fetched.id, plan.id);
    const cancelled = await cancelSoulPlan({ env: env3, planId: plan.id });
    assert.equal(cancelled.status, 'cancelled');
  } finally {
    globalThis.fetch = realFetch;
  }
});

console.log('--- opencode/kilo free-only gating ---');
{
  const cfg = await import('../src/config.js');
  const blocked = (p, m) => cfg.isFreeOnlyBlockedCandidate(p, m);
  t('opencode: free list allowed, paid catalog blocked', () => {
    assert.equal(blocked('opencode', 'grok-code'), false);
    assert.equal(blocked('opencode', 'big-pickle'), false);
    assert.equal(blocked('opencode', 'deepseek-v4-flash-free'), false);
    assert.equal(blocked('opencode', 'glm-5.3-flash-free'), false);
    assert.equal(blocked('opencode', 'claude-fable-5'), true);
    assert.equal(blocked('opencode', 'gpt-5.5-turbo'), true);
  });
  t('kilo: $0 set + suffixes allowed, paid catalog blocked', () => {
    assert.equal(blocked('kilo', 'kilo-auto/free'), false);
    assert.equal(blocked('kilo', 'openrouter/free'), false);
    assert.equal(blocked('kilo', 'meta/muse-ember-1.1'), false);
    assert.equal(blocked('kilo', 'google/gemma-4-31b-it:free'), false);
    assert.equal(blocked('kilo', 'nvidia/nemotron-3.5-lightning:free'), false);
    assert.equal(blocked('kilo', 'anthropic/claude-opus-5.5'), true);
    assert.equal(blocked('kilo', 'openai/gpt-6.2-sol'), true);
  });
  t('provider meta registered with correct transports', () => {
    const meta = cfg.getAllProvidersMeta();
    assert.equal(meta.opencode.baseUrl, 'https://opencode.ai/inference/openai/v1');
    assert.equal(meta.opencode.envKey, 'OPENCODE_KEYS');
    assert.equal(meta.kilo.keyless, true);
    assert.equal(meta.kilo.baseUrl, 'https://api.kilo.ai/api/gateway');
  });
}

console.log('--- hybrid keyless keys + keyless park cap ---');
{
  const st = await import('../src/state.js');
  t('parseKeysForProvider: keyless falls back, real keys win', () => {
    assert.deepEqual(st.parseKeysForProvider({}, 'kilo'), ['keyless']);
    assert.deepEqual(st.parseKeysForProvider({ KILO_KEYS: JSON.stringify(['k-real']) }, 'kilo'), ['k-real']);
    assert.deepEqual(st.parseKeysForProvider({ GROQ_KEYS: 'a,b' }, 'groq'), ['a', 'b']);
    assert.deepEqual(st.parseKeysForProvider({}, 'groq'), []);
  });
  t('recordQuotaExhaustion honours maxParkMs cap', () => {
    clearAllQuotaCooldowns(null);
    const e = recordQuotaExhaustion(null, {
      provider: 'kilo', model: 'kilo-auto/free', scope: 'monthly',
      resetAt: Date.now() + 30 * 86400000, reason: 'test', maxParkMs: 3600000
    });
    const mins = (e.until - Date.now()) / 60000;
    assert.ok(mins > 55 && mins <= 61, `park should cap at ~60m, got ${mins}`);
    assert.ok(getQuotaCooldown('kilo', 'kilo-auto/free'));
    clearAllQuotaCooldowns(null);
  });
}


// ------------------------------------------------------- Pollinations keyed ----

const { callImageProvider } = await import('../src/providers.js');
const { GROUPS, PROVIDER_META } = await import('../src/config.js');
const st = await import('../src/state.js');

await at('Pollinations keyed uses official FLUX API + auth + b64', async () => {
  const originalFetch = globalThis.fetch;
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), init };
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: [{ b64_json: 'aGk=' }] }) };
  };
  try {
    const out = await callImageProvider({
      env: {}, provider: 'pollinations_image', model: 'black-forest-labs/flux.1-schnell',
      key: 'virtual-pollinations-key', prompt: 'a red square', size: '1024x1024',
    });
    assert.equal(out.ok, true);
    assert.equal(captured.url, 'https://gen.pollinations.ai/v1/images/generations');
    assert.equal(captured.init.headers.Authorization, 'Bearer virtual-pollinations-key');
    const body = JSON.parse(captured.init.body);
    assert.equal(body.model, 'black-forest-labs/flux.1-schnell');
    assert.equal(body.response_format, 'b64_json');
    assert.equal(body.n, 1);
    assert.equal(body.size, '1024x1024');
    assert.equal(out.json.data[0].b64_json, 'aGk=');
  } finally { globalThis.fetch = originalFetch; }
});

await at('Pollinations keyless remains Classic Sana + no auth; keyed candidates ready', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = ''; let capturedInit = null;
  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url); capturedInit = init;
    return { ok: true, status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }), arrayBuffer: async () => new Uint8Array([1,2,3]).buffer };
  };
  try {
    const out = await callImageProvider({ env:{}, provider:'pollinations_image', model:'black-forest-labs/flux.1-schnell', key:'keyless', prompt:'x', size:'1024x1024' });
    assert.equal(out.ok, true);
    assert.ok(capturedUrl.startsWith('https://image.pollinations.ai/prompt/x?'), capturedUrl);
    assert.ok(capturedUrl.includes('model=sana'), capturedUrl);
    assert.equal(capturedInit && capturedInit.headers, undefined);
    assert.ok(!capturedUrl.includes('key='), 'no key in URL');
  } finally { globalThis.fetch = originalFetch; }
  assert.equal(PROVIDER_META.pollinations_image.envKey, 'POLLINATIONS_KEYS');
  assert.equal(PROVIDER_META.pollinations_image.keyless, true);
  assert.ok(GROUPS.pics.candidates.some(c => c.provider === 'pollinations_image' && c.model === 'black-forest-labs/flux.1-schnell'));
});

await at('Pollinations key parsing + keyless fallback', async () => {
  assert.deepEqual(st.parseKeysForProvider({ POLLINATIONS_KEYS: JSON.stringify(['a','b']) }, 'pollinations_image'), ['a','b']);
  assert.deepEqual(st.parseKeysForProvider({}, 'pollinations_image'), ['keyless']);
});

// ------------------------------------- Workers AI free image routing -------

await at('Workers AI flux-2 sends prompt + width/height as multipart', async () => {
  let seen = null;
  const env = { AI: { run: async (model, input) => { seen = { model, input }; return { image: 'aGk=' }; } } };
  const out = await callImageProvider({
    env, provider: 'workers_ai_image', model: '@cf/black-forest-labs/flux-2-klein-4b',
    key: 'binding', prompt: 'a cat', size: '768x1024'
  });
  assert.equal(out.ok, true);
  assert.equal(seen.model, '@cf/black-forest-labs/flux-2-klein-4b');
  assert.ok(seen.input.multipart, 'multipart input expected');
  assert.ok(String(seen.input.multipart.contentType).startsWith('multipart/form-data'));
  const fd = await new Request('http://internal', {
    method: 'POST', body: seen.input.multipart.body,
    headers: { 'content-type': seen.input.multipart.contentType },
    duplex: 'half'
  }).formData();
  assert.equal(fd.get('prompt'), 'a cat');
  assert.equal(fd.get('width'), '768');
  assert.equal(fd.get('height'), '1024');
  assert.equal(out.json.data[0].mime_type, 'image/png');
});

await at('Workers AI flux-1 keeps plain prompt input (no multipart)', async () => {
  let seen = null;
  const env = { AI: { run: async (model, input) => { seen = input; return { image: 'aGk=' }; } } };
  const out = await callImageProvider({
    env, provider: 'workers_ai_image', model: '@cf/black-forest-labs/flux-1-schnell',
    key: 'binding', prompt: 'a dog', size: '1024x1024'
  });
  assert.equal(out.ok, true);
  assert.equal(seen.prompt, 'a dog');
  assert.equal(seen.multipart, undefined);
});

await at('Workers AI free neuron exhaustion maps to 429 free_daily_quota_exhausted', async () => {
  const env = { AI: { run: async () => { throw new Error('AiError: you have used up your daily free allocation of 10,000 neurons, please upgrade'); } } };
  const out = await callImageProvider({
    env, provider: 'workers_ai_image', model: '@cf/black-forest-labs/flux-2-klein-4b',
    key: 'binding', prompt: 'x', size: '1024x1024'
  });
  assert.equal(out.ok, false);
  assert.equal(out.status, 429);
  assert.equal(out.code, 'free_daily_quota_exhausted');
  assert.match(out.error, /daily free neuron allocation exhausted/);
});

await at('pics group: cheap quality model first, HQ models selectable', async () => {
  const pics = GROUPS.pics.candidates;
  assert.equal(pics[0].provider, 'workers_ai_image');
  assert.equal(pics[0].model, '@cf/black-forest-labs/flux-2-klein-4b');
  for (const id of ['@cf/black-forest-labs/flux-2-klein-9b', '@cf/black-forest-labs/flux-1-schnell', '@cf/black-forest-labs/flux-2-dev', '@cf/leonardo/lucid-origin', '@cf/leonardo/phoenix-1.0']) {
    assert.ok(pics.some(c => c.model === id), id + ' missing');
  }
  const idx = (id) => pics.findIndex(c => c.model === id);
  assert.ok(idx('@cf/black-forest-labs/flux-1-schnell') < idx('@cf/black-forest-labs/flux-2-dev'), 'cheap fallback before expensive');
});

// -------------------------------------- image route quota degradation ------

const { routeImageGeneration } = await import('../src/router.js');

await at('image route: CF free quota -> fallback image carries warning', async () => {
  await st.runServerManagerAction({}, 'clear_cooldowns');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://image.pollinations.ai/')) {
      return { ok: true, status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }), arrayBuffer: async () => new Uint8Array([9, 8, 7]).buffer };
    }
    return { ok: false, status: 404, headers: new Headers(), text: async () => 'not found' };
  };
  try {
    const env = {
      AI: { run: async () => { throw new Error('AiError: you have used up your daily free allocation of 10,000 neurons'); } }
    };
    const out = await routeImageGeneration({ env, ctx: { waitUntil: () => {} }, prompt: 'a lighthouse', model: 'pics', size: '512x512' });
    assert.equal(out.ok, true);
    assert.equal(out.provider, 'pollinations_image');
    assert.ok(out.warnings.includes('workers_ai_free_quota_exhausted'), JSON.stringify(out.warnings));
  } finally { globalThis.fetch = originalFetch; }
});

await at('image route: all providers out of quota -> 429 with code', async () => {
  await st.runServerManagerAction({}, 'clear_cooldowns');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false, status: 402, headers: new Headers({ 'retry-after': '45' }),
    text: async () => 'rate limited'
  });
  try {
    const env = {
      AI: { run: async () => { throw new Error('AiError: you have used up your daily free allocation of 10,000 neurons'); } }
    };
    const out = await routeImageGeneration({ env, ctx: { waitUntil: () => {} }, prompt: 'a lighthouse', model: 'pics', size: '512x512' });
    assert.equal(out.ok, false);
    assert.equal(out.status, 429);
    assert.equal(out.code, 'free_daily_quota_exhausted');
    assert.match(out.error, /free daily neurons/);
  } finally { globalThis.fetch = originalFetch; }
});

// ------------------------------------------- AI Horde free image jobs ------

const {
  hordeParams,
  resolveHordeModel,
  hordeSubmit,
  hordeCheck,
  hordeResult,
  hordeJobCreate,
  hordeJobGet,
  hordeJobDelete,
  isValidJobId,
  isAllowedImageCdnUrl,
  fetchImageAsBase64,
  HORDE_DEFAULT_MODEL,
  HORDE_MODELS
} = await import('../src/horde.js');

t('horde params stay inside the anonymous free budget', () => {
  const p = hordeParams('1024x1024', 4);
  assert.deepEqual([p.width, p.height, p.steps, p.cfg_scale], [1024, 1024, 4, 1]);
  const big = hordeParams('2048x2048', 40);
  assert.ok(big.width * big.height <= 1024 * 1024, `${big.width}x${big.height} too large`);
  assert.equal(big.steps, 8);
  assert.equal(big.width % 8, 0);
  const tall = hordeParams('800x1200', 1);
  assert.ok(tall.width * tall.height <= 1024 * 1024);
  assert.equal(tall.steps, 1);
});

t('horde model resolution keeps known ids and defaults safely', () => {
  assert.equal(resolveHordeModel('aihorde'), HORDE_DEFAULT_MODEL);
  assert.equal(resolveHordeModel(''), HORDE_DEFAULT_MODEL);
  assert.equal(resolveHordeModel('flux.1-schnell fp8 (compact)'), HORDE_MODELS[0]);
  assert.equal(resolveHordeModel('Z-Image-Turbo'), 'Z-Image-Turbo');
  assert.equal(PROVIDER_META.aihorde_image.protocol, 'aihorde-image');
  assert.equal(PROVIDER_META.aihorde_image.keyless, true);
  assert.ok(!GROUPS.pics.candidates.some(c => c.provider === 'aihorde_image'), 'horde must stay out of the auto chain');
});

await at('horde submit: anonymous key, model, clamped params, 202 id', async () => {
  const originalFetch = globalThis.fetch;
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), init };
    return { ok: true, status: 202, text: async () => JSON.stringify({ id: 'abc-123', kudos: 10, wait_time: 900, queue_position: 400 }) };
  };
  try {
    const out = await hordeSubmit({ prompt: 'a red apple', size: '2048x2048', steps: 30 });
    assert.equal(out.ok, true);
    assert.equal(out.id, 'abc-123');
    assert.equal(out.waitTime, 900);
    assert.equal(captured.url, 'https://aihorde.net/api/v2/generate/async');
    assert.equal(captured.init.headers.apikey, '0000000000');
    const body = JSON.parse(captured.init.body);
    assert.equal(body.models[0], HORDE_DEFAULT_MODEL);
    assert.equal(body.params.steps, 8);
    assert.ok(body.params.width * body.params.height <= 1024 * 1024);
    assert.equal(body.r2, false);
  } finally { globalThis.fetch = originalFetch; }
});

await at('horde submit: kudos gate maps to 402 horde_kudos_required', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false, status: 403,
    text: async () => JSON.stringify({ message: 'This request requires 58.92 kudos to fulfil.', rc: 'KudosUpfront' })
  });
  try {
    const out = await hordeSubmit({ prompt: 'x', size: '1024x1024', steps: 20 });
    assert.equal(out.ok, false);
    assert.equal(out.status, 402);
    assert.equal(out.code, 'horde_kudos_required');
    assert.match(out.error, /max 8/);
  } finally { globalThis.fetch = originalFetch; }
});

await at('horde check + result parse queued and finished jobs', async () => {
  const originalFetch = globalThis.fetch;
  let mode = 'queued';
  let served = 'url';
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/generate/check/')) {
      const body = mode === 'queued'
        ? { done: false, wait_time: 300, queue_position: 42, processing: 0 }
        : { done: true, wait_time: 0, queue_position: 0, processing: 0 };
      return { ok: true, status: 200, text: async () => JSON.stringify(body) };
    }
    if (u.startsWith('https://cdn.example/')) {
      return { ok: true, status: 200, headers: new Headers({ 'content-type': 'image/webp' }), arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer };
    }
    const img = served === 'url' ? 'https://cdn.example/a.webp?X-Amz-Signature=abc' : 'aGVsbG8=';
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({ generations: [{ img, model: 'Flux.1-Schnell fp8 (Compact)', seed: '123', worker_name: 'w1' }] })
    };
  };
  try {
    const queued = await hordeCheck('id-1');
    assert.equal(queued.done, false);
    assert.equal(queued.queuePosition, 42);
    mode = 'done';
    const done = await hordeCheck('id-1');
    assert.equal(done.done, true);
    // Horde returns a presigned URL even with r2:false -> must be inlined.
    const res = await hordeResult('id-1');
    assert.equal(res.ok, true);
    assert.equal(res.b64, 'AQIDBA==');
    assert.equal(res.mime, 'image/webp');
    assert.equal(res.seed, '123');
    served = 'b64';
    const inline = await hordeResult('id-1');
    assert.equal(inline.b64, 'aGVsbG8=');
  } finally { globalThis.fetch = originalFetch; }
});

await at('horde job KV store: create/get/delete + id validation', async () => {
  const store = new Map();
  const env = {
    GATEWAY_KV: {
      put: async (k, v) => { store.set(k, v); },
      get: async (k) => { const v = store.get(k); return v ? JSON.parse(v) : null; },
      delete: async (k) => { store.delete(k); }
    }
  };
  const id = await hordeJobCreate(env, { hordeId: 'h-1', prompt: 'p', model: HORDE_DEFAULT_MODEL, width: 1024, height: 1024, steps: 4 });
  assert.ok(isValidJobId(id));
  assert.equal(store.size, 1);
  const job = await hordeJobGet(env, id);
  assert.equal(job.hordeId, 'h-1');
  assert.equal(await hordeJobGet(env, '../etc/passwd'), null);
  assert.equal(await hordeJobGet({}, id), null);
  assert.equal(await hordeJobCreate({}, { prompt: 'p' }), false);
  await hordeJobDelete(env, id);
  assert.equal(store.size, 0);
  assert.equal(await hordeJobGet(env, id), null);
});

await at('horde CDN fetch stays locked to R2 storage hosts', async () => {
  assert.equal(isAllowedImageCdnUrl('https://abc123.r2.cloudflarestorage.com/bucket/a.webp?X-Amz-Signature=x'), true);
  assert.equal(isAllowedImageCdnUrl('https://r2.cloudflarestorage.com/a.png'), true);
  assert.equal(isAllowedImageCdnUrl('http://abc123.r2.cloudflarestorage.com/a.png'), false, 'https only');
  assert.equal(isAllowedImageCdnUrl('https://evil.test/a.png'), false, 'unlisted host');
  assert.equal(isAllowedImageCdnUrl('https://r2.cloudflarestorage.com.evil.test/a.png'), false, 'suffix trick');
  assert.equal(isAllowedImageCdnUrl('https://user:pass@abc.r2.cloudflarestorage.com/a.png'), false, 'no credentials');
  assert.equal(isAllowedImageCdnUrl('not a url'), false);

  const originalFetch = globalThis.fetch;
  let seen = null;
  globalThis.fetch = async (url, init) => {
    seen = { url: String(url), redirect: init?.redirect };
    return { ok: true, status: 200, headers: new Headers({ 'content-type': 'image/webp', 'content-length': '4' }), arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer };
  };
  try {
    const out = await fetchImageAsBase64('https://abc.r2.cloudflarestorage.com/a.webp');
    assert.equal(out.ok, true);
    assert.equal(out.b64, 'AQIDBA==');
    assert.equal(out.mime, 'image/webp');
    assert.equal(seen.redirect, 'manual', 'redirects never followed');

    globalThis.fetch = async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html' }), arrayBuffer: async () => new ArrayBuffer(2) });
    const notImage = await fetchImageAsBase64('https://abc.r2.cloudflarestorage.com/a.html');
    assert.equal(notImage.ok, false);
    assert.equal(notImage.status, 415);
  } finally { globalThis.fetch = originalFetch; }
});

console.log('--- TTS: Gemini voices + WAV/PCM handling ---');
const { callTTSProvider } = await import('../src/providers.js');
const wavB64 = Buffer.from('RIFF' + '\0'.repeat(40)).toString('base64');
await at('gemini tts returns WAV bytes and maps the app voice name', async () => {
  const originalFetch = globalThis.fetch;
  let body = null;
  let url = '';
  globalThis.fetch = async (u, init) => {
    url = String(u);
    body = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: wavB64 } }] } }] })
    };
  };
  try {
    const out = await callTTSProvider({ env: {}, provider: 'gemini_tts', model: 'gemini-3.8-flash-tts', key: 'k', input: 'hello', voice: 'autumn' });
    assert.equal(out.ok, true);
    assert.equal(out.contentType, 'audio/wav');
    assert.equal(Buffer.from(out.body).subarray(0, 4).toString(), 'RIFF');
    assert.match(url, /models\/gemini-3\.8-flash-tts:generateContent\?key=k/);
    assert.equal(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Kore');
    assert.deepEqual(body.generationConfig.responseModalities, ['AUDIO']);
  } finally { globalThis.fetch = originalFetch; }
});
await at('gemini tts wraps raw PCM in a WAV header at its sample rate', async () => {
  const originalFetch = globalThis.fetch;
  const pcm = Buffer.alloc(480, 7);
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.toString('base64') } }] } }] })
  });
  try {
    const out = await callTTSProvider({ env: {}, provider: 'gemini_tts', model: 'gemini-2.5-flash-preview-tts', key: 'k', input: 'hello', voice: 'daniel' });
    assert.equal(out.ok, true);
    const buf = Buffer.from(out.body);
    assert.equal(buf.subarray(0, 4).toString(), 'RIFF');
    assert.equal(buf.subarray(8, 12).toString(), 'WAVE');
    assert.equal(buf.readUInt32LE(24), 24000);
    assert.equal(buf.length, 44 + pcm.length);
    assert.equal(buf.readUInt32LE(40), pcm.length);
  } finally { globalThis.fetch = originalFetch; }
});
await at('gemini tts reports provider errors instead of empty audio', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 429,
    text: async () => '{"error":{"code":429}}'
  });
  try {
    const out = await callTTSProvider({ env: {}, provider: 'gemini_tts', model: 'gemini-3.8-flash-tts', key: 'k', input: 'hello' });
    assert.equal(out.ok, false);
    assert.equal(out.status, 429);
  } finally { globalThis.fetch = originalFetch; }
});

console.log('--- output token limit normalization (max_completion_tokens / Workers AI) ---');
const { callChatProvider, resolveMaxTokens, sanitizeOpenAIPayload } = await import('../src/providers.js');
t('resolveMaxTokens reads max_tokens, max_completion_tokens, and max_output_tokens', () => {
  assert.equal(resolveMaxTokens({ max_tokens: 2048 }), 2048);
  assert.equal(resolveMaxTokens({ max_completion_tokens: 8192 }), 8192);
  assert.equal(resolveMaxTokens({ max_output_tokens: 4096 }), 4096);
  assert.equal(resolveMaxTokens({}), undefined);
});
t('applyQuotaSaver promotes max_completion_tokens into max_tokens', () => {
  const res = applyQuotaSaver(
    { model: 'coding', messages: [{ role: 'user', content: 'hi' }], max_completion_tokens: 8192, tools: [{ type: 'function', function: { name: 'read', parameters: {} } }] },
    'coding',
    { estimatedTokens: 14000, hasTools: true, isLightweight: false },
    8192
  );
  assert.equal(res.payload.max_tokens, 8192);
});
t('sanitizeOpenAIPayload forwards max_completion_tokens as max_tokens', () => {
  const out = sanitizeOpenAIPayload(
    { messages: [{ role: 'user', content: 'hi' }], max_completion_tokens: 6000 },
    'test-model',
    { supportsTools: true }
  );
  assert.equal(out.max_tokens, 6000);
});
await at('workers_ai receives explicit max_tokens when client sends max_completion_tokens or omits it', async () => {
  const seen = [];
  const fakeEnv = {
    AI: {
      run: async (_model, input) => {
        seen.push(input.max_tokens);
        return { response: 'ok' };
      }
    }
  };
  await callChatProvider({
    env: fakeEnv,
    provider: 'workers_ai',
    model: '@cf/openai/gpt-oss-120b',
    key: 'binding',
    payload: { messages: [{ role: 'user', content: 'hi' }], max_completion_tokens: 8192 }
  });
  await callChatProvider({
    env: fakeEnv,
    provider: 'workers_ai',
    model: '@cf/openai/gpt-oss-120b',
    key: 'binding',
    payload: { messages: [{ role: 'user', content: 'hi' }] }
  });
  assert.deepEqual(seen, [8192, 4096]);
});

console.log('--- coding agent protocol compatibility (OpenCode / Claude Code / Codex) ---');
const {
  anthropicToOpenAI,
  openAIStreamToAnthropicStream,
  responsesToOpenAI,
  openAIStreamToResponsesStream
} = await import('../src/anthropic.js');
t('sanitizeOpenAIPayload normalizes input_text/output_text content parts', () => {
  const out = sanitizeOpenAIPayload(
    { messages: [{ role: 'user', content: [{ type: 'input_text', text: 'hello' }] }] },
    'test-model',
    { supportsTools: true }
  );
  assert.equal(out.messages[0].content, 'hello');
});
t('anthropicToOpenAI maps thinking budget, metadata.user_id, and error tool_result', () => {
  const req = anthropicToOpenAI({
    model: 'claude-sonnet-4-5',
    thinking: { type: 'enabled', budget_tokens: 4096 },
    metadata: { user_id: 'sess-cc-1' },
    messages: [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_1', name: 'bash', input: { cmd: 'ls' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: '', is_error: true }] }
    ]
  });
  assert.equal(req.reasoning_effort, 'medium');
  assert.equal(req.user, 'sess-cc-1');
  assert.equal(req.messages[1].role, 'tool');
  assert.equal(req.messages[1].content, '[Tool error]');
});
t('responsesToOpenAI skips reasoning items and extracts array tool output + prompt_cache_key', () => {
  const req = responsesToOpenAI({
    model: 'auto',
    prompt_cache_key: 'codex-sess-1',
    input: [
      { type: 'reasoning', summary: [] },
      { type: 'function_call', call_id: 'fc_1', name: 'read', arguments: '{"path":"a.js"}' },
      { type: 'function_call_output', call_id: 'fc_1', output: [{ type: 'input_text', text: 'file body' }] }
    ]
  });
  assert.equal(req.prompt_cache_key, 'codex-sess-1');
  assert.equal(req.messages.length, 2);
  assert.equal(req.messages[0].role, 'assistant');
  assert.equal(req.messages[1].role, 'tool');
  assert.equal(req.messages[1].content, 'file body');
});
await at('openAIStreamToResponsesStream avoids output_index collisions and propagates length', async () => {
  const enc = new TextEncoder();
  const src = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"read","arguments":"{}"}}]}}]}\n\n'));
      c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"content":"done"},"finish_reason":"length"}]}\n\n'));
      c.enqueue(enc.encode('data: [DONE]\n\n'));
      c.close();
    }
  });
  const out = await new Response(openAIStreamToResponsesStream(src, 'auto')).text();
  const events = out.split('\n\n').filter(Boolean).map(block => {
    const lines = block.split('\n');
    return { event: lines[0].slice(7), data: JSON.parse(lines[1].slice(6)) };
  });
  const added = events.filter(e => e.event === 'response.output_item.added');
  assert.deepEqual(added.map(e => e.data.output_index), [0, 1]);
  const inc = events.find(e => e.event === 'response.incomplete');
  assert.ok(inc, 'expected response.incomplete on finish_reason=length');
  assert.equal(inc.data.response.status, 'incomplete');
  assert.equal(inc.data.response.output.map(o => o.type).join(','), 'function_call,message');
});
await at('openAIStreamToAnthropicStream splits sequential tool calls sharing index 0 with new id', async () => {
  const enc = new TextEncoder();
  const src = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"read","arguments":"{}"}}]}}]}\n\n'));
      c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c2","function":{"name":"bash","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n'));
      c.enqueue(enc.encode('data: [DONE]\n\n'));
      c.close();
    }
  });
  const out = await new Response(openAIStreamToAnthropicStream(src, 'claude-sonnet-4-5')).text();
  const starts = out.split('\n\n').filter(b => b.includes('event: content_block_start'));
  assert.equal(starts.length, 2);
});

console.log('--- R5/R6/R7/R8/R9/R10 + tool compression upgrades ---');
const { selectEffectiveTools } = await import('../src/providers.js');
const {
  saveAgentCheckpoint,
  getAgentCheckpoints,
  rewindAgentCheckpoints,
  createAgentJob,
  getAgentJob,
  updateAgentJob,
  cancelAgentJob,
  listAgentJobs,
  saveArtifact,
  getArtifact,
  deleteArtifact,
  renderArtifactViewerHTML
} = await import('../src/jobs.js');
const { DEFAULT_PIPELINES, runSubagentTask } = await import('../src/agent.js');
const { buildRepoMap, extractFileOutline } = await import('../src/repomap.js');

t('selectEffectiveTools caps huge MCP toolsets to 64 while keeping core coding tools', () => {
  const many = [
    { type: 'function', function: { name: 'read', description: 'read file', parameters: { type: 'object', properties: {} } } },
    { type: 'function', function: { name: 'bash', description: 'run bash', parameters: { type: 'object', properties: {} } } },
    ...Array.from({ length: 120 }, (_, i) => ({
      type: 'function',
      function: { name: `mcp_cf_tool_${i}`, description: `MCP ${i}`, parameters: { type: 'object', properties: {} } }
    }))
  ];
  const picked = selectEffectiveTools(many, [{ role: 'user', content: 'read app.js using mcp_cf_tool_99' }], {}, 64);
  assert.equal(picked.length, 64);
  const names = new Set(picked.map(x => x.function.name));
  assert.ok(names.has('read') && names.has('bash') && names.has('mcp_cf_tool_99'));
});

await at('R6 checkpoints save, list, and rewind cleanly with KV', async () => {
  const kvStore = new Map();
  const fakeEnv = {
    GATEWAY_KV: {
      get: async (k) => (kvStore.has(k) ? JSON.parse(kvStore.get(k)) : null),
      put: async (k, v) => { kvStore.set(k, v); }
    }
  };
  await saveAgentCheckpoint(fakeEnv, 'sess_r6', { step: 1, messages: [{ role: 'user', content: 'hi' }], toolTrace: [{ step: 1, tool: 'websearch' }] });
  await saveAgentCheckpoint(fakeEnv, 'sess_r6', { step: 2, messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'step2' }], toolTrace: [{ step: 1 }, { step: 2 }] });
  const list = await getAgentCheckpoints(fakeEnv, 'sess_r6');
  assert.equal(list.length, 2);
  const rewound = await rewindAgentCheckpoints(fakeEnv, 'sess_r6', 1);
  assert.equal(rewound.step, 1);
  assert.equal((await getAgentCheckpoints(fakeEnv, 'sess_r6')).length, 1);
});

await at('R5 background agent jobs transition queued -> running -> cancelled', async () => {
  const kvStore = new Map();
  const fakeEnv = {
    GATEWAY_KV: {
      get: async (k) => (kvStore.has(k) ? JSON.parse(kvStore.get(k)) : null),
      put: async (k, v) => { kvStore.set(k, v); }
    }
  };
  const job = await createAgentJob(fakeEnv, { kind: 'agent', group: 'coding' });
  assert.equal(job.status, 'queued');
  await updateAgentJob(fakeEnv, job.id, { status: 'running' });
  const cancelled = await cancelAgentJob(fakeEnv, job.id);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal((await getAgentJob(fakeEnv, job.id)).status, 'cancelled');
  assert.ok((await listAgentJobs(fakeEnv, 10)).some(j => j.id === job.id));
});

await at('R8 spec pipelines registered & R9 subagent enforces depth guard', async () => {
  assert.ok(DEFAULT_PIPELINES['kiro-spec']);
  assert.ok(DEFAULT_PIPELINES['bugfix-spec']);
  await assert.rejects(
    () => runSubagentTask({ env: {}, task: 'nested', depth: 2 }),
    /recursion depth limit/i
  );
});

t('R10 buildRepoMap extracts symbols across languages, scrubs secrets, and caches', () => {
  const jsCode = 'const gh = "' + 'ghp_' + '12345678901234567890123456";\nexport async function handleReq(a) {}\nclass Router {}';
  const pyCode = 'class Worker:\n  pass\ndef run_task(x):\n  return x';
  const res = buildRepoMap([
    { path: 'src/app.ts', content: jsCode },
    { path: 'jobs/main.py', content: pyCode }
  ]);
  assert.equal(res.fileCount, 2);
  assert.ok(res.symbolCount >= 4);
  assert.equal(res.outlines[0].redacted, 1);
  const second = extractFileOutline('src/app.ts', jsCode);
  assert.equal(second.cached, true);
});

await at('R7 artifacts persist, render sandboxed iframe, and delete cleanly', async () => {
  const kvStore = new Map();
  const fakeEnv = {
    GATEWAY_KV: {
      get: async (k) => (kvStore.has(k) ? JSON.parse(kvStore.get(k)) : null),
      put: async (k, v) => { kvStore.set(k, v); },
      delete: async (k) => { kvStore.delete(k); }
    }
  };
  const art = await saveArtifact(fakeEnv, { title: 'Demo App', kind: 'html', content: '<h1>Hello</h1>' });
  assert.ok((await getArtifact(fakeEnv, art.id)).content.includes('<h1>Hello</h1>'));
  const html = renderArtifactViewerHTML(art);
  assert.ok(html.includes('sandbox="allow-scripts"'));
  assert.equal(await deleteArtifact(fakeEnv, art.id), true);
  assert.equal(await getArtifact(fakeEnv, art.id), null);
});

console.log('--- Quota Autopilot: Tracks 1-5 (Auto-Swap, Warm-Baton, Recommend, Adaptive Runway, Stream Shield) ---');
const {
  MODEL_ALIASES: GW_ALIASES
} = await import('../src/config.js');
const {
  getProviderHeadroomScore,
  getGroupRunwayStatus,
  noteProviderDispatched,
  getProviderRecentDispatchCount,
  applyQuotaSaver: applyQS
} = await import('../src/quota.js');
const {
  resolveCandidates: resolveCands,
  recommendBestModel,
  withStreamContinuationShield,
  routeChatCompletion
} = await import('../src/router.js');

t('Virtual alias gateway-coder maps cleanly to coding group', () => {
  assert.equal(GW_ALIASES['gateway-coder'], 'coding');
  assert.equal(GW_ALIASES['gateway-fast'], 'text');
  const resolved = resolveCands('gateway-coder');
  assert.equal(resolved.group, 'coding');
  assert.ok(resolved.candidates.length > 0);
});

t('Warm-Baton headroom & dispatch counter track load cleanly', () => {
  noteProviderDispatched('groq');
  assert.ok(getProviderRecentDispatchCount('groq') >= 1);
  const hs = getProviderHeadroomScore('groq');
  assert.ok(hs > 0 && hs <= 1);
});

await at('Track 1: Pinned exhausted model auto-swaps unless _strictModel=true', async () => {
  await clearAllQuotaCooldowns({});
  recordQuotaExhaustion({}, {
    provider: 'groq',
    model: 'qwen/qwen3.8-27b',
    scope: 'daily',
    resetAt: Date.now() + 600_000,
    reason: 'daily_test_exhausted'
  });

  const envWithStrictNoKeys = { GATEWAY_KV: null };
  const strictRes = await routeChatCompletion({
    env: envWithStrictNoKeys,
    payload: {
      model: 'groq:qwen/qwen3.8-27b',
      messages: [{ role: 'user', content: 'hi' }],
      _strictModel: true
    }
  });
  assert.equal(strictRes.ok, false);
  assert.equal(strictRes.status, 429);
  assert.equal(strictRes.code, 'MODEL_QUOTA_EXHAUSTED');

  const rec = recommendBestModel({ GROQ_KEYS: '["k1"]', GEMINI_KEYS: '["k2"]' }, { group: 'coding', hasTools: true });
  assert.equal(rec.ok, true);
  assert.ok(rec.parked.some(p => p.id === 'groq:qwen/qwen3.8-27b'));
  assert.ok(rec.recommended && rec.recommended.id !== 'groq:qwen/qwen3.8-27b');

  // Now verify non-strict auto-swap bypasses the exhausted pinned model and succeeds via fallback
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    id: 'chatcmpl-swap',
    choices: [{ index: 0, message: { role: 'assistant', content: 'SWAPPED_OK' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 }
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    const swapRes = await routeChatCompletion({
      env: { GATEWAY_KV: null, GROQ_KEYS: '["k1"]', NVIDIA_KEYS: '["k2"]', GEMINI_KEYS: '["k3"]' },
      payload: {
        model: 'groq:qwen/qwen3.8-27b',
        messages: [{ role: 'user', content: 'hi' }]
      }
    });
    assert.equal(swapRes.ok, true);
    assert.ok(swapRes.swappedFrom && swapRes.swappedFrom.provider === 'groq');
    assert.notEqual(`${swapRes.provider}:${swapRes.model}`, 'groq:qwen/qwen3.8-27b');
  } finally {
    globalThis.fetch = origFetch;
  }
  await clearAllQuotaCooldowns({});
});

await at('Track 5: applyQuotaSaver tightens compaction under critical runway', async () => {
  await clearAllQuotaCooldowns({});
  for (let i = 0; i < 8; i++) {
    recordQuotaExhaustion({}, {
      provider: 'groq',
      model: `test-park-${i}`,
      scope: 'daily',
      resetAt: Date.now() + 600_000,
      reason: 'test_critical'
    });
  }
  const runway = getGroupRunwayStatus();
  assert.equal(runway.mode, 'critical');
  const bigToolContent = 'x'.repeat(2500);
  const res = applyQS({
    messages: [
      { role: 'system', content: 'sys' },
      { role: 'tool', content: bigToolContent, name: 'read', tool_call_id: '1' },
      ...Array.from({ length: 8 }, (_, i) => ({ role: 'user', content: `turn ${i} ` + 'y'.repeat(4500) }))
    ],
    tools: Array.from({ length: 45 }, (_, i) => ({ type: 'function', function: { name: `tool_${i}` } }))
  }, 'coding', { hasTools: true, estimatedTokens: 11000 }, 8192, { adaptiveRunway: true });
  assert.equal(res.runwayMode, 'critical');
  assert.equal(res.adaptiveToolCap, 24);
  assert.equal(res.compacted, true);
  await clearAllQuotaCooldowns({});
});

await at('Track 5: withStreamContinuationShield stitches length cutoff and premature EOF', async () => {
  const enc = new TextEncoder();
  const initialStream = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"content":"First part ends with overlap"}}]}\n\n'));
      c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"content":""},"finish_reason":"length"}]}\n\n'));
      c.enqueue(enc.encode('data: [DONE]\n\n'));
      c.close();
    }
  });
  let calls = 0;
  const shielded = withStreamContinuationShield(initialStream, {
    payload: { model: 'coding', messages: [{ role: 'user', content: 'write code' }], stream: true },
    candidates: [{ provider: 'groq', model: 'm1' }, { provider: 'gemini', model: 'm2' }],
    initialProvider: 'groq',
    initialModel: 'm1',
    deadlineAt: Date.now() + 15000,
    continuationCaller: async () => {
      calls += 1;
      const contStream = new ReadableStream({
        start(c) {
          c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"content":"with overlap and finishes cleanly!"}}]}\n\n'));
          c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n'));
          c.enqueue(enc.encode('data: [DONE]\n\n'));
          c.close();
        }
      });
      return contStream.getReader();
    }
  });
  const txt = await new Response(shielded).text();
  assert.equal(calls, 1);
  assert.ok(txt.includes('First part ends with overlap'));
  assert.ok(txt.includes(' and finishes cleanly!'));
  assert.equal((txt.match(/\[DONE\]/g) || []).length, 1);
});

console.log('--- Cross-Platform Local KV & DotEnv Helpers ---');
const { createLocalKV } = await import('./local-kv.mjs');
const { loadDotEnvFile, loadSecrets, resolveTmpDir } = await import('./env-helper.mjs');

await at('resolveTmpDir falls back to PREFIX/tmp cleanly when TMPDIR is unset (Termux safe)', async () => {
  const fsMod = await import('node:fs');
  const osMod = await import('node:os');
  const pathMod = await import('node:path');
  const fakePrefix = fsMod.mkdtempSync(pathMod.join(resolveTmpDir(), 'sg-prefix-'));
  const prevTmpdir = process.env.TMPDIR;
  const prevTemp = process.env.TEMP;
  const prevTmp = process.env.TMP;
  const prevPrefix = process.env.PREFIX;
  try {
    delete process.env.TMPDIR;
    delete process.env.TEMP;
    delete process.env.TMP;
    process.env.PREFIX = fakePrefix;
    const resolved = resolveTmpDir();
    assert.equal(resolved, pathMod.join(fakePrefix, 'tmp'));
    assert.equal(fsMod.existsSync(resolved), true);
  } finally {
    if (prevTmpdir !== undefined) process.env.TMPDIR = prevTmpdir; else delete process.env.TMPDIR;
    if (prevTemp !== undefined) process.env.TEMP = prevTemp; else delete process.env.TEMP;
    if (prevTmp !== undefined) process.env.TMP = prevTmp; else delete process.env.TMP;
    if (prevPrefix !== undefined) process.env.PREFIX = prevPrefix; else delete process.env.PREFIX;
    fsMod.rmSync(fakePrefix, { recursive: true, force: true });
  }
});

await at('createLocalKV supports put/get/list/delete, TTL expiry, and disk round-trip', async () => {
  const fsMod = await import('node:fs');
  const osMod = await import('node:os');
  const pathMod = await import('node:path');
  const tmpDir = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'sg-kv-test-'));
  try {
    const kv1 = createLocalKV(tmpDir);
    await kv1.put('cfg:alpha', JSON.stringify({ ok: true }));
    await kv1.put('cfg:temp', 'bye', { expirationTtl: -1 });
    assert.deepEqual(await kv1.get('cfg:alpha', 'json'), { ok: true });
    assert.equal(await kv1.get('cfg:temp', 'text'), null);
    const listed = await kv1.list({ prefix: 'cfg:' });
    assert.equal(listed.keys.length, 1);
    assert.equal(listed.keys[0].name, 'cfg:alpha');
    kv1.flushSync();

    const kv2 = createLocalKV(tmpDir);
    assert.deepEqual(await kv2.get('cfg:alpha', 'json'), { ok: true });
    await kv2.delete('cfg:alpha');
    kv2.flushSync();

    const kv3 = createLocalKV(tmpDir);
    assert.equal(await kv3.get('cfg:alpha', 'text'), null);
  } finally {
    fsMod.rmSync(tmpDir, { recursive: true, force: true });
  }
});

await at('loadDotEnvFile and loadSecrets work standalone with .env (no .secrets.local.json required)', async () => {
  const fsMod = await import('node:fs');
  const osMod = await import('node:os');
  const pathMod = await import('node:path');
  const tmpRoot = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'sg-env-test-'));
  try {
    const envFile = pathMod.join(tmpRoot, '.env');
    fsMod.writeFileSync(envFile, 'GATEWAY_TOKEN=gw_dotenv_test_99\nGROQ_KEYS="k_one,k_two" # inline comment\nCF_ACCOUNT_ID=acc123\n', 'utf8');
    const parsed = loadDotEnvFile(envFile);
    assert.equal(parsed.GATEWAY_TOKEN, 'gw_dotenv_test_99');
    assert.equal(parsed.GROQ_KEYS, 'k_one,k_two');

    const prevToken = process.env.GATEWAY_TOKEN;
    delete process.env.GATEWAY_TOKEN;
    try {
      const secrets = loadSecrets({ rootDir: tmpRoot, dataDir: pathMod.join(tmpRoot, '.data') });
      assert.equal(secrets.gatewayToken, 'gw_dotenv_test_99');
      assert.deepEqual(secrets.providers.groq, ['k_one', 'k_two']);
      assert.equal(secrets.cloudflare.accountId, 'acc123');
    } finally {
      if (prevToken !== undefined) process.env.GATEWAY_TOKEN = prevToken;
    }
  } finally {
    fsMod.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

const { selectToolsForProvider } = await import('../src/providers.js');
const { fitPayloadToContext } = await import('../src/quota.js');
const { analyzeRequestIntent } = await import('../src/router.js');

t('3200-tool MCP payload stays within 128k intent budget and avoids dropping turns', () => {
  const megaTools = [
    { type: 'function', function: { name: 'read', description: 'Read file', parameters: { type: 'object', properties: { path: { type: 'string' } } } } },
    { type: 'function', function: { name: 'bash', description: 'Run bash', parameters: { type: 'object', properties: { command: { type: 'string' } } } } },
    ...Array.from({ length: 3200 }, (_, i) => ({
      type: 'function',
      function: {
        name: `mcp_cloudflare_tool_${i}`,
        description: 'Cloudflare MCP endpoint for managing Workers, KV, D1, and R2 resources.',
        parameters: { type: 'object', properties: { account_id: { type: 'string' } } }
      }
    }))
  ];
  const messages = [
    { role: 'system', content: 'You are OpenCode.' },
    ...Array.from({ length: 12 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: `Turn ${i}` })),
    { role: 'user', content: 'continue' }
  ];
  const payload = { model: 'auto', messages, tools: megaTools };
  const intent = analyzeRequestIntent(payload, 'auto');
  assert.ok(intent.estimatedTokens < 40000, `Expected capped tool estimate < 40k, got ${intent.estimatedTokens}`);
  const fitted = fitPayloadToContext(payload, 128000, { keepTail: 10, maxTools: 128 });
  assert.equal(fitted.messages.length, messages.length);
  assert.ok(!fitted._contextFitted);
  const picked = selectToolsForProvider(megaTools, messages, 64);
  assert.equal(picked.length, 64);
  const names = new Set(picked.map(t => t.function.name));
  assert.ok(names.has('read') && names.has('bash'));
});

await at('withStreamContinuationShield guarantees finish_reason before [DONE] on premature drop or failed length continuation', async () => {
  const enc = new TextEncoder();
  const dropStream = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"reasoning":"thinking..."}}]}\n\n'));
      c.close();
    }
  });
  const shieldedDrop = withStreamContinuationShield(dropStream, {
    payload: { model: 'auto', messages: [{ role: 'user', content: 'hi' }], stream: true },
    candidates: [],
    deadlineAt: Date.now() - 1000
  });
  const dropTxt = await new Response(shieldedDrop).text();
  assert.ok(dropTxt.includes('"finish_reason":"stop"'), `Expected finish_reason:stop in ${dropTxt}`);
  assert.ok(dropTxt.includes('data: [DONE]'));

  const lenStream = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"content":"Some long partial answer over twenty chars"}}]}\n\n'));
      c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{},"finish_reason":"length"}]}\n\n'));
      c.enqueue(enc.encode('data: [DONE]\n\n'));
      c.close();
    }
  });
  const shieldedLen = withStreamContinuationShield(lenStream, {
    payload: { model: 'auto', messages: [{ role: 'user', content: 'hi' }], stream: true },
    candidates: [{ provider: 'groq', model: 'm1' }],
    deadlineAt: Date.now() + 15000,
    continuationCaller: async () => null
  });
  const lenTxt = await new Response(shieldedLen).text();
  assert.ok(lenTxt.includes('"finish_reason":"length"'), `Expected finish_reason:length fallback in ${lenTxt}`);
  assert.ok(lenTxt.includes('data: [DONE]'));
});

await at('openAIStreamToResponsesStream emits sequence_number and falls back to reasoning when content is empty', async () => {
  const { openAIStreamToResponsesStream } = await import('../src/anthropic.js');
  const enc = new TextEncoder();
  const oaiStream = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"reasoning":"Hello from reasoning"}}]}\n\n'));
      c.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n'));
      c.enqueue(enc.encode('data: [DONE]\n\n'));
      c.close();
    }
  });
  const respText = await new Response(openAIStreamToResponsesStream(oaiStream, 'auto')).text();
  assert.ok(respText.includes('"sequence_number":0'));
  assert.ok(respText.includes('event: response.output_text.delta'));
  assert.ok(respText.includes('Hello from reasoning'));
  assert.ok(respText.includes('event: response.completed'));
});

console.log('--- parking system upgrades: model vs account isolation & canary backoff ---');

await at('Parking: classifyQuotaExhaustion separates account-level (402/billing) from model-level (429 daily)', async () => {
  const qMod = await import('../src/quota.js');
  const acct = qMod.classifyQuotaExhaustion({ status: 402, error: 'Insufficient balance / credits depleted' });
  assert.equal(acct.granularity, 'account');
  assert.equal(acct.scope, 'monthly');

  const modDaily = qMod.classifyQuotaExhaustion({ status: 429, error: 'Resource exhausted: daily quota exceeded for model gemini-2.5-flash' });
  assert.equal(modDaily.granularity, 'model');
  assert.equal(modDaily.scope, 'daily');
});

await at('Parking: multi-key provider keeps healthy siblings active when 1 key returns 401/402', async () => {
  const stMod = await import('../src/state.js');
  const multiEnv = { GATEWAY_KV: null, GROQ_KEYS: '["k0-bad","k1-good"]' };
  const initialKeys = stMod.pickAvailableKeys(multiEnv, 'groq');
  assert.equal(initialKeys.length, 2);

  stMod.markKeyResult('groq', 0, { ok: false, status: 402, error: 'no credits', latencyMs: 40, env: multiEnv });
  assert.notEqual(stMod.getProviderSubscriptionStatus('groq')?.status, 'unsubscribed', '1 dead key must not unsub whole multi-key provider');
  const afterOneBad = stMod.pickAvailableKeys(multiEnv, 'groq');
  assert.equal(afterOneBad.length, 1);
  assert.equal(afterOneBad[0].index, 1);

  stMod.markKeyResult('groq', 1, { ok: false, status: 401, error: 'bad key', latencyMs: 40, env: multiEnv });
  assert.equal(stMod.getProviderSubscriptionStatus('groq')?.status, 'unsubscribed', 'all keys dead -> unsubscribed');

  // Recover via key 1 ok
  stMod.markKeyResult('groq', 1, { ok: true, status: 200, latencyMs: 25, env: multiEnv });
  assert.equal(stMod.getProviderSubscriptionStatus('groq')?.status, 'active');
  // Also clear key 0 cooldown so later tests start clean
  stMod.markKeyResult('groq', 0, { ok: true, status: 200, latencyMs: 25, env: multiEnv });
});

await at('Parking: model-scoped 429 fails over across sibling keys and does not lock out other models', async () => {
  const qMod = await import('../src/quota.js');
  const stMod = await import('../src/state.js');
  await qMod.clearAllQuotaCooldowns({});
  await qMod.clearProviderKeyRests({}, 'gemini');
  const envMulti = { GATEWAY_KV: null, GEMINI_KEYS: '["gem-k0","gem-k1"]' };

  const origFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url, init) => {
    calls++;
    const apiKey = new URL(url).searchParams.get('key') || init?.headers?.['x-goog-api-key'] || '';
    if (calls === 1) {
      return new Response(JSON.stringify({
        error: { message: 'Quota exceeded for quota metric requests per day on gemini-2.5-flash', status: 'RESOURCE_EXHAUSTED' }
      }), { status: 429, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: `OK_FROM_${apiKey}` }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 }
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const res = await routeChatCompletion({
      env: envMulti,
      payload: {
        model: 'gemini:gemini-2.5-flash',
        messages: [{ role: 'user', content: 'hi' }],
        _strictModel: true
      }
    });
    assert.equal(res.ok, true, `Expected sibling key failover success, got ${res.status} ${res.error}`);
    assert.equal(qMod.getQuotaCooldown('gemini', 'gemini-2.5-flash'), null, 'Healthy sibling key succeeded -> model must NOT be parked globally');
    assert.equal(qMod.getRestingProviderSlots().filter(r => r.provider === 'gemini').length, 0, 'Model-level 429 must NOT rest whole key slot');
    // Verify unrelated model still has both keys unblocked
    assert.equal(stMod.pickAvailableKeys(envMulti, 'gemini', { model: 'gemini-2.5-flash-lite' }).length, 2);
  } finally {
    globalThis.fetch = origFetch;
    await qMod.clearAllQuotaCooldowns({});
    await qMod.clearProviderKeyRests({}, 'gemini');
    qMod.clearModelSlotRest('gemini', 'gemini-2.5-flash');
  }
});

await at('Parking: Track 1 detects rested provider keys and auto-swaps unless _strictModel=true', async () => {
  const qMod = await import('../src/quota.js');
  await qMod.clearAllQuotaCooldowns({});
  await qMod.clearProviderKeyRests({}, null);
  const env = { GATEWAY_KV: null, GROQ_KEYS: '["g1"]', NVIDIA_KEYS: '["n1"]', GEMINI_KEYS: '["m1"]' };
  qMod.restKeyUntil(env, 'groq', 0, Date.now() + 600_000, '402 account_credits_spent');

  const strict = await routeChatCompletion({
    env,
    payload: {
      model: 'groq:qwen/qwen3.8-27b',
      messages: [{ role: 'user', content: 'hi' }],
      _strictModel: true
    }
  });
  assert.equal(strict.ok, false);
  assert.equal(strict.code, 'MODEL_QUOTA_EXHAUSTED');
  assert.ok(strict.reset_at);

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    id: 'chatcmpl-restswap',
    choices: [{ index: 0, message: { role: 'assistant', content: 'ALT_OK' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 }
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    const swapped = await routeChatCompletion({
      env,
      payload: {
        model: 'groq:qwen/qwen3.8-27b',
        messages: [{ role: 'user', content: 'hi' }]
      }
    });
    assert.equal(swapped.ok, true);
    assert.equal(swapped.swappedFrom?.reason, 'provider_keys_exhausted');
    assert.notEqual(swapped.provider, 'groq');
  } finally {
    globalThis.fetch = origFetch;
    await qMod.clearProviderKeyRests(env, 'groq');
  }
});

await at('Parking: Canary Healer backs off failed 402 probes, rotates keys, and heals rested key slots', async () => {
  const qMod = await import('../src/quota.js');
  const rMod = await import('../src/router.js');
  await qMod.clearAllQuotaCooldowns({});
  await qMod.clearProviderKeyRests({}, null);

  const env = { GATEWAY_KV: null, GROQ_KEYS: '["gk0","gk1"]', NVIDIA_KEYS: '["nk0"]' };
  const cd1 = qMod.recordQuotaExhaustion(env, {
    provider: 'groq',
    model: 'qwen/qwen3.8-27b',
    scope: 'daily',
    granularity: 'model',
    resetAt: Date.now() + 3600_000,
    reason: 'daily_exhausted'
  });
  // Make cd1 already older than 15m so it is immediately due for probe
  cd1.firstAt = Date.now() - 20 * 60_000;
  cd1.at = cd1.firstAt;

  // Also rest nvidia#0 independently without any model cooldown on nvidia
  qMod.restKeyUntil(env, 'nvidia', 0, Date.now() + 600_000, 'test_rest');

  const probedAuths = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const auth = init?.headers?.Authorization || init?.headers?.authorization || '';
    probedAuths.push({ url: String(url), auth });
    // Pass 1: gk0 fails with 429, nvidia heals on nk0. Pass 2 (forced expiry-window): gk1 succeeds!
    if (String(url).includes('nvidia')) {
      return new Response(JSON.stringify({
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }]
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (auth.includes('gk0')) {
      return new Response(JSON.stringify({ error: { message: 'still exhausted' } }), {
        status: 429,
        headers: { 'content-type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({
      choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }]
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const report1 = await rMod.runQuotaCanaryHealer(env, { maxProbes: 1, maxRestProbes: 2 });
    assert.equal(report1.probed >= 2, true, `Expected parked + rested probes, got ${JSON.stringify(report1)}`);
    assert.ok(report1.results.some(r => r.provider === 'groq' && r.action === 'still_cooling' && r.probeCount === 1));
    assert.ok(report1.results.some(r => r.provider === 'nvidia' && r.action === 'healed_key_rest'));
    assert.equal(qMod.getRestingProviderSlots().filter(r => r.provider === 'nvidia').length, 0, 'Rested slot should be cleared');

    // Immediately running canary again must respect 15m backoff and skip groq!
    const report2 = await rMod.runQuotaCanaryHealer(env, { maxProbes: 1, maxRestProbes: 0 });
    assert.equal(report2.probed, 0, 'Should skip groq while inside 15m probe backoff');

    // Now move lastProbedAt past backoff so pass 3 runs -> key rotation picks gk1 and heals!
    cd1.lastProbedAt = Date.now() - 20 * 60_000;
    const report3 = await rMod.runQuotaCanaryHealer(env, { maxProbes: 1, maxRestProbes: 0 });
    assert.equal(report3.healed, 1, `Expected rotated key gk1 to heal, got ${JSON.stringify(report3)}`);
    assert.equal(report3.results[0].slot, 1, 'Expected key rotation to slot 1');
    assert.equal(qMod.getQuotaCooldown('groq', 'qwen/qwen3.8-27b'), null);
  } finally {
    globalThis.fetch = origFetch;
    await qMod.clearAllQuotaCooldowns({});
    await qMod.clearProviderKeyRests({}, null);
  }
});

console.log('--- anti-hallucination context preservation & classifier filtering ---');

await at('Anti-hallucination: NON_CHAT_MODEL_RE blocks content-safety/moderation/shield models and context tiers include kilo/opencode/workers_ai', async () => {
  const cMod = await import('../src/config.js');
  assert.equal(cMod.NON_CHAT_MODEL_RE.test('nvidia/nemotron-3.5-content-safety'), true);
  assert.equal(cMod.NON_CHAT_MODEL_RE.test('meta/llama-guard-3-8b'), true);
  assert.equal(cMod.getModelMaxContext('kilo', 'meta/muse-ember-1.1:free'), 128_000);
  assert.equal(cMod.getModelMaxContext('opencode', 'deepseek-v4.1-flash-free'), 128_000);
  assert.equal(cMod.getModelMaxContext('workers_ai', '@cf/openai/gpt-oss-120b'), 128_000);
});

await at('Anti-hallucination: fitPayloadToContext preserves latest substantive user goal across dropped turns + continue', async () => {
  const qMod = await import('../src/quota.js');
  const msgs = [
    { role: 'system', content: 'You are OpenCode.' },
    { role: 'user', content: 'Old checkpoint summary: update the branding logo assets.' },
    { role: 'user', content: 'Redesign the github website layout and hero typography from scratch so it looks pro.' },
    ...Array.from({ length: 16 }, (_, i) => ({
      role: i % 2 === 0 ? 'assistant' : 'tool',
      content: `Turn ${i} large file content ` + 'z'.repeat(8000),
      ...(i % 2 === 0 ? {} : { tool_call_id: `tc_${i}`, name: 'read' })
    })),
    { role: 'user', content: 'continue' }
  ];
  const fitted = qMod.fitPayloadToContext({ messages: msgs }, 12000, { keepTail: 6 });
  assert.equal(fitted._contextFitted, true);
  const allText = fitted.messages.map(m => typeof m.content === 'string' ? m.content : '').join('\n');
  assert.ok(allText.includes('Redesign the github website layout and hero typography'), 'Latest real user instruction must survive middle-turn drops');
  const terms = qMod.queryTermsFromMessages(msgs);
  assert.ok(terms.includes('redesign') && !terms.includes('continue'), `queryTerms should skip bare "continue": ${JSON.stringify(terms)}`);
});

await at('Anti-hallucination: applyQuotaSaver preserves active-task read outputs (idx >= goalIdx) and ignores MCP schema inflation', async () => {
  const qMod = await import('../src/quota.js');
  const heavyTools = Array.from({ length: 64 }, (_, i) => ({
    type: 'function',
    function: {
      name: `mcp_tool_${i}`,
      description: 'Tool schema description ' + 'd'.repeat(500),
      parameters: { type: 'object', properties: { query: { type: 'string' } } }
    }
  }));
  const activeFileContent = 'export function Header() {\n  return <img src="./logo.png" />;\n}\n' + 'const pad = 1;\n'.repeat(220);
  const oldTaskFile = 'LEGACY_STALE_OUTPUT ' + 'x'.repeat(3000);
  const msgs = [
    { role: 'system', content: 'You are OpenCode.' },
    { role: 'user', content: 'Old finished task from 1 hour ago.' },
    { role: 'tool', tool_call_id: 'old_1', name: 'read', content: oldTaskFile },
    { role: 'assistant', content: 'Done with old task.' },
    { role: 'user', content: 'Replace logo.png in Header across App.tsx and Sidebar.tsx carefully.' },
    ...Array.from({ length: 6 }, (_, i) => ([
      { role: 'assistant', content: null, tool_calls: [{ id: `a_${i}`, type: 'function', function: { name: 'read', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: `a_${i}`, name: 'read', content: activeFileContent }
    ])).flat()
  ];
  // With 64 heavy tools, raw intent.estimatedTokens > 30k while history alone is small -> active reads stay 100% verbatim!
  const res = qMod.applyQuotaSaver(
    { model: 'coding', messages: msgs, tools: heavyTools },
    'coding',
    { estimatedTokens: 32000, hasTools: true },
    8192
  );
  const activeTools = res.payload.messages.slice(5).filter(m => m.role === 'tool');
  assert.equal(activeTools.length, 6);
  for (const tm of activeTools) {
    assert.equal(tm.content, activeFileContent, 'Active-task file reads must NEVER be shredded mid-turn');
  }
});

console.log('--- websearch freshness, keyed backends, grounding, extraction ---');
const wsMod = await import('../src/websearch.js');
const agentMod = await import('../src/agent.js');
const { conciseReply } = await import('../src/output.js');

t('freshness normalization + inference', () => {
  assert.equal(wsMod.normalizeFreshness('D'), 'day');
  assert.equal(wsMod.normalizeFreshness('week'), 'week');
  assert.equal(wsMod.normalizeFreshness('monthly'), null);
  assert.equal(wsMod.inferFreshness('breaking news today'), 'day');
  assert.equal(wsMod.inferFreshness('what happened this week in AI'), 'week');
  assert.equal(wsMod.inferFreshness('who is the president'), null);
});
t('published date normalization handles relative and absolute dates', () => {
  const rel = wsMod.normalizePublishedAt('2 days ago');
  assert.ok(Math.abs((Date.now() - Date.parse(rel)) - 2 * 86400000) < 5000);
  assert.equal(wsMod.normalizePublishedAt('2026-12-25T08:00:00Z'), '2026-12-25T08:00:00.000Z');
  assert.equal(wsMod.normalizePublishedAt('not a date'), null);
});
await at('websearch: Brave freshness filter drops stale dated results and caches live results', async () => {
  const origFetch = globalThis.fetch;
  let calls = 0;
  const freshDate = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  const staleDate = new Date(Date.now() - 5 * 86400 * 1000).toISOString();
  globalThis.fetch = async (url, init = {}) => {
    calls++;
    assert.ok(String(url).includes('api.search.brave.com'));
    assert.ok(String(url).includes('freshness=pd'));
    assert.equal(init.headers['X-Subscription-Token'], 'test-key');
    return new Response(JSON.stringify({
      web: {
        results: [
          { title: 'Fresh AI news today', url: 'https://news.example/fresh', description: 'latest fresh item', page_age: freshDate },
          { title: 'Stale AI news today', url: 'https://news.example/stale', description: 'latest stale item', page_age: staleDate }
        ]
      }
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    wsMod.clearSearchCache();
    const out = await wsMod.webSearch('latest AI news today', { limit: 5, freshness: 'day', news: true, sources: ['brave'] }, { BRAVE_SEARCH_API_KEY: 'test-key' });
    assert.equal(out.results.length, 1);
    assert.equal(out.results[0].url, 'https://news.example/fresh');
    assert.ok(out.results[0].publishedAt);
    assert.equal(out.freshness, 'day');
    assert.equal(out.news, true);
    assert.ok(out.latestPublishedAt);
    const cached = await wsMod.webSearch('latest AI news today', { limit: 5, freshness: 'day', news: true, sources: ['brave'] }, { BRAVE_SEARCH_API_KEY: 'test-key' });
    assert.equal(cached.cached, true);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = origFetch;
    wsMod.clearSearchCache();
  }
});
t('Bing news RSS parser extracts titles, links, dates', () => {
  const xml = `<rss><channel><item><title>Headline &amp; more</title><link>https://news.example/a</link><description><![CDATA[<b>Summary</b> text]]></description><pubDate>Fri, 25 Dec 2026 08:00:00 GMT</pubDate></item></channel></rss>`;
  const items = wsMod.parseBingNewsRss(xml, 5);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Headline & more');
  assert.equal(items[0].snippet, 'Summary text');
  assert.equal(items[0].publishedAt, '2026-12-25T08:00:00.000Z');
  assert.equal(items[0].source, 'bing-news');
});
t('rankResults gives a small recency edge to fresh dated results', () => {
  const fresh = { title: 'Alpha beta gamma news', url: 'https://a.example', snippet: 'alpha beta gamma', publishedAt: new Date().toISOString() };
  const old = { title: 'Alpha beta gamma news', url: 'https://b.example', snippet: 'alpha beta gamma', publishedAt: new Date(Date.now() - 20 * 86400000).toISOString() };
  const ranked = wsMod.rankResults([old, fresh], 'alpha beta gamma', 5, { freshness: 'day' });
  assert.equal(ranked[0].url, 'https://a.example');
});
t('agent system prompt has current UTC date/time, freshness, citations, no strip-sources instruction', () => {
  const p = agentMod.buildAgentSystemPrompt({ now: new Date('2026-12-25T10:30:00Z') });
  assert.ok(p.includes('2026-12-25T10:30:00.000Z'));
  assert.ok(p.includes('Friday'));
  assert.ok(p.includes('freshness:"day"'));
  assert.ok(p.includes('Sources:'));
  assert.ok(!/Do not append Sources/i.test(p));
});
t('refreshAgentDateInMessages updates stale prompt date on resume', () => {
  const old = agentMod.buildAgentSystemPrompt({ now: new Date('2026-12-20T00:00:00Z') });
  const { messages, refreshed } = agentMod.refreshAgentDateInMessages(
    [{ role: 'system', content: old }, { role: 'user', content: 'hi' }],
    new Date('2026-12-25T12:00:00Z')
  );
  assert.equal(refreshed, true);
  assert.ok(messages[0].content.includes('2026-12-25T12:00:00.000Z'));
  assert.ok(!messages[0].content.includes('2026-12-20'));
});
t('needsCurrentWebInfo flags current/news questions only', () => {
  assert.equal(agentMod.needsCurrentWebInfo([{ role: 'user', content: "What's the latest news on the election?" }]), true);
  assert.equal(agentMod.needsCurrentWebInfo([{ role: 'user', content: 'Who is the current CEO of OpenAI?' }]), true);
  assert.equal(agentMod.needsCurrentWebInfo([{ role: 'user', content: 'Explain binary search in 3 lines' }]), false);
});
t('truncateHeadTail keeps head+tail with marker', () => {
  const s = 'HEAD' + 'x'.repeat(5000) + 'TAIL';
  const out = agentMod.truncateHeadTail(s, 100);
  assert.ok(out.startsWith('HEAD'));
  assert.ok(out.endsWith('TAIL'));
  assert.ok(out.includes('[truncated'));
  assert.ok(out.length < 200);
});
t('cleanHtmlToText strips scripts/nav and decodes entities', () => {
  const { title, text } = agentMod.cleanHtmlToText('<html><head><title>A &amp; B</title></head><body><nav>Menu Home</nav><script>alert(1)</script><p>Hello&nbsp;<b>world</b> &lt;ok&gt;</p></body></html>');
  assert.equal(title, 'A & B');
  assert.ok(!/alert|Menu/.test(text));
  assert.ok(text.includes('Hello world <ok>'));
});
t('conciseReply keeps Sources section for verification', () => {
  const out = conciseReply('Answer text.\n\nSources:\n- https://example.com/a', false);
  assert.ok(out.includes('Sources:'));
  assert.ok(out.includes('https://example.com/a'));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
