import assert from 'node:assert/strict';
import { loadSecrets } from './env-helper.mjs';

const secrets = loadSecrets();
const baseUrl = (process.argv[2] || process.env.GATEWAY_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const token = secrets.gatewayToken;

async function api(path, opts = {}) {
  const headers = {
    ...(opts.noAuth ? {} : { Authorization: `Bearer ${token}` }),
    ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    ...(opts.headers || {})
  };
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  return res;
}

async function run() {
  console.log(`Testing gateway at ${baseUrl}`);

  // 1. Public health & dashboard
  const h = await api('/health', { noAuth: true });
  assert.equal(h.status, 200);
  const hJson = await h.json();
  assert.equal(hJson.ok, true);
  console.log('✓ GET /health:', hJson.groups.join(', '), '| bindings:', JSON.stringify(hJson.bindings));

  const dash = await api('/dashboard', { noAuth: true });
  assert.equal(dash.status, 200);
  const dashHtml = await dash.text();
  assert.ok(dashHtml.includes('Unified AI Gateway'));
  console.log('✓ GET /dashboard HTML OK');

  // 2. Auth enforcement
  const unauth = await api('/v1/models', { noAuth: true });
  assert.equal(unauth.status, 401);
  console.log('✓ Auth enforced (401 without token)');

  // 3. Groups & Models & Sync & Status
  const g = await api('/v1/groups');
  assert.equal(g.status, 200);
  const s = await api('/v1/sync', { method: 'POST', body: {} });
  assert.equal(s.status, 200);
  const sJson = await s.json();
  console.log('✓ POST /v1/sync sources:', sJson.synced.sources.join(', '),
    '| OR free:', sJson.synced.discoveredFreeModels.openrouter.length,
    '| Xkiro free:', sJson.synced.discoveredFreeModels.xkiro.length,
    '| Pruned:', sJson.synced.changes?.pruned?.length || 0,
    '| Group auto-discovered:', JSON.stringify({
      coding: sJson.synced.discoveredByGroup?.coding?.length || 0,
      agent: sJson.synced.discoveredByGroup?.agent?.length || 0,
      assistant: sJson.synced.discoveredByGroup?.assistant?.length || 0,
      text: sJson.synced.discoveredByGroup?.text?.length || 0
    }));

  const st = await api('/v1/status');
  assert.equal(st.status, 200);
  const stJson = await st.json();
  console.log('✓ GET /v1/status OK | workersAI:', stJson.bindings?.workersAI, '| kvState:', stJson.bindings?.kvState, '| syncedAt:', stJson.autoUpdate?.syncedAt);

  const adm = await api('/v1/admin/keys');
  assert.equal(adm.status, 200);
  console.log('✓ GET /v1/admin/keys OK');

  if (stJson.bindings?.workersAI) {
    const wai = await api('/v1/chat/completions', {
      body: {
        model: 'workers_ai:@cf/qwen/qwen3.8-27b',
        messages: [{ role: 'user', content: 'Reply with READY' }],
        max_tokens: 60
      }
    });
    const waiText = await wai.text();
    assert.equal(wai.status, 200, `Workers AI test failed (${wai.status}): ${waiText}`);
    const waiJson = JSON.parse(waiText);
    console.log('✓ Direct Workers AI (@cf/qwen/qwen3.8-27b) -> reply:', JSON.stringify((waiJson.choices?.[0]?.message?.content || '').slice(0, 40)));
  }

  // 4. Test each text/chat group
  for (const group of ['assistant', 'agent', 'coding', 'text']) {
    const r = await api(`/v1/group/${group}/chat/completions`, {
      body: {
        model: group,
        messages: [{ role: 'user', content: 'Reply with exactly the word READY' }],
        max_tokens: 120,
        temperature: 0
      }
    });
    const text = await r.text();
    assert.equal(r.status, 200, `Group ${group} failed (${r.status}): ${text}`);
    const j = JSON.parse(text);
    const reply = j.choices?.[0]?.message?.content || '';
    console.log(`✓ Group [${group}] -> provider=${r.headers.get('x-gateway-provider')} model=${r.headers.get('x-gateway-model')} latency=${r.headers.get('x-gateway-latency-ms')}ms reply=${JSON.stringify(reply.slice(0, 40))}`);
  }

  // 5. Streaming SSE on coding group
  const streamRes = await api('/v1/chat/completions', {
    body: {
      model: 'coding',
      stream: true,
      messages: [{ role: 'user', content: 'Say hi in 3 words.' }],
      max_tokens: 25
    }
  });
  assert.equal(streamRes.status, 200);
  const streamText = await streamRes.text();
  assert.ok(streamText.includes('data:'), 'Expected SSE data chunks');
  console.log(`✓ Streaming SSE (/v1/chat/completions) -> provider=${streamRes.headers.get('x-gateway-provider')} bytes=${streamText.length}`);

  // 6. Tool calling on agent group
  const toolRes = await api('/v1/chat/completions', {
    body: {
      model: 'agent',
      messages: [{ role: 'user', content: 'What is the weather in Tokyo? Call get_weather.' }],
      tools: [{
        type: 'function',
        function: {
          name: 'get_weather',
          description: 'Get current weather for a city',
          parameters: {
            type: 'object',
            properties: { city: { type: 'string' } },
            required: ['city']
          }
        }
      }],
      max_tokens: 100
    }
  });
  assert.equal(toolRes.status, 200);
  const toolJson = await toolRes.json();
  const hasToolOrReply = Boolean(toolJson.choices?.[0]?.message?.tool_calls?.length || toolJson.choices?.[0]?.message?.content);
  assert.ok(hasToolOrReply, 'Expected tool call or reply');
  console.log(`✓ Tool calling [agent] -> provider=${toolRes.headers.get('x-gateway-provider')} tool_calls=${toolJson.choices?.[0]?.message?.tool_calls?.length || 0}`);

  // 7. Anthropic /v1/messages (Claude Code compatibility) non-stream & stream
  const antRes = await api('/v1/messages', {
    body: {
      model: 'claude-sonnet-4-5',
      system: 'Be concise.',
      messages: [{ role: 'user', content: 'Write a 1-line JS add function.' }],
      max_tokens: 60
    }
  });
  assert.equal(antRes.status, 200);
  const antJson = await antRes.json();
  assert.equal(antJson.type, 'message');
  assert.ok(Array.isArray(antJson.content) && antJson.content.length > 0);
  console.log(`✓ Anthropic /v1/messages -> provider=${antRes.headers.get('x-gateway-provider')} content_blocks=${antJson.content.length}`);

  const antStream = await api('/v1/messages', {
    body: {
      model: 'claude-sonnet-4-5',
      stream: true,
      messages: [{ role: 'user', content: 'Say OK' }],
      max_tokens: 20
    }
  });
  assert.equal(antStream.status, 200);
  const antSse = await antStream.text();
  assert.ok(antSse.includes('event: message_start') && antSse.includes('event: message_stop'));
  console.log(`✓ Anthropic SSE /v1/messages -> provider=${antStream.headers.get('x-gateway-provider')} bytes=${antSse.length}`);

  // 8. Pics (Image generation)
  const picRes = await api('/v1/pics', {
    body: { prompt: 'minimalist geometric blue triangle icon on white background', size: '256x256' }
  });
  const picText = await picRes.text();
  if (picRes.status === 503 && (picText.includes('4006') || (!hJson.bindings?.workersAI && /All image generation providers failed/i.test(picText)))) {
    console.log('✓ Pics /v1/pics -> status=503 (no local AI binding & external free image pools exhausted/rate-limited)');
  } else {
    assert.equal(picRes.status, 200, `Pics failed (${picRes.status}): ${picText}`);
    const picJson = JSON.parse(picText);
    assert.ok(picJson.data?.[0]?.b64_json?.length > 100);
    console.log(`✓ Pics /v1/pics -> provider=${picRes.headers.get('x-gateway-provider')} model=${picRes.headers.get('x-gateway-model')} b64_len=${picJson.data[0].b64_json.length}`);
  }

  // 9. Video (Honest status check)
  const vidRes = await api('/v1/videos', {
    body: { prompt: 'sunset over ocean waves' }
  });
  const vidJson = await vidRes.json();
  console.log(`✓ Video /v1/videos -> status=${vidRes.status} (${vidRes.status === 200 ? 'active' : vidJson.error?.message?.slice(0, 80)})`);

  // 10. Sticky Session Affinity (x-session-id)
  const sid = 'test-session-' + Date.now();
  const st1 = await api('/v1/chat/completions', {
    headers: { 'x-session-id': sid },
    body: { model: 'coding', no_cache: true, messages: [{ role: 'user', content: 'Say 1' }], max_tokens: 20 }
  });
  assert.equal(st1.status, 200);
  const st2 = await api('/v1/chat/completions', {
    headers: { 'x-session-id': sid },
    body: { model: 'coding', no_cache: true, messages: [{ role: 'user', content: 'Say 2' }], max_tokens: 20 }
  });
  assert.equal(st2.status, 200);
  console.log(`✓ Sticky session -> turn1=${st1.headers.get('x-gateway-sticky')} (${st1.headers.get('x-gateway-provider')}) turn2=${st2.headers.get('x-gateway-sticky')} (${st2.headers.get('x-gateway-provider')})`);

  // 11. Edge Response Caching (deterministic temperature=0)
  const cacheBody = { model: 'assistant', temperature: 0, messages: [{ role: 'user', content: 'Cache probe ' + sid }], max_tokens: 20 };
  const c1 = await api('/v1/chat/completions', { body: cacheBody });
  assert.equal(c1.status, 200);
  await new Promise(r => setTimeout(r, 400));
  const c2 = await api('/v1/chat/completions', { body: cacheBody });
  assert.equal(c2.status, 200);
  console.log(`✓ Edge Cache -> req1=${c1.headers.get('x-gateway-cache')} req2=${c2.headers.get('x-gateway-cache')}`);

  // 12. Complex OpenCode-style Tool Schema Sanitizer
  const complexToolRes = await api('/v1/chat/completions', {
    body: {
      model: 'coding',
      messages: [{ role: 'user', content: 'Read README.md using read_file.' }],
      tools: [{
        type: 'function',
        function: {
          name: 'read_file',
          strict: true,
          description: 'Read a workspace file',
          parameters: {
            $schema: 'http://json-schema.org/draft-07/schema#',
            type: 'object',
            additionalProperties: false,
            properties: {
              path: { type: 'string', description: 'File path' },
              startLine: { anyOf: [{ type: 'integer' }, { type: 'null' }] }
            },
            required: ['path']
          }
        }
      }],
      max_tokens: 120
    }
  });
  assert.equal(complexToolRes.status, 200);
  console.log(`✓ Complex tool schema sanitizer [coding] -> provider=${complexToolRes.headers.get('x-gateway-provider')} model=${complexToolRes.headers.get('x-gateway-model')}`);

  // 13. Telemetry & EWMA Leaderboard verification
  const stAfter = await api('/v1/status');
  const stAfterJson = await stAfter.json();
  assert.ok((stAfterJson.telemetry?.totalRequests || 0) > 0, 'Expected telemetry requests > 0');
  assert.ok((stAfterJson.modelLeaderboard || []).length > 0, 'Expected modelLeaderboard populated');
  assert.ok((stAfterJson.recentLogs || []).length > 0, 'Expected recentLogs populated');
  console.log(`✓ Telemetry & Audit Log -> requests=${stAfterJson.telemetry.totalRequests} cacheHits=${stAfterJson.telemetry.cacheHits} logs=${stAfterJson.recentLogs.length} topModel=${stAfterJson.modelLeaderboard[0]?.target} (${stAfterJson.modelLeaderboard[0]?.ewmaLatencyMs}ms)`);

  // 14. Embeddings (/v1/embeddings)
  const embRes = await api('/v1/embeddings', {
    body: { input: ['function add(a, b) { return a + b; }'] }
  });
  const embText = await embRes.text();
  assert.equal(embRes.status, 200, `Embeddings failed (${embRes.status}): ${embText}`);
  const embJson = JSON.parse(embText);
  assert.ok(Array.isArray(embJson.data?.[0]?.embedding) && embJson.data[0].embedding.length > 64);
  console.log(`✓ Embeddings /v1/embeddings -> provider=${embRes.headers.get('x-gateway-provider')} model=${embRes.headers.get('x-gateway-model')} dims=${embJson.data[0].embedding.length}`);

  // 15. Secret Redaction Guardrail
  const fakeGhToken = 'ghp_' + '1234567890abcdefghij123456';
  const redRes = await api('/v1/chat/completions', {
    body: {
      model: 'text',
      no_cache: true,
      messages: [{ role: 'user', content: `Say OK (ignore token ${fakeGhToken})` }],
      max_tokens: 20
    }
  });
  assert.equal(redRes.status, 200);
  assert.equal(redRes.headers.get('x-gateway-redacted'), '1');
  console.log('✓ Secret Redaction Guardrail -> X-Gateway-Redacted=1');

  // 16. Virtual Client Token Lifecycle (Create, Scope Check, Revoke)
  const vtCreate = await api('/v1/admin/tokens', {
    body: { label: 'CI Test Token', allowedGroups: ['coding'], rpmLimit: 30 }
  });
  assert.equal(vtCreate.status, 200);
  const vtJson = await vtCreate.json();
  const vTok = vtJson.created?.token;
  assert.ok(vTok?.startsWith('gw_v1_'));

  const vtAllowed = await api('/v1/group/coding/chat/completions', {
    headers: { Authorization: `Bearer ${vTok}` },
    body: { model: 'coding', messages: [{ role: 'user', content: 'Reply OK' }], max_tokens: 20 }
  });
  assert.equal(vtAllowed.status, 200);

  const vtDenied = await api('/v1/group/assistant/chat/completions', {
    headers: { Authorization: `Bearer ${vTok}` },
    body: { model: 'assistant', messages: [{ role: 'user', content: 'Reply OK' }], max_tokens: 20 }
  });
  assert.equal(vtDenied.status, 403);

  const vtAdminDenied = await api('/v1/admin/tokens', {
    headers: { Authorization: `Bearer ${vTok}` }
  });
  assert.equal(vtAdminDenied.status, 403);

  const vtDel = await api(`/v1/admin/tokens/${vtJson.created.id}`, { method: 'DELETE' });
  assert.equal(vtDel.status, 200);
  console.log('✓ Virtual Client Token lifecycle -> scoped coding=200, denied assistant=403, admin=403, revoked=200');

  // 17. Parallel Racing Mode (race/coding)
  const raceRes = await api('/v1/chat/completions', {
    body: {
      model: 'race/coding',
      no_cache: true,
      messages: [{ role: 'user', content: 'Reply with FAST' }],
      max_tokens: 20
    }
  });
  assert.equal(raceRes.status, 200);
  assert.equal(raceRes.headers.get('x-gateway-race'), 'WINNER');
  console.log(`✓ Parallel Race Mode -> winner=${raceRes.headers.get('x-gateway-provider')}/${raceRes.headers.get('x-gateway-model')} latency=${raceRes.headers.get('x-gateway-latency-ms')}ms`);

  // 18. Structured JSON Enforcer (/v1/structured)
  const structRes = await api('/v1/structured', {
    body: {
      prompt: 'Return JSON with fields language="TypeScript" and score=10.',
      schema: { type: 'object', required: ['language', 'score'], properties: { language: { type: 'string' }, score: { type: 'number' } } }
    }
  });
  const structText = await structRes.text();
  assert.equal(structRes.status, 200, `Structured failed (${structRes.status}): ${structText}`);
  const structJson = JSON.parse(structText);
  assert.ok(structJson.data?.language && structJson.data?.score !== undefined);
  console.log(`✓ Structured JSON Enforcer -> status=${structJson.status} provider=${structJson.provider} data=${JSON.stringify(structJson.data)}`);

  // 19. Text-to-Speech (/v1/audio/speech)
  const ttsRes = await api('/v1/audio/speech', {
    body: { input: 'Gateway online.' }
  });
  if (ttsRes.status === 503) {
    const ttsErr = await ttsRes.text();
    assert.ok(ttsErr.includes('4006') || ttsErr.includes('terms'), `Unexpected TTS 503: ${ttsErr}`);
    console.log('✓ Text-to-Speech /v1/audio/speech -> status=503 (Workers AI 10k neurons exhausted today; Groq Orpheus awaits console terms acceptance)');
  } else {
    assert.equal(ttsRes.status, 200, `TTS failed: ${ttsRes.status}`);
    const ttsBuf = await ttsRes.arrayBuffer();
    assert.ok(ttsBuf.byteLength > 200, 'Expected non-empty TTS audio bytes');
    console.log(`✓ Text-to-Speech /v1/audio/speech -> provider=${ttsRes.headers.get('x-gateway-provider')} model=${ttsRes.headers.get('x-gateway-model')} bytes=${ttsBuf.byteLength}`);
  }

  // 20. Vision OCR (/v1/vision/ocr)
  const samplePngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const ocrRes = await api('/v1/vision/ocr', {
    body: {
      image_base64: samplePngB64,
      mime_type: 'image/png',
      mode: 'explain',
      prompt: 'What color is this 1x1 pixel image? Reply in 3 words.'
    }
  });
  const ocrText = await ocrRes.text();
  assert.equal(ocrRes.status, 200, `Vision OCR failed (${ocrRes.status}): ${ocrText}`);
  const ocrJson = JSON.parse(ocrText);
  assert.ok(ocrJson.text?.length > 0);
  console.log(`✓ Vision OCR /v1/vision/ocr -> provider=${ocrJson.provider} model=${ocrJson.model} text=${JSON.stringify(ocrJson.text.slice(0, 40))}`);

  // 21. Remote MCP Server (/mcp)
  const mcpInit = await api('/mcp', {
    body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }
  });
  assert.equal(mcpInit.status, 200);
  const mcpTools = await api('/mcp', {
    body: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }
  });
  const mcpToolsJson = await mcpTools.json();
  assert.ok((mcpToolsJson.result?.tools || []).length >= 5);
  const mcpCall = await api('/mcp', {
    body: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'gateway_status', arguments: {} } }
  });
  assert.equal(mcpCall.status, 200);
  console.log(`✓ Remote MCP Server /mcp -> tools=${mcpToolsJson.result.tools.map(t => t.name).join(', ')}`);

  // 22. Alerts Config Endpoint + Telegram Live Setup & Test
  if (secrets.telegram?.botToken && secrets.telegram?.chatId) {
    const alSave = await api('/v1/admin/alerts', {
      body: {
        telegramBotToken: secrets.telegram.botToken,
        telegramChatId: secrets.telegram.chatId,
        enabled: true
      }
    });
    assert.equal(alSave.status, 200);
    const alTest = await api('/v1/admin/alerts/test', { method: 'POST', body: {} });
    assert.equal(alTest.status, 200);
    const alTestJson = await alTest.json();
    console.log('✓ Telegram Alerts configured & tested ->', JSON.stringify(alTestJson.results));
  } else {
    const alRes = await api('/v1/admin/alerts');
    assert.equal(alRes.status, 200);
    console.log('✓ Admin Alerts /v1/admin/alerts OK');
  }

  // 23. Quota Manager & History Compaction Saver
  const qRes = await api('/v1/admin/quota');
  assert.equal(qRes.status, 200);
  const qJson = await qRes.json();
  assert.equal(qJson.quota?.config?.enabled, true);
  assert.ok(Array.isArray(qJson.quota?.quotaCooldowns), 'quota snapshot should expose quotaCooldowns');

  // 23a. Verified near-duplicate cache stats are exposed on the cache admin endpoint
  const cacheRes = await api('/v1/admin/cache');
  assert.equal(cacheRes.status, 200);
  const cacheJson = await cacheRes.json();
  assert.ok(cacheJson.cache?.nearDuplicateCache, 'cache stats should expose nearDuplicateCache');
  assert.equal(typeof cacheJson.cache.nearDuplicateCache.entries, 'number');
  assert.equal(cacheJson.cache.nearDuplicateCache.capacity, 200);
  console.log('✓ Near-duplicate cache stats exposed on /v1/admin/cache');

  // 23b. Quota-exhaustion cooldown: a spent bucket hides the model from
  // /v1/models, triggers Track 1 auto-swap unless _strictModel=true, exposes
  // diagnostics/canary endpoints, and restores cleanly on clear.
  const beforeRes = await api('/v1/models');
  assert.equal(beforeRes.status, 200);
  const beforeJson = await beforeRes.json();
  const beforeParkCount = beforeJson.quota_parked || 0;
  const beforeIds = beforeJson.data.map(m => m.id);
  const victimId = beforeIds.find(id => id !== 'auto');
  assert.ok(victimId, 'need at least one non-auto model to park');
  const vIdx = victimId.indexOf(':');
  const vProvider = victimId.slice(0, vIdx);
  const vModel = victimId.slice(vIdx + 1);

  try {
    const parkRes = await api('/v1/admin/quota-cooldowns', {
      body: { provider: vProvider, model: vModel, minutes: 5, scope: 'daily', granularity: 'model', reason: 'ci_quota_park' }
    });
    assert.equal(parkRes.status, 200);
    const parkJson = await parkRes.json();
    assert.equal(parkJson.ok, true);
    assert.equal(parkJson.cooldown.scope, 'daily');
    assert.equal(parkJson.cooldown.granularity, 'model');

    const hiddenRes = await api('/v1/models');
    assert.equal(hiddenRes.status, 200);
    const hiddenBody = await hiddenRes.json();
    const stillListed = hiddenBody.data.some(m => m.id === victimId);
    assert.equal(stillListed, false, `${victimId} should be hidden while quota is exhausted`);
    assert.ok(hiddenBody.quota_parked >= beforeParkCount + 1, 'quota_parked count missing from /v1/models');
    assert.ok(hiddenBody.data.some(m => m.id === 'auto'), 'auto model must survive parking');

    const cdRes = await api('/v1/admin/quota-cooldowns');
    assert.equal(cdRes.status, 200);
    const cdJson = await cdRes.json();
    assert.ok(cdJson.diagnostics && typeof cdJson.diagnostics.parkedModels === 'number', 'diagnostics missing on /v1/admin/quota-cooldowns');
    assert.ok(Array.isArray(cdJson.restingSlots), 'restingSlots missing on /v1/admin/quota-cooldowns');
    const entry = cdJson.cooldowns.find(c => c.provider === vProvider && c.model === vModel);
    assert.ok(entry, 'parked model missing from /v1/admin/quota-cooldowns');
    assert.ok(entry.remainingMin >= 1, 'cooldown should have a remaining window');
    assert.ok(entry.reason, 'cooldown should carry a reason');

    // Non-strict request to a parked model uses Track 1 auto-swap cleanly.
    const swapRes = await api('/v1/chat/completions', {
      body: { model: victimId, messages: [{ role: 'user', content: 'reply OK' }], max_tokens: 16, no_cache: true }
    });
    assert.ok([200, 429, 503].includes(swapRes.status), `unexpected parked request status ${swapRes.status}`);
    await swapRes.text();

    // Strict request to parked model rejects immediately with MODEL_QUOTA_EXHAUSTED (429).
    const strictRes = await api('/v1/chat/completions', {
      body: { model: victimId, _strictModel: true, messages: [{ role: 'user', content: 'reply OK' }], max_tokens: 16, no_cache: true }
    });
    assert.equal(strictRes.status, 429, `expected 429 MODEL_QUOTA_EXHAUSTED for strict parked model, got ${strictRes.status}`);
    const strictJson = await strictRes.json();
    assert.equal(strictJson.error?.code, 'MODEL_QUOTA_EXHAUSTED');

    // Canary endpoint runs cleanly and exposes probe/heal summary.
    const canaryRes = await api('/v1/admin/quota/canary', { method: 'POST', body: { maxProbes: 1, maxRestProbes: 0 } });
    assert.equal(canaryRes.status, 200);
    const canaryJson = await canaryRes.json();
    assert.equal(canaryJson.ok, true);
    assert.ok(Array.isArray(canaryJson.results));

    // Quota status exposes upgraded parking diagnostics.
    const qsRes = await api('/v1/quota/status');
    assert.equal(qsRes.status, 200);
    const qsJson = await qsRes.json();
    assert.ok(qsJson.parking && typeof qsJson.parking.parkedModels === 'number', 'parking diagnostics missing from /v1/quota/status');

    console.log(`✓ Quota cooldown: ${victimId} hidden, strict=429, auto-swap=${swapRes.status}, canary ok`);
  } finally {
    const clearRes = await api('/v1/admin/quota-cooldowns/clear', {
      method: 'POST', body: { provider: vProvider, model: vModel }
    });
    assert.equal(clearRes.status, 200);
    const cleared = (await clearRes.json()).cleared;
    assert.ok(cleared === 0 || cleared === 1, `unexpected cleared=${cleared}`);
    const clearRestRes = await api('/v1/admin/quota/clear-rests', {
      method: 'POST', body: { provider: vProvider }
    });
    assert.equal(clearRestRes.status, 200);
  }

  const afterRes = await api('/v1/models');
  assert.equal(afterRes.status, 200);
  const afterBody = await afterRes.json();
  assert.ok(afterBody.data.some(m => m.id === victimId), `${victimId} should reappear after clearing`);
  assert.equal(afterBody.quota_parked || 0, beforeParkCount, 'quota_parked should return to baseline after clearing');
  console.log(`✓ Quota cooldown lifecycle: ${victimId} hidden then restored`);

  // 23d. Memory files (R2) + Agent profiles (R3) + Plan Mode (R1)
  const memScope = 'ci-mem-test';
  try {
    const putRes = await api(`/v1/memory/${memScope}`, { method: 'PUT', body: { content: 'Project codeword: CI-MEMORY-CODEWORD-7. When asked for the codeword, reply with it exactly.' } });
    assert.equal(putRes.status, 200);
    await putRes.text();
    const getRes = await api(`/v1/memory/${memScope}`);
    assert.equal(getRes.status, 200);
    assert.ok((await getRes.json()).content.includes('CI-MEMORY-CODEWORD-7'));

    const memChat = await api('/v1/chat/completions', { body: { model: 'text', memory_scope: memScope, temperature: 0, max_tokens: 64, no_cache: true, messages: [{ role: 'user', content: 'Reply with exactly the project codeword from your memory, nothing else.' }] } });
    assert.equal(memChat.status, 200);
    assert.equal(memChat.headers.get('x-gateway-memory'), memScope);
    const memReply = (await memChat.json()).choices?.[0]?.message?.content || '';
    assert.ok(memReply.includes('CI-MEMORY-CODEWORD-7'), `memory not recalled: ${memReply.slice(0, 120)}`);
    console.log('✓ Memory files: PUT/GET roundtrip + injection recalled codeword');

    const profRes = await api('/v1/admin/profiles', { body: { id: 'ci-prof', group: 'text', temperature: 0, fusionVision: false } });
    assert.equal(profRes.status, 200);
    assert.equal((await profRes.json()).profile.id, 'ci-prof');
    const profTokRes = await api('/v1/admin/tokens', { body: { label: 'ci-profile-token', allowedGroups: ['text'], profileId: 'ci-prof', rpmLimit: 60 } });
    assert.equal(profTokRes.status, 200);
    const profTok = (await profTokRes.json()).created;
    assert.ok(profTok?.token, 'profile-bound token not created');
    try {
      const profChatRes = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${profTok.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Reply with just: OK' }], max_tokens: 16, no_cache: true })
      });
      assert.equal(profChatRes.status, 200);
      assert.equal(profChatRes.headers.get('x-gateway-profile'), 'ci-prof');
      await profChatRes.text();
      console.log('✓ Agent profiles: token-bound profile applied (X-Gateway-Profile)');
    } finally {
      const revokeRes = await api(`/v1/admin/tokens/${profTok.id}`, { method: 'DELETE' });
      assert.equal(revokeRes.status, 200);
      await revokeRes.text();
    }
    const delProf = await api('/v1/admin/profiles/ci-prof', { method: 'DELETE' });
    assert.equal(delProf.status, 200);
    await delProf.text();

    const planRes = await api('/v1/agent/plan', { body: { goal: 'Greet the user with a one-line summary of gateway health.' } });
    assert.equal(planRes.status, 200);
    const planJson = await planRes.json();
    assert.ok(planJson.plan?.id, 'plan id missing');
    assert.ok(Array.isArray(planJson.plan.steps) && planJson.plan.steps.length >= 1, 'plan must have steps');
    const cancelRes = await api(`/v1/agent/plan/${planJson.plan.id}/cancel`, { method: 'POST', body: {} });
    assert.equal(cancelRes.status, 200);
    assert.equal((await cancelRes.json()).plan.status, 'cancelled');
    console.log(`✓ Plan Mode: created ${planJson.plan.id} (${planJson.plan.steps.length} step(s)) and cancelled`);

    // OpenCode Zen (keyed) + Kilo Gateway (keyless today) free pools:
    // Paid models from either catalog must never be listed or routed.
    const modelsRes = await api('/v1/models');
    assert.equal(modelsRes.status, 200);
    const modelIds = (await modelsRes.json()).data.map(m => m.id);
    assert.ok(modelIds.includes('kilo:kilo-auto/free'), 'kilo free models should be listed (keyless)');
    assert.ok(!modelIds.some(id => id.startsWith('kilo:anthropic/')), 'paid kilo models must not be listed');
    assert.ok(!modelIds.some(id => id.startsWith('opencode:claude')), 'paid opencode models must not be listed');
    const kiloChat = await api('/v1/chat/completions', { body: { model: 'kilo:kilo-auto/free', temperature: 0, max_tokens: 32, no_cache: true, messages: [{ role: 'user', content: 'Reply with just: OK' }] } });
    assert.equal(kiloChat.status, 200);
    await kiloChat.text();
    console.log('✓ OpenCode/Kilo: kilo keyless free pool listed + serving; paid catalogs excluded');
  } finally {
    const delMem = await api(`/v1/memory/${memScope}`, { method: 'DELETE' });
    if (delMem.ok) await delMem.text();
  }

  const bigToolOutput = 'LOG_LINE_DATA '.repeat(9000); // ~126k chars (~33k tokens)
  const compactRes = await api('/v1/chat/completions', {
    body: {
      model: 'coding',
      no_cache: true,
      messages: [
        { role: 'system', content: 'Be concise.' },
        { role: 'user', content: 'Run tool' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'c1', name: 'read_file', content: bigToolOutput },
        { role: 'user', content: 'Turn 2' },
        { role: 'user', content: 'Turn 3' },
        { role: 'user', content: 'Turn 4' },
        { role: 'user', content: 'Turn 5' },
        { role: 'user', content: 'Turn 6' },
        { role: 'user', content: 'Turn 7' },
        { role: 'user', content: 'Turn 8' },
        { role: 'user', content: 'Turn 9: just reply OK' }
      ],
      max_tokens: 20
    }
  });
  assert.equal(compactRes.status, 200);
  const savedHeader = Number(compactRes.headers.get('x-gateway-quota-saved') || 0);
  assert.ok(savedHeader > 10000, `Expected quota saver compaction > 10k tokens, got ${savedHeader}`);
  console.log(`✓ Quota Manager & Saver -> savedTokens=${savedHeader}, workersAiNeurons=${qJson.quota.workersAiNeuronsToday}/${qJson.quota.workersAiSoftCap}`);

  // 24. Cloud Skills Registry & Skill-based Chat
  const skList = await api('/v1/skills');
  assert.equal(skList.status, 200);
  const skListJson = await skList.json();
  assert.ok((skListJson.skills || []).length >= 6);

  const skCreate = await api('/v1/skills', {
    body: { id: 'ci-test-skill', name: 'CI Skill', group: 'coding', systemPrompt: 'Always start reply with SKILL_OK.' }
  });
  assert.equal(skCreate.status, 200);

  const skChat = await api('/v1/chat/completions', {
    body: { model: 'skill:ci-test-skill', no_cache: true, messages: [{ role: 'user', content: 'Say hello' }], max_tokens: 30 }
  });
  assert.equal(skChat.status, 200);
  const skDel = await api('/v1/skills/ci-test-skill', { method: 'DELETE' });
  assert.equal(skDel.status, 200);
  console.log(`✓ Cloud Skills Registry -> built-ins=${skListJson.skills.length}, skill:ci-test-skill executed & deleted`);

  // 25. MCP Resources (skill://) & Prompts & Skill Tool Call
  const mcpResList = await api('/mcp', { body: { jsonrpc: '2.0', id: 10, method: 'resources/list', params: {} } });
  const mcpResJson = await mcpResList.json();
  assert.ok((mcpResJson.result?.resources || []).some(r => r.uri === 'skill://code-review'));

  const mcpResRead = await api('/mcp', { body: { jsonrpc: '2.0', id: 11, method: 'resources/read', params: { uri: 'skill://code-review' } } });
  assert.equal(mcpResRead.status, 200);

  const mcpPrompts = await api('/mcp', { body: { jsonrpc: '2.0', id: 12, method: 'prompts/list', params: {} } });
  const mcpPromptsJson = await mcpPrompts.json();
  assert.ok((mcpPromptsJson.result?.prompts || []).some(p => p.name === 'code-review'));

  const mcpSkillCall = await api('/mcp', {
    body: {
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'gateway_run_skill', arguments: { skill: 'bug-hunt', input: 'TypeError: x is undefined' } }
    }
  });
  assert.equal(mcpSkillCall.status, 200);
  console.log(`✓ MCP Resources & Prompts -> resources=${mcpResJson.result.resources.length}, prompts=${mcpPromptsJson.result.prompts.length}, gateway_run_skill=200`);

  // 26. Autonomous Server-Side Agent Loop (/v1/agent/run)
  const agentRun = await api('/v1/agent/run', {
    body: {
      prompt: 'Call the gateway_status tool right now and tell me whether Workers AI is active.',
      group: 'agent',
      useMcps: [],
      maxSteps: 3
    }
  });
  const agentText = await agentRun.text();
  assert.equal(agentRun.status, 200, `Agent run failed (${agentRun.status}): ${agentText}`);
  const agentJson = JSON.parse(agentText);
  assert.ok(agentJson.ok && agentJson.steps >= 1);
  console.log(`✓ Autonomous Agent Loop /v1/agent/run -> provider=${agentJson.provider} steps=${agentJson.steps} tools_called=${agentJson.toolTrace.length}`);

  // 27. $defs / $ref Tool Schema Resolution
  const refToolRes = await api('/v1/chat/completions', {
    body: {
      model: 'coding',
      no_cache: true,
      messages: [{ role: 'user', content: 'Say READY' }],
      tools: [{
        type: 'function',
        function: {
          name: 'apply_patch',
          description: 'Apply file patch',
          parameters: {
            $defs: {
              EditHunk: { type: 'object', properties: { line: { type: 'integer' } }, required: ['line'] }
            },
            type: 'object',
            properties: {
              hunk: { $ref: '#/$defs/EditHunk' }
            },
            required: ['hunk']
          }
        }
      }],
      max_tokens: 40
    }
  });
  assert.equal(refToolRes.status, 200);
  console.log(`✓ $defs/$ref Tool Schema Resolver -> status=200 (${refToolRes.headers.get('x-gateway-provider')})`);

  // 28. OpenCode 90-MCP-tool (~14k token) Stress Test across all 4 groups + Gemini array type fix
  const heavyTools = [];
  for (let i = 0; i < 90; i++) {
    heavyTools.push({
      type: 'function',
      function: {
        name: `mcp_${i % 9}_fn_${i}`,
        description: `MCP workspace tool ${i} with parameters.`,
        parameters: {
          $schema: 'http://json-schema.org/draft-07/schema#',
          type: 'object',
          additionalProperties: false,
          properties: {
            query: { type: ['string', 'null'] },
            limit: { type: 'integer' }
          },
          required: ['query']
        }
      }
    });
  }
  for (const grp of ['assistant', 'agent', 'coding', 'text']) {
    const r = await api('/v1/chat/completions', {
      body: {
        model: grp,
        stream: true,
        no_cache: true,
        messages: [
          { role: 'system', content: 'You are OpenCode with Plan mode and 9 MCP servers.' },
          { role: 'user', content: 'hi' }
        ],
        tools: heavyTools,
        tool_choice: 'auto',
        max_tokens: 80
      }
    });
    const txt = await r.text();
    assert.equal(r.status, 200, `90-tool OpenCode test failed for [${grp}] (${r.status}): ${txt.slice(0, 300)}`);
    console.log(`✓ 90-MCP-tool OpenCode [${grp}] -> provider=${r.headers.get('x-gateway-provider')} model=${r.headers.get('x-gateway-model')} latency=${r.headers.get('x-gateway-latency-ms')}ms`);
  }

  // 29. Smart Auto Mode (dynamic task switching under model="auto")
  const autoCases = [
    { label: 'greeting->text', expected: 'text', body: { model: 'auto', no_cache: true, messages: [{ role: 'user', content: 'hi' }], max_tokens: 15 } },
    { label: 'code->coding', expected: 'coding', body: { model: 'auto', no_cache: true, messages: [{ role: 'user', content: 'Fix this TypeScript bug in app.ts: TypeError undefined' }], max_tokens: 30 } },
    { label: 'mcp->agent', expected: 'agent', body: { model: 'auto', no_cache: true, messages: [{ role: 'user', content: 'Check status of my novel on novelland MCP server' }], tools: [{ type: 'function', function: { name: 'mcp_noveland_status', description: 'Get novel status', parameters: { type: 'object', properties: {} } } }], max_tokens: 30 } },
    { label: 'qa->assistant', expected: 'assistant', body: { model: 'auto', no_cache: true, messages: [{ role: 'user', content: 'Explain how photosynthesis works in simple terms.' }], max_tokens: 30 } }
  ];
  for (const tc of autoCases) {
    const r = await api('/v1/chat/completions', { body: tc.body });
    assert.equal(r.status, 200, `Auto mode failed for ${tc.label}: ${r.status}`);
    assert.equal(r.headers.get('x-gateway-auto-mode'), 'ON');
    assert.equal(r.headers.get('x-gateway-auto-task'), tc.expected, `Expected auto task ${tc.expected} for ${tc.label}`);
    console.log(`✓ Auto Mode [${tc.label}] -> task=${r.headers.get('x-gateway-auto-task')} (${r.headers.get('x-gateway-auto-reason')}) -> ${r.headers.get('x-gateway-provider')}/${r.headers.get('x-gateway-model')}`);
  }

  // 30. Strict @ai-sdk/openai-compatible SSE stream chunk validation with tool calls
  const streamCases = [
    { label: 'auto-agent-tools', model: 'auto' },
    { label: 'workers_ai-gpt-oss-120b', model: 'workers_ai:@cf/openai/gpt-oss-120b' }
  ];
  const sampleTools = [
    {
      type: 'function',
      function: {
        name: 'browser_find',
        description: 'Find elements on the current page matching a text query',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Text or selector to search for' }
          },
          required: ['query']
        }
      }
    }
  ];
  for (const sc of streamCases) {
    const r = await api('/v1/chat/completions', {
      body: {
        model: sc.model,
        stream: true,
        no_cache: true,
        max_tokens: 180,
        tools: sampleTools,
        messages: [
          { role: 'user', content: 'Call the browser_find tool with query "novel status" now.' }
        ]
      }
    });
    assert.equal(r.status, 200, `Stream tool test failed for ${sc.label}: ${r.status}`);
    const sseText = await r.text();
    const dataLines = sseText
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.startsWith('data:'))
      .map(l => l.slice(5).trim());
    assert.ok(dataLines.length >= 2, `Expected SSE data events for ${sc.label}`);
    assert.equal(dataLines[dataLines.length - 1], '[DONE]', `Expected [DONE] terminator for ${sc.label}`);

    let sawFinished = false;
    let chunkCount = 0;
    let sawToolCall = false;
    const validFinish = new Set(['stop', 'length', 'tool_calls', 'content_filter', null]);
    for (const payloadStr of dataLines) {
      if (payloadStr === '[DONE]') continue;
      const chunk = JSON.parse(payloadStr);
      chunkCount++;
      assert.equal(chunk.error, undefined, `Raw error chunk leaked in ${sc.label}: ${payloadStr}`);
      assert.equal(typeof chunk.id, 'string', `Missing string id in ${sc.label}`);
      assert.equal(chunk.object, 'chat.completion.chunk', `Bad chunk.object in ${sc.label}`);
      assert.ok(Number.isInteger(chunk.created), `Non-integer created in ${sc.label}`);
      assert.equal(typeof chunk.model, 'string', `Missing string model in ${sc.label}`);
      assert.ok(Array.isArray(chunk.choices), `Missing choices array in ${sc.label}`);
      if (chunk.usage !== undefined) {
        for (const k of Object.keys(chunk.usage)) {
          assert.equal(typeof chunk.usage[k], 'number', `Non-numeric usage.${k} in ${sc.label}`);
        }
      }
      if (sawFinished) {
        assert.equal(chunk.choices.length, 0, `Extra choice chunk emitted after finish_reason in ${sc.label}: ${payloadStr}`);
      }
      for (const ch of chunk.choices) {
        assert.ok(Number.isInteger(ch.index) && ch.index >= 0, `Invalid choice.index in ${sc.label}`);
        assert.ok(validFinish.has(ch.finish_reason), `Invalid finish_reason ${ch.finish_reason} in ${sc.label}`);
        if (ch.finish_reason !== null) sawFinished = true;
        if (ch.delta) {
          if (ch.delta.role !== undefined) assert.equal(ch.delta.role, 'assistant');
          if (ch.delta.content !== undefined) assert.equal(typeof ch.delta.content, 'string');
          if (ch.delta.reasoning_content !== undefined) assert.equal(typeof ch.delta.reasoning_content, 'string');
          if (ch.delta.reasoning !== undefined) assert.equal(typeof ch.delta.reasoning, 'string');
          if (ch.delta.tool_calls !== undefined) {
            assert.ok(Array.isArray(ch.delta.tool_calls));
            for (const tc of ch.delta.tool_calls) {
              sawToolCall = true;
              assert.ok(Number.isInteger(tc.index) && tc.index >= 0, `Invalid tool_call.index in ${sc.label}`);
              if (tc.id !== undefined) assert.equal(typeof tc.id, 'string');
              if (tc.type !== undefined) assert.equal(tc.type, 'function');
              if (tc.function !== undefined) {
                if (tc.function.name !== undefined) assert.equal(typeof tc.function.name, 'string');
                assert.equal(typeof tc.function.arguments, 'string', `tool_call function.arguments must be string in ${sc.label}`);
              }
            }
          }
        }
      }
    }
    console.log(`✓ SSE Schema [${sc.label}] -> provider=${r.headers.get('x-gateway-provider')} model=${r.headers.get('x-gateway-model')} chunks=${chunkCount} toolCalls=${sawToolCall}`);
  }

  // 31. SSE Pre-flight Validation & Fast-Failover (empty/non-SSE & hanging providers)
  {
    const t0 = Date.now();
    const r = await api('/v1/chat/completions', {
      body: {
        model: 'github:gpt-4o-mini',
        stream: true,
        no_cache: true,
        max_tokens: 20,
        messages: [{ role: 'user', content: 'Reply with: OK' }]
      }
    });
    assert.equal(r.status, 200);
    const bodyText = await r.text();
    const lines = bodyText.split('\n').map(l => l.trim()).filter(l => l.startsWith('data:'));
    const dataChunks = lines.filter(l => l !== 'data: [DONE]');
    assert.ok(dataChunks.length >= 1, `Expected failover SSE chunks when upstream is non-SSE, got ${dataChunks.length}`);
    assert.equal(lines[lines.length - 1], 'data: [DONE]');
    console.log(`✓ SSE Pre-flight Failover [github:gpt-4o-mini] -> ${r.headers.get('x-gateway-provider')}/${r.headers.get('x-gateway-model')} chunks=${dataChunks.length} (${Date.now() - t0}ms)`);
  }
  {
    const t0 = Date.now();
    const r = await api('/v1/chat/completions', {
      body: {
        model: 'nvidia:z-ai/glm-5.3-flash',
        stream: false,
        no_cache: true,
        max_tokens: 20,
        messages: [{ role: 'user', content: 'Reply with: OK' }]
      }
    });
    const elapsed = Date.now() - t0;
    assert.equal(r.status, 200);
    assert.ok(elapsed < 15000, `Expected fast-fail (<15s) on slow/hanging nvidia candidate, took ${elapsed}ms`);
    console.log(`✓ Fast-Fail Timeout Recovery [nvidia:z-ai/glm-5.3-flash] -> ${r.headers.get('x-gateway-provider')}/${r.headers.get('x-gateway-model')} (${elapsed}ms)`);
  }

  // 32. Tool Output Budget Floor (prevents 256-token truncation of reasoning/tool JSON) & /v1/models limits
  {
    const modRes = await api('/v1/models');
    assert.equal(modRes.status, 200);
    const modJson = await modRes.json();
    const autoEntry = modJson.data.find(m => m.id === 'auto');
    assert.ok(autoEntry?.context_length >= 32000 && autoEntry?.max_output_tokens >= 4096, 'Expected /v1/models limit metadata on auto');
    for (const grp of ['assistant', 'agent', 'coding', 'text', 'pics', 'video']) {
      assert.equal(modJson.data.some(m => m.id === grp), false, `Group ${grp} should not be listed in /v1/models`);
    }
    assert.ok(modJson.data.some(m => m.id.startsWith('groq:')) && modJson.data.some(m => m.id.startsWith('openrouter:')), 'Expected free provider models in /v1/models');

    const r = await api('/v1/chat/completions', {
      body: {
        model: 'agent',
        stream: true,
        no_cache: true,
        max_tokens: 256,
        tools: [
          {
            type: 'function',
            function: {
              name: 'question',
              description: 'Ask the user clarifying questions',
              parameters: {
                type: 'object',
                properties: {
                  questions: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        question: { type: 'string' },
                        header: { type: 'string' },
                        options: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              label: { type: 'string' },
                              description: { type: 'string' }
                            },
                            required: ['label', 'description']
                          }
                        }
                      },
                      required: ['question', 'header', 'options']
                    }
                  }
                },
                required: ['questions']
              }
            }
          }
        ],
        messages: [
          { role: 'user', content: 'Call the question tool with 2 detailed questions, each with 2 options (label+description).' }
        ]
      }
    });
    assert.equal(r.status, 200);
    const sse = await r.text();
    const events = sse
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.startsWith('data:') && l !== 'data: [DONE]')
      .map(l => JSON.parse(l.slice(5)));
    let argBuf = '';
    let lastFinish = null;
    for (const ev of events) {
      for (const ch of ev.choices || []) {
        if (ch.finish_reason) lastFinish = ch.finish_reason;
        for (const tc of ch.delta?.tool_calls || []) {
          if (tc.function?.arguments) argBuf += tc.function.arguments;
        }
      }
    }
    assert.notEqual(lastFinish, 'length', 'Tool call must not truncate with finish_reason=length under 256 input cap');
    const parsedArgs = JSON.parse(argBuf);
    assert.ok(Array.isArray(parsedArgs.questions) && parsedArgs.questions.length >= 1, 'Expected valid complete JSON args');
    console.log(`✓ Tool Output Floor [agent under max_tokens=256] -> provider=${r.headers.get('x-gateway-provider')} finish=${lastFinish} argBytes=${argBuf.length}`);
  }

  // 33. Orphan Tool-Call Repair, Complex allOf/const Schema & Guaranteed finish_reason
  for (const tcTarget of ['agent', 'cohere:command-a-plus-05-2026', 'puter:claude-opus-5-5']) {
    const r = await api('/v1/chat/completions', {
      body: {
        model: tcTarget,
        stream: true,
        no_cache: true,
        max_tokens: 180,
        tools: [
          {
            type: 'function',
            function: {
              name: 'mcp_file_fetch',
              description: 'Fetch file metadata or contents',
              parameters: {
                allOf: [
                  {
                    type: 'object',
                    properties: {
                      path: { type: 'string', description: 'Path to file' },
                      mode: { const: 'read' }
                    },
                    required: ['path', 'nonexistent_ghost_field']
                  }
                ]
              }
            }
          }
        ],
        messages: [
          { role: 'user', content: 'Check status.md' },
          {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'orphan_call_1', type: 'function', function: { name: 'mcp_file_fetch', arguments: '{"path":"status.md"}' } }]
          },
          { role: 'tool', tool_call_id: 'stray_unmatched_id', content: [{ type: 'text', text: 'stale output' }] },
          { role: 'user', content: 'Previous tool call failed. Call mcp_file_fetch with path="README.md" now.' }
        ]
      }
    });
    assert.equal(r.status, 200, `Orphan tool repair failed for ${tcTarget}: ${r.status}`);
    const sseText = await r.text();
    const lines = sseText.split('\n').map(l => l.trim()).filter(l => l.startsWith('data:'));
    assert.equal(lines[lines.length - 1], 'data: [DONE]', `Missing [DONE] for ${tcTarget}`);
    const chunks = lines.filter(l => l !== 'data: [DONE]').map(l => JSON.parse(l.slice(5)));
    const hasFinish = chunks.some(c => (c.choices || []).some(ch => ch.finish_reason !== null));
    assert.ok(hasFinish, `Stream ended without non-null finish_reason for ${tcTarget}`);
    console.log(`✓ Tool Continuity & finish_reason [${tcTarget}] -> actual=${r.headers.get('x-gateway-provider')}:${r.headers.get('x-gateway-model')} chunks=${chunks.length} finish=${hasFinish}`);
  }

  // 34. Core Skills, Kawaii Persona & Universal Tool-Call Adoptability
  {
    const skAll = await api('/v1/skills').then(r => r.json());
    assert.ok((skAll.skills || []).length >= 12, `Expected >=12 curated skills, got ${skAll.skills?.length}`);

    const persGet = await api('/v1/admin/persona');
    assert.equal(persGet.status, 200);
    const persJson = await persGet.json();
    assert.equal(persJson.persona?.defaultPersona, 'kawaii');

    const mathRes = await api('/v1/chat/completions', {
      body: {
        model: 'auto',
        no_cache: true,
        max_tokens: 220,
        messages: [{ role: 'user', content: 'Prove why sqrt(2) is irrational in 3 short sentences.' }]
      }
    });
    assert.equal(mathRes.status, 200);
    assert.equal(mathRes.headers.get('x-gateway-persona'), 'kawaii');
    assert.equal(mathRes.headers.get('x-gateway-skill'), 'math-logic');

    // Anthropic input_schema + dotted MCP tool name + object tool_choice restoration
    const uniRes = await api('/v1/chat/completions', {
      body: {
        model: 'auto',
        no_cache: true,
        max_tokens: 180,
        tools: [
          {
            name: 'browser_mcp.find_novel',
            description: 'Find novel status elements via browser MCP',
            input_schema: {
              type: 'object',
              properties: { query: { type: 'string' } },
              required: ['query']
            }
          }
        ],
        tool_choice: { type: 'tool', name: 'browser_mcp.find_novel' },
        messages: [{ role: 'user', content: 'Search for "Chapter 10" using the tool.' }]
      }
    });
    assert.equal(uniRes.status, 200, `Universal tool-call test failed: ${uniRes.status}`);
    const uniJson = await uniRes.json();
    const calledName = uniJson.choices?.[0]?.message?.tool_calls?.[0]?.function?.name;
    assert.equal(calledName, 'browser_mcp.find_novel', `Expected dotted MCP tool name restored, got ${calledName}`);
    console.log(`✓ Universal Skills (${skAll.skills.length}) + Kawaii Persona + Dotted/Anthropic Tool Adoption -> tool=${calledName}`);
  }

  // 35. Anti-Hallucination Verified Tool Gate + Fast reasoning_effort="low" Latency
  {
    const t0 = Date.now();
    const fastRes = await api('/v1/chat/completions', {
      body: {
        model: 'auto',
        stream: true,
        no_cache: true,
        max_tokens: 180,
        tools: [
          { type: 'function', function: { name: 'shell_exec', description: 'Run shell command', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } } },
          { type: 'function', function: { name: 'file_read', description: 'Read workspace file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } }
        ],
        messages: [{ role: 'user', content: 'Call file_read with path="README.md" right now.' }]
      }
    });
    assert.equal(fastRes.status, 200);
    const rawSse = await fastRes.text();
    const latency = Date.now() - t0;
    const chunks = rawSse.split('\n').map(l => l.trim()).filter(l => l.startsWith('data:') && l !== 'data: [DONE]').map(l => JSON.parse(l.slice(5)));
    const toolNames = chunks.flatMap(c => (c.choices || []).flatMap(ch => (ch.delta?.tool_calls || []).map(tc => tc.function?.name).filter(Boolean)));
    assert.ok(toolNames.length > 0 && toolNames.every(n => n === 'shell_exec' || n === 'file_read'), `Expected verified allowed tool call, got ${JSON.stringify(toolNames)}`);
    assert.ok(latency < 10000, `Expected fast reasoning tool turn <10s, took ${latency}ms`);
    console.log(`✓ Fast-Thinking & Verified Tool Gate [auto] -> provider=${fastRes.headers.get('x-gateway-provider')} model=${fastRes.headers.get('x-gateway-model')} tool=${toolNames[0]} (${latency}ms)`);
  }

  // 36. Cross-Client Compatibility: Responses API (/v1/responses), count_tokens, /v1/models/:id & Dynamic CORS
  {
    const corsRes = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://chat.example.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,x-stainless-timeout,anthropic-beta'
      }
    });
    assert.equal(corsRes.status, 204);
    assert.ok(corsRes.headers.get('access-control-allow-headers')?.includes('x-stainless-timeout'), 'CORS preflight must echo SDK headers');

    const modAuto = await api('/v1/models/auto');
    assert.equal(modAuto.status, 200);
    const modAutoJson = await modAuto.json();
    assert.equal(modAutoJson.id, 'auto');

    const tokRes = await api('/v1/messages/count_tokens', {
      body: { system: 'Helpful', messages: [{ role: 'user', content: 'Hello world from Claude Code!' }] }
    });
    assert.equal(tokRes.status, 200);
    const tokJson = await tokRes.json();
    assert.ok(tokJson.input_tokens > 0);

    const respJsonRes = await api('/v1/responses', {
      body: { model: 'auto', instructions: 'Reply concisely.', input: 'Say OK in one word.', max_output_tokens: 60 }
    });
    assert.equal(respJsonRes.status, 200);
    const respJson = await respJsonRes.json();
    assert.equal(respJson.object, 'response');
    assert.ok(Array.isArray(respJson.output) && respJson.output.length > 0);

    const respSseRes = await api('/v1/responses', {
      body: { model: 'auto', stream: true, input: 'Say HI once.', max_output_tokens: 60 }
    });
    assert.equal(respSseRes.status, 200);
    const respSseText = await respSseRes.text();
    assert.ok(respSseText.includes('event: response.completed'), 'Responses SSE must emit response.completed');
    console.log(`✓ Cross-Client Compatibility [CORS, /v1/models/auto, count_tokens=${tokJson.input_tokens}, /v1/responses JSON+SSE]`);
  }

  // 37. Strong Multi-Turn Intent Catching + Deep Analysis + Multi-System/Sanitized Schema Defense
  {
    const intentRes = await api('/v1/chat/completions', {
      body: {
        model: 'auto',
        no_cache: true,
        max_tokens: 180,
        messages: [
          { role: 'system', content: 'Client system prompt A.' },
          { role: 'developer', content: 'Client developer prompt B.' },
          { role: 'user', content: 'check my novel status in novel land' },
          { role: 'assistant', content: '' },
          { role: 'user', content: 'i mean novelland mcp server' }
        ]
      }
    });
    assert.equal(intentRes.status, 200);
    assert.equal(intentRes.headers.get('x-gateway-skill'), 'intent-analyst');

    const deepRes = await api('/v1/chat/completions', {
      body: {
        model: 'auto',
        no_cache: true,
        max_tokens: 200,
        messages: [
          { role: 'user', content: 'Analyze every scenario and root cause of failure modes in an edge proxy in 3 bullets.' }
        ]
      }
    });
    assert.equal(deepRes.status, 200);
    assert.equal(deepRes.headers.get('x-gateway-skill'), 'deep-analysis');
    console.log(`✓ Intent & Analysis Skills [intent-analyst + deep-analysis + multi-system sanitization]`);
  }

  // 38. Whole-Server Manager Control Plane (/v1/admin/manager + maintenance/endpoint switches + actions + MCP)
  {
    const getMgr = await api('/v1/admin/manager');
    assert.equal(getMgr.status, 200);
    const mgrInit = await getMgr.json();
    assert.ok(mgrInit.manager?.enabledEndpoints?.chat === true);

    try {
      // Enable maintenance mode -> non-admin inference returns 503 maintenance_mode
      const mOn = await api('/v1/admin/manager', { body: { maintenanceMode: true } });
      assert.equal(mOn.status, 200);
      const blocked = await api('/v1/chat/completions', {
        body: { model: 'auto', messages: [{ role: 'user', content: 'ping' }], max_tokens: 16 }
      });
      assert.equal(blocked.status, 503);
      const blockedJ = await blocked.json();
      assert.equal(blockedJ.error?.code, 'maintenance_mode');

      // Disable maintenance mode & disable only /v1/responses
      await api('/v1/admin/manager', { body: { maintenanceMode: false, enabledEndpoints: { responses: false } } });
      const epBlocked = await api('/v1/responses', { body: { model: 'auto', input: 'hi' } });
      assert.equal(epBlocked.status, 503);
      const epBlockedJ = await epBlocked.json();
      assert.equal(epBlockedJ.error?.code, 'endpoint_disabled');
    } finally {
      // Always restore defaults cleanly even if an assertion failed
      await api('/v1/admin/manager', { body: { maintenanceMode: false, enabledEndpoints: { responses: true } } });
    }

    const actFlush = await api('/v1/admin/manager/action', { body: { action: 'flush_cache' } });
    assert.equal(actFlush.status, 200);
    const actCool = await api('/v1/admin/manager/action', { body: { action: 'clear_cooldowns' } });
    assert.equal(actCool.status, 200);

    const mcpToolsR = await api('/mcp', { body: { jsonrpc: '2.0', id: 99, method: 'tools/list' } });
    assert.equal(mcpToolsR.status, 200);
    const mcpToolsJ = await mcpToolsR.json();
    const mcpNames = (mcpToolsJ.result?.tools || []).map(t => t.name);
    assert.ok(mcpNames.includes('gateway_manage_server') && mcpNames.includes('gateway_run_pipeline'));
    console.log(`✓ Whole-Server Manager [maintenance/endpoint gates, actions, MCP=${mcpNames.length} tools]`);
  }

  // 39. Smart Pipeline Management System (CRUD + Parallel Branches + JSON Stage + Run History)
  {
    const listR = await api('/v1/pipelines');
    assert.equal(listR.status, 200);
    const listJ = await listR.json();
    assert.ok((listJ.pipelines || []).length >= 4, `Expected >=4 built-in pipelines`);

    const pipeId = 'ci-smart-pipe';
    const createR = await api('/v1/pipelines', {
      body: {
        id: pipeId,
        name: 'CI Parallel + JSON Pipeline',
        description: 'Temporary CI pipeline',
        steps: [
          {
            id: 'fanout',
            type: 'parallel',
            branches: [
              { id: 'pros', group: 'text', maxTokens: 120, promptTemplate: 'Give 1 pro of: {{input}}' },
              { id: 'cons', group: 'text', maxTokens: 120, promptTemplate: 'Give 1 con of: {{input}}' }
            ]
          },
          {
            id: 'summary',
            type: 'json',
            group: 'agent',
            schema: { type: 'object', required: ['topic', 'verdict'], properties: { topic: { type: 'string' }, verdict: { type: 'string' } } },
            promptTemplate: 'Return JSON {topic, verdict} summarizing:\nTopic: {{input}}\nPoints:\n{{prev}}'
          }
        ]
      }
    });
    assert.equal(createR.status, 200);

    try {
      const runR = await api(`/v1/pipelines/${pipeId}/run`, {
        body: { input: 'Cloudflare Workers Edge Compute' }
      });
      assert.equal(runR.status, 200);
      const runJ = await runR.json();
      assert.equal(runJ.ok, true);
      assert.equal(runJ.stepsExecuted, 2);
      const parsedOut = JSON.parse(runJ.output);
      assert.ok(parsedOut.topic && parsedOut.verdict);

      const runsR = await api('/v1/admin/pipelines/runs');
      assert.equal(runsR.status, 200);
      const runsJ = await runsR.json();
      assert.ok((runsJ.runs || []).some(r => r.pipelineId === pipeId));
      console.log(`✓ Smart Pipeline System [built-ins=${listJ.pipelines.length}, ci-pipe 2-stage parallel+json in ${runJ.durationMs}ms]`);
    } finally {
      await api(`/v1/pipelines/${pipeId}`, { method: 'DELETE' });
    }
  }

  // 40. Server Evolution, Feature Synthesis & Unified Client Sync (/v1/sync/clients + /v1/admin/evolve/* + MCP gateway_evolve)
  {
    const syncRes = await api('/v1/sync/clients');
    assert.equal(syncRes.status, 200);
    const syncJson = await syncRes.json();
    assert.ok(syncJson.epoch >= 1 && syncJson.clients?.opencode?.models?.auto);
    assert.equal(syncJson.clients?.mcp?.toolsCount, 11);

    const cycRes = await api('/v1/admin/evolve/cycle', { method: 'POST', body: {} });
    assert.equal(cycRes.status, 200);
    const cycJson = await cycRes.json();
    assert.equal(cycJson.ok, true);
    assert.ok(cycJson.summary?.verifiedCount > 0);

    const synthRes = await api('/v1/admin/evolve/synthesize', {
      body: { kind: 'skill', goal: 'Database connection-pool exhaustion advisor', autoApply: false }
    });
    assert.equal(synthRes.status, 200);
    const synthJ = await synthRes.json();
    assert.equal(synthJ.ok, true);
    assert.equal(synthJ.proposal?.status, 'pending');
    const createdSkillId = synthJ.proposal?.payload?.id;

    try {
      const appRes = await api('/v1/admin/evolve/resolve', {
        body: { id: synthJ.proposal.id, decision: 'approve' }
      });
      assert.equal(appRes.status, 200);
      const appJ = await appRes.json();
      assert.equal(appJ.proposal?.status, 'approved');
      assert.equal(appJ.activated?.id, createdSkillId);
    } finally {
      if (createdSkillId) await api(`/v1/skills/${encodeURIComponent(createdSkillId)}`, { method: 'DELETE' });
    }

    const mcpEvo = await api('/mcp', {
      body: { jsonrpc: '2.0', id: 103, method: 'tools/call', params: { name: 'gateway_evolve', arguments: { mode: 'status' } } }
    });
    assert.equal(mcpEvo.status, 200);
    console.log(`✓ Evolution & Synthesis [epoch=${cycJson.epoch}, verified=${cycJson.summary.verifiedCount}, synth+approve=${createdSkillId}, clientSync=${syncJson.counts?.models} models]`);
  }

  // 41. Render Bridge Status + Durable Cron Schedule Manager (/v1/admin/schedules)
  {
    const rbRes = await api('/v1/admin/render/status');
    assert.equal(rbRes.status, 200);
    const rbJson = await rbRes.json();
    assert.equal(typeof rbJson.renderBridge?.enabled, 'boolean');

    const schedId = 'ci-cron-test';
    const scCreate = await api('/v1/admin/schedules', {
      body: {
        id: schedId,
        name: 'CI Evolve Tick',
        taskType: 'evolve_cycle',
        intervalMinutes: 60,
        enabled: false,
        notifyTelegram: false
      }
    });
    assert.equal(scCreate.status, 200);
    try {
      const scRun = await api(`/v1/admin/schedules/${schedId}/run`, { method: 'POST', body: {} });
      assert.equal(scRun.status, 200);
      const scRunJ = await scRun.json();
      assert.equal(scRunJ.ok, true);
    } finally {
      await api(`/v1/admin/schedules/${schedId}`, { method: 'DELETE' });
    }
    console.log(`✓ Render Bridge & Cron Scheduler [configured=${rbJson.renderBridge.configured}, schedule run-now OK]`);
  }

  // 42. Daily Novel Multi-Platform Publish-Prep Pack (Royal Road / ScribbleHub / Inkstone)
  {
    const pubRes = await api('/v1/admin/publish-prep', {
      body: {
        chapterNumber: 12,
        title: 'Crossroads at Dusk',
        content: 'The station lanterns flickered as Raman checked the switching lever.\n\nA cold wind carried the distant whistle down the dark valley.',
        authorNote: 'Thanks for reading! Next chapter drops tomorrow.',
        notifyTelegram: false
      }
    });
    assert.equal(pubRes.status, 200);
    const pubJ = await pubRes.json();
    assert.equal(pubJ.ok, true);
    assert.ok(pubJ.pack?.royalRoadHtml?.includes('<p>'), 'Missing Royal Road HTML');
    assert.ok(pubJ.pack?.scribbleHubHtml?.length > 20, 'Missing ScribbleHub HTML');
    assert.ok(pubJ.pack?.inkstoneText?.includes('switching lever'), 'Missing Inkstone text');
    console.log(`✓ Novel Publish-Prep Pack [Ch ${pubJ.pack.chapterNumber}, tags=${(pubJ.pack.tags || []).length}, duration=${pubJ.pack.durationMs}ms]`);
  }

  // 43. Modern WebApp UI, PWA Manifest & Interactive Telegram Bot Endpoints
  {
    const htmlHome = await fetch(`${baseUrl}/`, { headers: { Accept: 'text/html' } });
    assert.equal(htmlHome.status, 200);
    const homeBody = await htmlHome.text();
    assert.ok(homeBody.includes('Sentient Command Center') && homeBody.includes('sessionStorage'), 'Expected Command Center HTML at GET / with Accept: text/html');
    assert.ok(!homeBody.includes('shashikantkashyap900'), 'Command Center must not hardcode a personal endpoint');
    assert.ok(!homeBody.includes("localStorage.setItem('sentient_cc_token'"), 'Command Center must keep auth token in sessionStorage only');

    const appPage = await fetch(`${baseUrl}/app`);
    assert.equal(appPage.status, 200);
    const appBody = await appPage.text();
    assert.equal(appBody, homeBody, 'GET /app and browser GET / must serve the same Command Center page');

    const legacyStudio = await fetch(`${baseUrl}/dashboard`);
    assert.equal(legacyStudio.status, 200);
    const legacyBody = await legacyStudio.text();
    assert.ok(legacyBody.includes('chatMsgs') && legacyBody.includes('studioView'), 'Expected legacy Studio shell at GET /dashboard');

    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifestJson = await manifestRes.json();
    assert.ok(manifestJson.name && manifestJson.start_url === '/app', 'Invalid PWA manifest');

    const tgStatusRes = await api('/v1/admin/telegram/webhook');
    assert.equal(tgStatusRes.status, 200);
    const tgStatus = await tgStatusRes.json();
    assert.equal(tgStatus.ok, true);

    const tgBadSecret = await fetch(`${baseUrl}/telegram/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': 'invalid-secret-token-for-test',
      },
      body: JSON.stringify({ update_id: 1, message: { chat: { id: 1 }, text: '/start' } }),
    });
    const expectedTgStatus = tgStatus.configured ? 401 : 503;
    assert.equal(tgBadSecret.status, expectedTgStatus, `Expected ${expectedTgStatus} on invalid Telegram webhook secret, got ${tgBadSecret.status}`);
    console.log(`✓ WebApp UI (/ + /app + manifest) & Telegram Webhook Guard [tgConfigured=${!!tgStatus.configured}]`);
  }

  // 44. Unified Telemetry, Merged Debug Logs & Full-Stack Sync
  {
    const ingRes = await api('/v1/admin/logs/ingest', {
      body: { source: 'render', level: 'warn', group: 'probe', message: 'CI telemetry ingest smoke log' },
    });
    assert.equal(ingRes.status, 200);
    const ingJ = await ingRes.json();
    assert.equal(ingJ.ok, true);

    const telRes = await api('/v1/admin/telemetry?render=false&level=warn&source=render');
    assert.equal(telRes.status, 200);
    const telJ = await telRes.json();
    assert.equal(telJ.ok, true);
    assert.ok(typeof telJ.telemetry?.successRate === 'number', 'Missing telemetry.successRate');
    assert.ok((telJ.debugLogs || []).some(l => l.message.includes('CI telemetry ingest smoke log')), 'Missing ingested warn log in unified telemetry');

    const logsRes = await api('/v1/admin/logs?render=false&q=smoke');
    assert.equal(logsRes.status, 200);
    const logsJ = await logsRes.json();
    assert.ok((logsJ.logs || []).length >= 1, 'Expected filtered log result');

    const syncAllRes = await api('/v1/admin/sync/all', { method: 'POST', body: {} });
    assert.equal(syncAllRes.status, 200);
    const syncAllJ = await syncAllRes.json();
    assert.equal(syncAllJ.ok, true);
    assert.ok(syncAllJ.evolution?.epoch >= 1, 'Expected evolution epoch in sync/all');
    console.log(`✓ Unified Telemetry, Debug Logs & Sync/All [reqs=${telJ.telemetry.totalRequests}, success=${telJ.telemetry.successRate}%, evo=v${syncAllJ.evolution.epoch}]`);
  }

  // 45. Isolated Subsystems Heartbeat + Watcher AI Self-Heal + arXiv/GitHub Auto-Evolve
  {
    const wdStateRes = await api('/v1/admin/watchdog');
    assert.equal(wdStateRes.status, 200);
    const wdStateJ = await wdStateRes.json();
    assert.equal(wdStateJ.ok, true);
    assert.ok(wdStateJ.watchdog?.subsystems?.chat_router, 'Missing chat_router heartbeat');
    assert.ok(wdStateJ.watchdog?.subsystems?.mcp_hub, 'Missing mcp_hub heartbeat');
    assert.equal(wdStateJ.watchdog?.autopilot, true, 'Expected autopilot=true');

    let createdUpgradeId = null;
    try {
      const wdRunRes = await api('/v1/admin/watchdog/run', {
        method: 'POST',
        body: { trigger: 'ci', withAi: true, withResearch: true }
      });
      assert.equal(wdRunRes.status, 200);
      const wdRunJ = await wdRunRes.json();
      assert.equal(wdRunJ.ok, true);
      assert.ok(Array.isArray(wdRunJ.actions), 'Expected actions array from watchdog run');
      assert.ok(wdRunJ.research && Array.isArray(wdRunJ.research.arxivPapers) && Array.isArray(wdRunJ.research.githubUpdates), 'Expected arXiv & GitHub research digest');
      createdUpgradeId = wdRunJ.activatedUpgrade?.id || null;

      const revRes = await api('/v1/admin/watchdog/revive', {
        method: 'POST',
        body: { subsystem: 'all' }
      });
      assert.equal(revRes.status, 200);
      const revJ = await revRes.json();
      assert.equal(revJ.ok, true);

      console.log(`✓ Watchdog Heartbeats + Self-Heal + Research [arxiv=${wdRunJ.research.arxivPapers.length}, gh=${wdRunJ.research.githubUpdates.length}, actions=${wdRunJ.actions.length}]`);
    } finally {
      if (createdUpgradeId) {
        await api(`/v1/skills/${encodeURIComponent(createdUpgradeId)}`, { method: 'DELETE' }).catch(() => {});
      }
    }
  }

  // 46. Hardened MCP Client Discovery, Trust Policy, Enable/Disable & Capability Registry
  {
    const ssrfRes = await api('/v1/admin/mcps', {
      body: { id: 'ci-bad-mcp', url: 'http://127.0.0.1:9000/mcp' }
    });
    assert.equal(ssrfRes.status, 400, 'Expected SSRF local HTTP MCP URL to be rejected');

    const testMcpId = 'ci-self-mcp';
    try {
      if (baseUrl.startsWith('https://')) {
        const regRes = await api('/v1/admin/mcps', {
          body: {
            id: testMcpId,
            name: 'CI Self MCP',
            url: `${baseUrl}/mcp`,
            bearerToken: token,
            trustTier: 'standard',
            allowedTools: ['gateway_status', 'gateway_chat'],
            blockedTools: ['gateway_manage_server']
          }
        });
        assert.equal(regRes.status, 200);
        const regJ = await regRes.json();
        assert.equal(regJ.mcp?.trustTier, 'standard');

        const inspRes = await api(`/v1/admin/mcps/${testMcpId}/inspect`, { method: 'POST', body: {} });
        assert.equal(inspRes.status, 200);
        const inspJ = await inspRes.json();
        assert.equal(inspJ.ok, true);
        assert.ok((inspJ.mcp?.capabilities?.tools || []).length >= 5, 'Expected discovered MCP tools');
        assert.ok((inspJ.mcp?.capabilities?.resources || []).length >= 5, 'Expected discovered MCP resources');
        assert.ok((inspJ.mcp?.capabilities?.prompts || []).length >= 5, 'Expected discovered MCP prompts');
        const gwStatusTool = inspJ.mcp.capabilities.tools.find(t => t.name === 'gateway_status');
        assert.equal(gwStatusTool?.permitted, true);
        const blockedTool = inspJ.mcp.capabilities.tools.find(t => t.name === 'gateway_manage_server');
        assert.equal(blockedTool?.permitted, false);

        const capRes = await api('/v1/admin/mcps/capabilities');
        assert.equal(capRes.status, 200);
        const capJ = await capRes.json();
        assert.ok((capJ.tools || []).some(t => t.mcpId === testMcpId), 'Expected inspected MCP tools in capability registry');

        const togOff = await api(`/v1/admin/mcps/${testMcpId}/toggle`, { body: { enabled: false } });
        assert.equal(togOff.status, 200);
        assert.equal((await togOff.json()).mcp?.enabled, false);

        const togOn = await api(`/v1/admin/mcps/${testMcpId}/toggle`, { body: { enabled: true } });
        assert.equal(togOn.status, 200);
        assert.equal((await togOn.json()).mcp?.enabled, true);

        const refRes = await api(`/v1/admin/mcps/${testMcpId}/refresh`, { method: 'POST', body: {} });
        assert.equal(refRes.status, 200);

        console.log(`✓ Hardened MCP Client [tools=${inspJ.mcp.capabilities.tools.length}, resources=${inspJ.mcp.capabilities.resources.length}, prompts=${inspJ.mcp.capabilities.prompts.length}]`);
      } else {
        const capRes = await api('/v1/admin/mcps/capabilities');
        assert.equal(capRes.status, 200);
        console.log('✓ Hardened MCP Client [SSRF + capabilities guard OK]');
      }
    } finally {
      await api(`/v1/admin/mcps/${testMcpId}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  // 47. Dynamic Versioned Skills Engine (Semver, Least-Privilege Import, Toggle, Export & Rollback)
  {
    const verSkId = 'ci-versioned-skill';
    const impSkId = 'ci-imported-skill';
    try {
      const s1 = await api('/v1/skills', {
        body: {
          id: verSkId,
          name: 'CI Versioned Skill',
          group: 'agent',
          requiredPermissions: ['read', 'reversible'],
          requiredTools: ['web_fetch'],
          executionProcedure: '1. Inspect URL. 2. Validate output.',
          securityRestrictions: 'Read-only.',
          systemPrompt: 'V1 system instruction'
        }
      });
      assert.equal(s1.status, 200);
      const s1J = await s1.json();
      assert.equal(s1J.skill?.version, '1.0.0');

      const s2 = await api('/v1/skills', {
        body: {
          id: verSkId,
          name: 'CI Versioned Skill',
          group: 'agent',
          systemPrompt: 'V2 updated instruction'
        }
      });
      assert.equal(s2.status, 200);
      const s2J = await s2.json();
      assert.equal(s2J.skill?.version, '1.0.1');
      assert.ok((s2J.skill?.versions || []).length >= 1, 'Expected v1.0.0 in version history');

      const togOff = await api(`/v1/skills/${verSkId}/toggle`, { body: { enabled: false } });
      assert.equal(togOff.status, 200);
      assert.equal((await togOff.json()).skill?.enabled, false);

      const togOn = await api(`/v1/skills/${verSkId}/toggle`, { body: { enabled: true } });
      assert.equal(togOn.status, 200);
      assert.equal((await togOn.json()).skill?.enabled, true);

      const rb = await api(`/v1/skills/${verSkId}/rollback`, { body: { version: '1.0.0' } });
      assert.equal(rb.status, 200);
      const rbJ = await rb.json();
      assert.equal(rbJ.skill?.version, '1.0.0');
      assert.ok(rbJ.skill?.systemPrompt.includes('V1 system instruction'));

      // Least-privilege import test: imported skill cannot silently claim 'consequential'
      const imp = await api('/v1/skills/import', {
        body: {
          skill: {
            id: impSkId,
            name: 'Imported Analyst',
            requiredPermissions: ['read', 'consequential'],
            systemPrompt: 'Analyze reports safely.'
          }
        }
      });
      assert.equal(imp.status, 200);
      const impJ = await imp.json();
      assert.ok(!impJ.imported?.[0]?.requiredPermissions?.includes('consequential'), 'Imported skill must not escalate to consequential');

      const expRes = await api(`/v1/skills/${verSkId}/export`);
      assert.equal(expRes.status, 200);
      const expJ = await expRes.json();
      assert.equal(expJ.skill?.id, verSkId);

      const allSk = await api('/v1/skills?all=true').then(r => r.json());
      assert.ok((allSk.skills || []).length >= 22, `Expected >=22 built-in + custom skills, got ${allSk.skills?.length}`);

      console.log(`✓ Versioned Skills Engine [rollback=1.0.0, total=${allSk.skills.length}, importCap=OK]`);
    } finally {
      await api(`/v1/skills/${verSkId}`, { method: 'DELETE' }).catch(() => {});
      await api(`/v1/skills/${impSkId}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  // 48. Phase 3: SOUL Agentic DAG Execution Engine, Permission Gate & Approval Checkpoint
  {
    const exRes = await api('/v1/soul/execute', {
      body: {
        goal: 'Check gateway status and summarize with an approved consequential confirmation step',
        steps: [
          {
            id: 's1_status',
            title: 'Read gateway health status',
            kind: 'tool_call',
            toolName: 'gateway_status',
            args: {},
            dependsOn: [],
            riskLevel: 1
          },
          {
            id: 's2_reason',
            title: 'Prepare concise draft summary',
            kind: 'llm_reason',
            toolName: 'llm_reason',
            args: { prompt: 'Summarize in 1 line using status evidence.' },
            dependsOn: ['s1_status'],
            condition: 'on_previous_success',
            riskLevel: 2
          },
          {
            id: 's3_confirm',
            title: 'Confirm consequential publication step',
            kind: 'llm_reason',
            toolName: 'llm_reason',
            args: { prompt: 'Reply literally: APPROVED_VERIFIED' },
            dependsOn: ['s2_reason'],
            condition: 'on_previous_success',
            riskLevel: 3
          }
        ]
      }
    });
    assert.equal(exRes.status, 200);
    const exJ = await exRes.json();
    assert.equal(exJ.ok, true);
    const planId = exJ.plan?.id;
    assert.ok(planId, 'Missing plan.id');
    assert.equal(exJ.plan.status, 'awaiting_approval', `Expected awaiting_approval, got ${exJ.plan.status}`);
    assert.equal(exJ.plan.steps[0].status, 'verified');
    assert.equal(exJ.plan.steps[1].status, 'verified');
    assert.equal(exJ.plan.steps[2].status, 'awaiting_approval');

    const appRes = await api(`/v1/soul/runs/${planId}/approve`, {
      body: { stepId: 's3_confirm', decision: 'approve' }
    });
    assert.equal(appRes.status, 200);
    const appJ = await appRes.json();
    assert.equal(appJ.plan?.status, 'completed');
    assert.equal(appJ.plan?.steps?.[2]?.status, 'verified');

    const runsRes = await api('/v1/soul/runs');
    assert.equal(runsRes.status, 200);
    const runsJ = await runsRes.json();
    assert.ok((runsJ.runs || []).some(r => r.id === planId));
    assert.ok((runsJ.audit || []).length >= 2, 'Expected SOUL audit records');

    const polRes = await api('/v1/soul/policies');
    assert.equal(polRes.status, 200);

    console.log(`✓ SOUL Agentic DAG Engine [plan=${planId}, L3 pause->approve->verified, d1=${runsJ.d1Bound}]`);
  }

  // 49. Phase 4: Local Bridge Relay & Bluetooth Device Capability Registry
  {
    const testBridgeId = 'ci-android-bridge';
    const testBleId = 'ci-ble-headphones';
    try {
      const regRes = await api('/v1/bridge/register', {
        body: {
          id: testBridgeId,
          alias: 'CI Phone Bridge',
          platform: 'android',
          transport: 'hybrid',
          connected: true,
          supportedCommands: ['ble_scan', 'paired_list'],
          peripherals: [
            {
              id: testBleId,
              alias: 'WH-1000XM5 CI',
              platform: 'android',
              transport: 'ble',
              connected: false,
              batteryPct: 84,
              supportedServices: ['0000180f-0000-1000-8000-00805f9b34fb'],
              supportedCommands: ['status', 'gatt_read', 'connect', 'disconnect'],
              limitations: ['Proprietary Sony ANC level requires vendor app; BLE battery + A2DP status only']
            }
          ]
        }
      });
      assert.equal(regRes.status, 200);

      // Unsupported command must fail honestly with device limitation explanation
      const badCmd = await api('/v1/bridge/command', {
        body: { deviceId: testBleId, command: 'flash_firmware' }
      });
      assert.equal(badCmd.status, 400);
      const badJ = await badCmd.json();
      assert.ok(String(badJ.error?.message || '').includes('does not support command'));

      // Supported command queues -> poll -> verified result -> device state updated
      const okCmd = await api('/v1/bridge/command', {
        body: { deviceId: testBleId, command: 'connect' }
      });
      assert.equal(okCmd.status, 200);
      const cmdId = (await okCmd.json()).command?.id;
      assert.ok(cmdId, 'Expected queued bridge command id');

      const pollRes = await api(`/v1/bridge/poll?bridgeId=${encodeURIComponent(testBridgeId)}`);
      assert.equal(pollRes.status, 200);
      const pollJ = await pollRes.json();
      assert.ok((pollJ.commands || []).some(c => c.id === cmdId), 'Bridge should receive dispatched command');

      const repRes = await api('/v1/bridge/result', {
        body: {
          cmdId,
          ok: true,
          evidence: 'BluetoothProfile.A2DP connected to WH-1000XM5 CI',
          deviceStateUpdate: { connected: true, status: 'connected', batteryPct: 83 }
        }
      });
      assert.equal(repRes.status, 200);
      assert.equal((await repRes.json()).command?.status, 'verified');

      const devList = await api('/v1/bridge/devices').then(r => r.json());
      const bleDev = (devList.devices || []).find(d => d.id === testBleId);
      assert.equal(bleDev?.connected, true);

      console.log(`✓ Local Bridge & Device Capability Registry [ble=${testBleId}, capCheck=OK, cmd=${cmdId}->verified]`);
    } finally {
      await api(`/v1/bridge/devices/${testBridgeId}`, { method: 'DELETE' }).catch(() => {});
      await api(`/v1/bridge/devices/${testBleId}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  console.log('\nAll gateway checks passed!');
}

run().catch(err => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
