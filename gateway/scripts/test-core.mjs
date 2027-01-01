#!/usr/bin/env node
/**
 * Core tests for Sentient Inference: fake upstream server, zero network.
 * Run: node scripts/test-core.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker from '../src/worker.js';
import { resetStoreCache, STATE_KEY, KEYS_KEY } from '../src/core/state.js';
import { loadDotEnvFile, updateDotEnvFile } from './env-helper.mjs';

const TOKEN = 'test-gateway-token-12345';
let passed = 0;

function ok(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  passed++;
}
function eq(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`FAIL: ${msg} — got ${a}, expected ${b}`);
  passed++;
}
function includes(haystack, needle, msg) {
  ok(String(haystack).includes(needle), `${msg} (missing ${JSON.stringify(needle)})`);
}
function excludes(haystack, needle, msg) {
  ok(!String(haystack).includes(needle), `${msg} (found ${JSON.stringify(needle)})`);
}

// ---------- Fake upstream server ----------
const upstream = { requests: [] };
const server = http.createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  let body = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
  const url = new URL(req.url, 'http://127.0.0.1');
  upstream.requests.push({
    method: req.method,
    path: url.pathname,
    query: url.search,
    headers: req.headers,
    body
  });
  const send = (status, obj, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(obj));
  };
  const streamHead = () => res.writeHead(200, { 'content-type': 'text/event-stream' });
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const model = body?.model || '';

  if (url.pathname === '/openai/v1/chat/completions') {
    if (body?.stream) {
      streamHead();
      if (model === 'stream-tool-model') {
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-tool', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '' } }] }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-tool', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"city":' } }] }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-tool', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"Paris"}' } }] }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'chatcmpl-tool', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.write(`data: ${JSON.stringify({ id: 'chatcmpl-stream', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { role: 'assistant', content: 'stream-ok' }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id: 'chatcmpl-stream', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    if (model === 'fail-first-key' && bearer === 'key-rate-limited') {
      return send(429, { error: { message: 'rate limited' } }, { 'retry-after': '5' });
    }
    if (model === 'dead-model') return send(500, { error: { message: 'provider exploded' } });
    if (model === 'auto-a') return send(429, { error: { message: 'candidate quota exhausted' } }, { 'retry-after': '60' });
    if (model === 'auto-b') return send(500, { error: { message: 'candidate exploded' } });
    if (model === 'shared' && bearer.startsWith('p1')) return send(401, { error: { message: 'bad p1 key' } });
    if (model === 'group-fail' && bearer.startsWith('g1')) return send(401, { error: { message: 'bad g1 key' } });
    if (model === 'probe-paid') return send(402, { error: { message: 'payment required' } });
    if (model === 'probe-429') return send(429, { error: { message: 'quota' } }, { 'retry-after': '60' });
    if (model === 'probe-401') return send(401, { error: { message: 'bad key' } });
    if (model === 'probe-costly') {
      return send(200, {
        id: 'chatcmpl-cost',
        object: 'chat.completion',
        created: 1,
        model,
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      }, { 'x-litellm-response-cost': '0.002' });
    }
    return send(200, {
      id: 'chatcmpl-1',
      object: 'chat.completion',
      created: 1,
      model,
      choices: [{ index: 0, message: { role: 'assistant', content: `ok:${model}:${bearer}` }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
    }, { 'x-ratelimit-remaining-requests': '9' });
  }

  if (url.pathname === '/probe/v1/models') {
    return send(200, {
      data: [
        { id: 'tag-free:free' },
        { id: 'priced-paid', pricing: { prompt: '0.000002', completion: '0.000002' } },
        { id: 'zero-price', pricing: { prompt: '0', completion: '0' } }
      ]
    });
  }
  if (url.pathname === '/probe/v1/chat/completions') {
    if (model === 'probe-paid') return send(402, { error: { message: 'payment required' } });
    if (model === 'probe-429') return send(429, { error: { message: 'quota' } }, { 'retry-after': '60' });
    if (model === 'probe-401') return send(401, { error: { message: 'bad key' } });
    if (model === 'probe-costly') {
      return send(200, {
        id: 'x', object: 'chat.completion', created: 1, model,
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      }, { 'x-litellm-response-cost': '0.002' });
    }
    return send(200, {
      id: 'x', object: 'chat.completion', created: 1, model,
      choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
    });
  }

  if (url.pathname === '/anthropic/v1/messages') {
    if (body?.stream) {
      streamHead();
      if (model === 'claude-tool') {
        res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'msg_tool', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 4, output_tokens: 0 } } })}\n\n`);
        res.write(`event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_weather', input: {} } })}\n\n`);
        res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"city":' } })}\n\n`);
        res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '"Paris"}' } })}\n\n`);
        res.write(`event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}\n\n`);
        res.write(`event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 3 } })}\n\n`);
        res.write(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
        res.end();
        return;
      }
      res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'msg_s', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 4, output_tokens: 0 } } })}\n\n`);
      res.write(`event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })}\n\n`);
      res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'anth-stream' } })}\n\n`);
      res.write(`event: content_block_stop\ndata: ${JSON.stringify({ type: 'content_block_stop', index: 0 })}\n\n`);
      res.write(`event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } })}\n\n`);
      res.write(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
      res.end();
      return;
    }
    if (model === 'claude-tool') {
      return send(200, {
        id: 'msg_tool',
        type: 'message',
        role: 'assistant',
        model,
        content: [{ type: 'tool_use', id: 'toolu_1', name: 'get_weather', input: { city: 'Paris' } }],
        stop_reason: 'tool_use',
        stop_sequence: null,
        usage: { input_tokens: 4, output_tokens: 3 }
      }, { 'anthropic-version': '2023-06-01' });
    }
    return send(200, {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model,
      content: [{ type: 'text', text: 'anthropic-ok' }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 4, output_tokens: 2 }
    }, { 'anthropic-version': '2023-06-01' });
  }

  const gemMatch = /^\/gemini\/v1beta\/models\/([^:]+):(generateContent|streamGenerateContent)$/.exec(url.pathname);
  if (gemMatch) {
    const action = gemMatch[2];
    const gemModel = decodeURIComponent(gemMatch[1]);
    if (action === 'streamGenerateContent') {
      streamHead();
      if (gemModel === 'gemini-tool') {
        res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { name: 'get_weather', args: { city: 'Paris' } } }] } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 } })}\n\n`);
        res.end();
        return;
      }
      res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'gem-stream' }] } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 } })}\n\n`);
      res.end();
      return;
    }
    if (gemModel === 'gemini-tool') {
      return send(200, {
        candidates: [{ content: { parts: [{ functionCall: { name: 'get_weather', args: { city: 'Paris' } } }] }, finishReason: 'STOP' }],
        modelVersion: gemModel,
        usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 }
      });
    }
    return send(200, {
      candidates: [{ content: { parts: [{ text: 'gemini-ok' }] }, finishReason: 'STOP' }],
      modelVersion: gemModel,
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 }
    });
  }

  return send(404, { error: { message: `unknown fake route ${url.pathname}` } });
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

// ---------- Helpers ----------
function createKv() {
  const data = new Map();
  return {
    data,
    async get(key, type) {
      if (!data.has(key)) return null;
      const value = data.get(key);
      return type === 'json' ? JSON.parse(value) : value;
    },
    async put(key, value) { data.set(String(key), String(value)); },
    async delete(key) { data.delete(String(key)); }
  };
}
function localEnv(extra = {}) {
  const writes = {};
  const env = {
    GATEWAY_TOKEN: TOKEN,
    LOCAL_MODE: '1',
    ALLOW_INSECURE_CUSTOM: '1',
    ...extra
  };
  env.__writeEnv = async (name, value) => {
    env[name] = value;
    writes[name] = value;
  };
  env.__writes = writes;
  return env;
}
function cloudEnv(extra = {}) {
  return {
    GATEWAY_TOKEN: TOKEN,
    ALLOW_INSECURE_CUSTOM: '1',
    GATEWAY_KV: createKv(),
    ...extra
  };
}

async function call(env, urlPath, opts = {}) {
  const { method = 'GET', body, token = TOKEN, headers = {} } = opts;
  const reqHeaders = { ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) {
    reqHeaders['Content-Type'] = 'application/json';
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const response = await worker.fetch(new Request(`http://gateway.test${urlPath}`, {
    method,
    headers: reqHeaders,
    body: payload
  }), env);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: response.status, headers: response.headers, text, json };
}

async function addProvider(env, spec) {
  const res = await call(env, '/v1/admin/providers', { method: 'PUT', body: spec });
  eq(res.status, 200, `add provider ${spec.id} (${res.text.slice(0, 200)})`);
  ok(Array.isArray(res.json.providers) && res.json.providers.length === 1, `provider ${spec.id} returned`);
  return res.json.providers[0];
}
async function setKeys(env, provider, group, keys) {
  const res = await call(env, '/v1/admin/keys', { method: 'PUT', body: { provider, group, keys } });
  eq(res.status, 200, `set keys ${provider}/${group}`);
  return res.json;
}
async function saveGroup(env, provider, group, patch) {
  const res = await call(env, '/v1/admin/groups', { method: 'PUT', body: { provider, group, ...patch } });
  eq(res.status, 200, `save group ${provider}/${group}`);
  return res.json;
}
function chat(env, model, extra = {}, opts = {}) {
  return call(env, '/v1/chat/completions', {
    method: 'POST',
    body: { model, messages: [{ role: 'user', content: 'hi' }], ...extra },
    ...opts
  });
}

// ---------- Tests ----------
async function testPublicAndAuth() {
  const env = localEnv();
  let res = await call(env, '/health', { token: null });
  eq(res.status, 200, '/health 200');
  eq(res.json.ok, true, '/health ok');
  eq(res.json.name, 'Sentient Inference', '/health name');
  eq(res.json.mode, 'local', '/health local mode');

  res = await call(env, '/', { token: null, headers: { Accept: 'text/html' } });
  eq(res.status, 200, 'Command Center at / 200');
  includes(res.headers.get('content-type'), 'text/html', '/ html content type');
  includes(res.text, 'Sentient Command Center', 'Command Center title');
  includes(res.text, 'sessionStorage', 'token stored in sessionStorage');
  excludes(res.text, 'localStorage', 'no localStorage token use');
  excludes(res.text, TOKEN, 'no gateway token embedded in HTML');
  includes(res.text, 'Providers & Groups', 'Command Center tabs present');
  includes(res.text, 'Model Catalog', 'catalog tab present');
  const homeHtml = res.text;

  res = await call(env, '/app', { token: null });
  eq(res.status, 200, '/app 200');
  eq(res.text, homeHtml, '/app serves same Command Center HTML');

  res = await call(env, '/', { token: null, headers: { Accept: 'application/json' } });
  eq(res.status, 200, 'root JSON health 200');
  eq(res.json.name, 'Sentient Inference', 'root JSON health shape');

  res = await call(env, '/v1/models', { token: null });
  eq(res.status, 401, 'models requires auth');
  res = await call(env, '/v1/models');
  eq(res.status, 200, 'models auth 200');
  eq(res.json.object, 'list', 'models list object');
  ok(Array.isArray(res.json.data), 'models data array');
  res = await call(env, '/v1/models?tier=bogus');
  eq(res.status, 400, 'invalid tier 400');

  res = await call(env, '/v1/models/openai/gpt-oss-120b');
  eq(res.status, 503, 'hidden model detail 503');
  eq(res.json.error.code, 'model_unavailable', 'hidden model detail code');
  res = await call(env, '/v1/models/does-not-exist');
  eq(res.status, 404, 'unknown model detail 404');
  res = await call(env, '/v1/models');
  ok(res.json.data.length === 0 || res.json.data[0].id === 'auto', 'auto is listed first when models exist');

  res = await call(env, '/auth/token', { method: 'POST', token: null, body: { token: 'wrong' } });
  eq(res.status, 401, 'wrong token rejected');
  res = await call(env, '/auth/token', { method: 'POST', token: null, body: { token: TOKEN } });
  eq(res.status, 200, 'valid token accepted');
  res = await call(env, '/auth/me', { token: null });
  eq(res.status, 401, 'auth/me requires auth');
  res = await call(env, '/auth/me');
  eq(res.status, 200, 'auth/me ok');
  eq(res.json.role, 'admin', 'auth/me admin role');

  res = await call(env, '/v1/status', { token: null });
  eq(res.status, 401, 'status requires auth');
  res = await call(env, '/v1/status');
  eq(res.status, 200, 'status 200');
  eq(res.json.ok, true, 'status ok');
  eq(res.json.models.hidden > 0, true, 'status hidden model count');

  res = await call(env, '/v1/admin/overview', { token: null });
  eq(res.status, 401, 'admin overview requires auth');
  res = await call(env, '/v1/admin/overview');
  eq(res.status, 200, 'admin overview 200');
  eq(res.json.mode, 'local', 'overview mode local');
  ok(res.json.providers.total >= 45, 'seed catalog providers present');
  excludes(res.text, TOKEN, 'overview does not leak gateway token');

  for (const legacyPath of ['/dashboard', '/mcp', '/v1/research', '/v1/agent/run', '/v1/memory']) {
    res = await call(env, legacyPath);
    eq(res.status, 404, `legacy endpoint removed: ${legacyPath}`);
  }

  res = await call(env, '/v1/admin/settings');
  eq(res.status, 200, 'settings 200');
  eq(res.json.settings.mode, 'local', 'settings mode');
}

async function testKeysLocalAndCloud() {
  // Local mode writes env / .env writer
  const local = localEnv();
  let res = await call(local, '/v1/admin/keys', {
    method: 'PUT',
    body: { provider: 'groq', group: 'free', keys: ['sk-local-1111', 'sk-local-2222'] }
  });
  eq(res.status, 200, 'local keys save 200');
  eq(res.json.mode, 'local', 'local keys save mode');
  eq(res.json.count, 2, 'local key count');
  eq(res.json.masked, ['…1111', '…2222'], 'local keys masked');
  excludes(res.text, 'sk-local-1111', 'local response does not leak key');
  excludes(res.text, 'sk-local-2222', 'local response does not leak second key');
  eq(local.__writes.GROQ_KEYS, 'sk-local-1111,sk-local-2222', 'local writer receives env line');
  eq(local.GROQ_KEYS, 'sk-local-1111,sk-local-2222', 'local env hot-reloaded');

  res = await call(local, '/v1/admin/keys');
  let group = res.json.groups.find(g => g.provider === 'groq' && g.group === 'free');
  eq(group.keySource, 'env', 'local key source env');
  eq(group.keys.length, 2, 'local keys listed');
  eq(group.keys[0].masked, '…1111', 'masked list uses suffix');
  ok(!('secret' in group.keys[0]), 'keys response has no secret property');
  excludes(res.text, 'sk-local-1111', 'GET keys does not leak full key');

  res = await call(local, '/v1/admin/providers');
  excludes(res.text, 'sk-local-1111', 'providers view does not leak key');
  const groq = res.json.providers.find(p => p.id === 'groq');
  eq(groq.groups.find(g => g.name === 'free').keyCount, 2, 'provider view key count');

  res = await call(local, '/v1/admin/keys/groq/free', { method: 'DELETE' });
  eq(res.status, 200, 'delete local keys 200');
  eq(local.__writes.GROQ_KEYS, '', 'local writer clears env');
  eq(local.GROQ_KEYS, '', 'local env cleared');
  res = await call(local, '/v1/admin/keys');
  group = res.json.groups.find(g => g.provider === 'groq' && g.group === 'free');
  eq(group.keys.length, 0, 'local keys empty after clear');

  // Local .env file writer preserves comments and other vars
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentient-env-test-'));
  const envFile = path.join(tmpDir, '.env');
  fs.writeFileSync(envFile, '# top comment\nGATEWAY_TOKEN=abc\nGROQ_KEYS=old\nENABLE_PAID=0\n', 'utf8');
  updateDotEnvFile(envFile, { GROQ_KEYS: 'k1,k2', NEW_VAL: 'has space', ENABLE_PAID: '' });
  const envText = fs.readFileSync(envFile, 'utf8');
  includes(envText, '# top comment', '.env comment preserved');
  includes(envText, 'GATEWAY_TOKEN=abc', '.env unrelated var preserved');
  includes(envText, 'GROQ_KEYS=k1,k2', '.env key replaced');
  includes(envText, 'NEW_VAL="has space"', '.env new quoted var appended');
  includes(envText, 'ENABLE_PAID=\n', '.env cleared var');
  const parsed = loadDotEnvFile(envFile);
  eq(parsed.GROQ_KEYS, 'k1,k2', '.env parsed keys');
  eq(parsed.NEW_VAL, 'has space', '.env parsed quoted');
  eq(parsed.ENABLE_PAID, '', '.env parsed empty');
  fs.rmSync(tmpDir, { recursive: true, force: true });

  // Cloud mode uses KV override and survives store cache reset
  const cloud = cloudEnv();
  res = await call(cloud, '/v1/admin/keys', {
    method: 'PUT',
    body: { provider: 'groq', group: 'free', keys: ['sk-cloud-3333', 'sk-cloud-4444'] }
  });
  eq(res.status, 200, 'cloud keys save 200');
  eq(res.json.mode, 'cloudflare', 'cloud keys save mode');
  eq(res.json.masked, ['…3333', '…4444'], 'cloud keys masked');
  excludes(res.text, 'sk-cloud-3333', 'cloud response does not leak key');
  eq(cloud.GROQ_KEYS, undefined, 'cloud does not mutate env');
  ok(cloud.GATEWAY_KV.data.has(KEYS_KEY), 'cloud key override persisted in KV');
  includes(cloud.GATEWAY_KV.data.get(KEYS_KEY), 'sk-cloud-3333', 'KV holds override in env-var map');

  resetStoreCache(cloud);
  res = await call(cloud, '/v1/admin/keys');
  group = res.json.groups.find(g => g.provider === 'groq' && g.group === 'free');
  eq(group.keySource, 'override', 'cloud key source override after reload');
  eq(group.keys.length, 2, 'cloud keys reloaded');
  excludes(res.text, 'sk-cloud-3333', 'cloud reload hides keys');

  res = await call(cloud, '/v1/admin/keys/groq/free', { method: 'DELETE' });
  eq(res.status, 200, 'cloud keys clear 200');
  ok(!cloud.GATEWAY_KV.data.has(KEYS_KEY), 'cloud KV key removed after clear');
  res = await call(cloud, '/v1/admin/keys');
  group = res.json.groups.find(g => g.provider === 'groq' && g.group === 'free');
  eq(group.keys.length, 0, 'cloud keys empty after clear');

  // Cloud insecure custom endpoint rejected unless explicitly allowed
  const secureCloud = { GATEWAY_TOKEN: TOKEN, GATEWAY_KV: createKv() };
  res = await call(secureCloud, '/v1/admin/providers', {
    method: 'PUT',
    body: { id: 'insecure', protocol: 'openai', baseUrl: 'http://127.0.0.1:1234/v1', models: [{ id: 'm', tier: 'free' }] }
  });
  eq(res.status, 400, 'cloud insecure custom endpoint rejected');
  eq(res.json.error.code, 'insecure_custom_url', 'insecure custom error code');

  res = await call(local, '/v1/admin/providers', {
    method: 'PUT',
    body: { id: 'Bad Id!', protocol: 'openai', baseUrl: 'https://example.com/v1' }
  });
  eq(res.status, 400, 'invalid provider id rejected');
  res = await call(local, '/v1/admin/providers', {
    method: 'PUT',
    body: { id: 'badproto', protocol: 'ftp', baseUrl: 'https://example.com/v1' }
  });
  eq(res.status, 400, 'invalid protocol rejected');
}

async function testFailoverQuotaPaid() {
  const env = cloudEnv();
  await addProvider(env, {
    id: 'p1', label: 'P1', protocol: 'openai', baseUrl: `${ORIGIN}/openai/v1`,
    models: [{ id: 'shared', tier: 'free' }],
    groups: [{ name: 'free', env: 'P1_KEYS', allowedTiers: 'free' }]
  });
  await addProvider(env, {
    id: 'p2', label: 'P2', protocol: 'openai', baseUrl: `${ORIGIN}/openai/v1`,
    models: [{ id: 'shared', tier: 'free' }],
    groups: [{ name: 'free', env: 'P2_KEYS', allowedTiers: 'free' }]
  });
  await addProvider(env, {
    id: 'stack', label: 'Stack', protocol: 'openai', baseUrl: `${ORIGIN}/openai/v1`,
    models: [{ id: 'fail-first-key', tier: 'free' }],
    groups: [{ name: 'free', env: 'STACK_KEYS', allowedTiers: 'free' }]
  });
  await addProvider(env, {
    id: 'grouptest', label: 'GroupTest', protocol: 'openai', baseUrl: `${ORIGIN}/openai/v1`,
    models: [{ id: 'group-fail', tier: 'free' }],
    groups: [
      { name: 'g1', env: 'GT_G1_KEYS', allowedTiers: 'free' },
      { name: 'g2', env: 'GT_G2_KEYS', allowedTiers: 'free' }
    ]
  });
  await addProvider(env, {
    id: 'quota', label: 'Quota', protocol: 'openai', baseUrl: `${ORIGIN}/openai/v1`,
    models: [{ id: 'quota-model', tier: 'free' }],
    groups: [{ name: 'free', env: 'QUOTA_KEYS', allowedTiers: 'free' }]
  });
  await addProvider(env, {
    id: 'paidprov', label: 'Paid', protocol: 'openai', baseUrl: `${ORIGIN}/openai/v1`,
    models: [{ id: 'paid-model', tier: 'paid' }],
    groups: [{ name: 'free', env: 'PAID_KEYS', allowedTiers: 'paid' }]
  });
  await addProvider(env, {
    id: 'failprov', label: 'FailProv', protocol: 'openai', baseUrl: `${ORIGIN}/openai/v1`,
    models: [{ id: 'dead-model', tier: 'free' }],
    groups: [{ name: 'free', env: 'DEAD_KEYS', allowedTiers: 'free' }]
  });

  await setKeys(env, 'p1', 'free', ['p1-key']);
  await setKeys(env, 'p2', 'free', ['p2-key']);
  await setKeys(env, 'stack', 'free', ['key-rate-limited', 'key-good']);
  await setKeys(env, 'grouptest', 'g1', ['g1-bad']);
  await setKeys(env, 'grouptest', 'g2', ['g2-good']);
  await setKeys(env, 'quota', 'free', ['quota-key']);
  await setKeys(env, 'paidprov', 'free', ['paid-key']);
  await setKeys(env, 'failprov', 'free', ['dead-key']);
  await saveGroup(env, 'quota', 'free', { quotaLimit: 1 });

  let res = await call(env, '/v1/admin/routing', {
    method: 'PUT',
    body: { providerOrder: ['failprov', 'p1', 'p2', 'stack', 'grouptest', 'quota', 'paidprov'] }
  });
  eq(res.status, 200, 'routing order saved');
  eq(res.json.routing.providerOrder[0], 'failprov', 'routing order stored');

  // Provider failover: p1 key returns 401 -> exhausted, p2 serves shared
  res = await chat(env, 'shared');
  eq(res.status, 200, 'provider failover success');
  eq(res.headers.get('x-sentient-provider'), 'p2', 'provider failover header p2');
  includes(res.json.choices[0].message.content, 'p2-key', 'p2 key served request');

  res = await call(env, '/v1/models/shared');
  eq(res.status, 200, 'visible shared model detail');
  ok(res.json.providers.some(p => p.provider === 'p2'), 'shared model providers includes p2');

  res = await call(env, '/v1/admin/quota');
  let p1Group = res.json.groups.find(g => g.provider === 'p1' && g.group === 'free');
  eq(p1Group.keys[0].state, 'exhausted', 'p1 key marked exhausted');
  eq(p1Group.keys[0].reason, 'http_401', 'p1 key reason 401');

  // Qualified provider/model targeting
  res = await chat(env, 'p2/shared');
  eq(res.status, 200, 'qualified model success');
  eq(res.headers.get('x-sentient-provider'), 'p2', 'qualified model provider');
  res = await call(env, '/v1/models/p2/shared');
  eq(res.status, 200, 'qualified model detail');

  // Unlimited stacked keys in one group: 429 cools down key 0, key 1 succeeds
  res = await chat(env, 'fail-first-key');
  eq(res.status, 200, 'stacked key failover success');
  eq(res.headers.get('x-sentient-provider'), 'stack', 'stacked key provider');
  eq(res.headers.get('x-sentient-key-index'), '1', 'stacked key index 1');
  includes(res.json.choices[0].message.content, 'key-good', 'second stacked key served');
  res = await call(env, '/v1/admin/quota');
  const stackGroup = res.json.groups.find(g => g.provider === 'stack' && g.group === 'free');
  eq(stackGroup.keys[0].state, 'cooldown', '429 key in cooldown');
  eq(stackGroup.keys[1].state, 'active', 'second key active');
  ok(stackGroup.keys[0].cooldownUntil > Date.now(), 'cooldownUntil in future');

  // Group failover inside provider: g1 key 401 -> g2 serves
  res = await chat(env, 'group-fail');
  eq(res.status, 200, 'group failover success');
  eq(res.headers.get('x-sentient-provider'), 'grouptest', 'group failover provider');
  eq(res.headers.get('x-sentient-group'), 'g2', 'group failover g2');
  res = await call(env, '/v1/admin/quota');
  const g1 = res.json.groups.find(g => g.provider === 'grouptest' && g.group === 'g1');
  eq(g1.keys[0].state, 'exhausted', 'g1 key exhausted');

  // Quota exhaustion hides model and rejects, reset-state restores
  res = await chat(env, 'quota-model');
  eq(res.status, 200, 'quota first request ok');
  res = await chat(env, 'quota-model');
  eq(res.status, 503, 'quota exhausted request 503');
  eq(res.json.error.code, 'model_unavailable', 'quota exhausted code');
  ok((res.json.error.reasons || []).some(r => r.includes('quota_exhausted')), 'quota exhausted reason');
  res = await call(env, '/v1/models');
  excludes(res.json.data.map(m => m.id).join(','), 'quota-model', 'quota exhausted model hidden from list');
  res = await call(env, '/v1/admin/catalog');
  const quotaCatalog = res.json.models.find(m => m.provider === 'quota' && m.id === 'quota-model');
  eq(quotaCatalog.visible, false, 'quota model catalog hidden');
  eq(quotaCatalog.hiddenReason, 'quota_exhausted', 'quota hidden reason');
  res = await call(env, '/v1/admin/reset-state', { method: 'POST', body: {} });
  eq(res.status, 200, 'reset-state 200');
  res = await call(env, '/v1/models');
  includes(res.json.data.map(m => m.id).join(','), 'quota-model', 'quota model visible after reset');
  res = await call(env, '/v1/admin/reset-state', { method: 'POST', body: {} });

  // Paid tier: disabled by default, gated by ENABLE_PAID + PAID_TOKEN
  res = await chat(env, 'paid-model');
  eq(res.status, 403, 'paid disabled returns 403');
  eq(res.json.error.code, 'paid_disabled', 'paid disabled code');
  res = await call(env, '/v1/models?tier=paid');
  excludes(res.json.data.map(m => m.id).join(','), 'paid-model', 'paid hidden while disabled');
  res = await call(env, '/v1/models?tier=free');
  excludes(res.json.data.map(m => m.id).join(','), 'paid-model', 'tier=free excludes paid');

  res = await call(env, '/v1/admin/routing', {
    method: 'PUT',
    body: { enablePaid: true, paidToken: 'paid-secret' }
  });
  eq(res.status, 200, 'enable paid + token 200');
  eq(res.json.routing.enablePaid, true, 'enablePaid persisted');
  eq(res.json.routing.paidTokenSet, true, 'paidTokenSet true');
  excludes(res.text, 'paid-secret', 'routing response does not leak paid token');
  res = await call(env, '/v1/models?tier=paid');
  includes(res.json.data.map(m => m.id).join(','), 'paid-model', 'paid model visible when enabled');

  res = await chat(env, 'paid-model');
  eq(res.status, 403, 'paid model requires PAID_TOKEN');
  eq(res.json.error.code, 'paid_token_required', 'paid token required code');
  res = await chat(env, 'paid-model', {}, { headers: { 'X-Paid-Token': 'paid-secret' } });
  eq(res.status, 200, 'paid model accepts gateway token + X-Paid-Token');
  eq(res.headers.get('x-sentient-provider'), 'paidprov', 'paid provider header');
  res = await chat(env, 'paid-model', {}, { token: 'paid-secret' });
  eq(res.status, 200, 'paid token works as bearer for paid model');
  res = await chat(env, 'free-model-alias');
  eq(res.status, 404, 'unknown model 404');

  res = await call(env, '/v1/admin/routing', { method: 'PUT', body: { paidToken: '' } });
  eq(res.json.routing.paidTokenSet, false, 'paidToken cleared');
  res = await chat(env, 'paid-model');
  eq(res.status, 200, 'paid model open to gateway token after clearing PAID_TOKEN');

  // Tier conflict and aliases
  res = await chat(env, 'paid-model', { tier: 'free' });
  eq(res.status, 400, 'tier conflict 400');
  eq(res.json.error.code, 'tier_conflict', 'tier conflict code');
  res = await call(env, '/v1/admin/routing', {
    method: 'PUT',
    body: { aliases: { fast: 'shared', 'free-auto': 'free' } }
  });
  eq(res.status, 200, 'aliases saved');
  res = await chat(env, 'fast');
  eq(res.status, 200, 'alias request success');
  eq(res.headers.get('x-sentient-provider'), 'p2', 'alias routed to shared model provider');
  res = await chat(env, 'free-auto');
  eq(res.status, 200, 'tier alias free auto success');

  // Auto fallback: dead-model fails 500, swapped to another visible free model
  res = await chat(env, 'dead-model');
  eq(res.status, 200, 'auto fallback success');
  eq(res.headers.get('x-sentient-swapped-from'), 'dead-model', 'auto fallback swap header');
  ok(['p2', 'stack', 'grouptest', 'failprov'].includes(res.headers.get('x-sentient-provider')), 'auto fallback picked healthy provider');

  // Reset overrides clears custom providers, aliases, key overrides, catalog
  res = await call(env, '/v1/admin/reset-overrides', { method: 'POST', body: {} });
  eq(res.status, 200, 'reset-overrides 200');
  res = await call(env, '/v1/admin/providers');
  ok(!res.json.providers.some(p => p.id === 'p1'), 'custom provider removed after reset-overrides');
  res = await call(env, '/v1/admin/routing');
  eq(res.json.routing.aliases, {}, 'aliases cleared after reset-overrides');
  eq(res.json.routing.enablePaid, false, 'paid disabled after reset-overrides');
  res = await call(env, '/v1/admin/keys');
  ok(res.json.groups.every(g => g.keys.length === 0), 'key overrides cleared after reset-overrides');
}

async function testAutoLoopsThroughFailures() {
  const env = cloudEnv();
  for (const [id, model] of [['ap1', 'auto-a'], ['ap2', 'auto-b'], ['ap3', 'auto-c']]) {
    await addProvider(env, {
      id,
      label: id,
      protocol: 'openai',
      baseUrl: `${ORIGIN}/openai/v1`,
      models: [{ id: model, tier: 'free' }],
      groups: [{ name: 'free', env: `${id}_KEYS`, allowedTiers: 'free' }]
    });
    await setKeys(env, id, 'free', [`${id}-key`]);
  }
  await call(env, '/v1/admin/routing', {
    method: 'PUT',
    body: { providerOrder: ['ap1', 'ap2', 'ap3'] }
  });

  const res = await chat(env, 'auto');
  eq(res.status, 200, 'auto should continue past failed candidates');
  eq(res.headers.get('x-sentient-provider'), 'ap3', 'auto used third candidate after failures');
  includes(res.json.choices[0].message.content, 'ap3-key', 'third candidate served auto request');
}

async function testAdaptersAndStreaming() {
  const env = localEnv();
  await addProvider(env, {
    id: 'anth', label: 'Anthropic Fake', protocol: 'anthropic', baseUrl: `${ORIGIN}/anthropic/v1`,
    models: [{ id: 'claude-test', tier: 'free' }, { id: 'claude-tool', tier: 'free' }],
    groups: [{ name: 'free', env: 'ANTH_KEYS', allowedTiers: 'free' }]
  });
  await addProvider(env, {
    id: 'gem', label: 'Gemini Fake', protocol: 'gemini', baseUrl: `${ORIGIN}/gemini/v1beta`,
    models: [{ id: 'gemini-model', tier: 'free' }, { id: 'gemini-tool', tier: 'free' }],
    groups: [{ name: 'free', env: 'GEM_KEYS', allowedTiers: 'free' }]
  });
  await addProvider(env, {
    id: 'oai', label: 'OpenAI Fake', protocol: 'openai', baseUrl: `${ORIGIN}/openai/v1`,
    models: [{ id: 'stream-model', tier: 'free' }, { id: 'stream-tool-model', tier: 'free' }],
    groups: [{ name: 'free', env: 'OAI_KEYS', allowedTiers: 'free' }]
  });
  await setKeys(env, 'anth', 'free', ['anth-key']);
  await setKeys(env, 'gem', 'free', ['gem-key']);
  await setKeys(env, 'oai', 'free', ['oai-key']);

  // Anthropic client -> Anthropic provider passthrough translation
  upstream.requests.length = 0;
  let res = await call(env, '/v1/messages', {
    method: 'POST',
    body: {
      model: 'claude-test',
      max_tokens: 50,
      system: 'be brief',
      messages: [{ role: 'user', content: 'hello' }]
    }
  });
  eq(res.status, 200, 'anthropic messages 200');
  eq(res.json.type, 'message', 'anthropic response type');
  eq(res.json.content[0].text, 'anthropic-ok', 'anthropic response text');
  eq(res.json.usage.input_tokens, 4, 'anthropic usage input');
  eq(res.headers.get('x-sentient-provider'), 'anth', 'anthropic provider header');
  let logger = upstream.requests.at(-1);
  eq(logger.path, '/anthropic/v1/messages', 'anthropic upstream path');
  eq(logger.headers['x-api-key'], 'anth-key', 'anthropic x-api-key header');
  ok(Boolean(logger.headers['anthropic-version']), 'anthropic-version header');
  eq(logger.body.system, 'be brief', 'anthropic system extracted');
  eq(logger.body.max_tokens, 50, 'anthropic max_tokens');
  eq(logger.body.messages[0], { role: 'user', content: 'hello' }, 'anthropic message translated');

  // OpenAI client -> Anthropic provider
  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: {
      model: 'anth/claude-test',
      messages: [
        { role: 'system', content: 'sys prompt' },
        { role: 'user', content: 'hi there' }
      ]
    }
  });
  eq(res.status, 200, 'openai client anthropic provider 200');
  eq(res.json.object, 'chat.completion', 'canonical openai object');
  eq(res.json.choices[0].message.content, 'anthropic-ok', 'anthropic->openai text');
  eq(res.json.usage.prompt_tokens, 4, 'anthropic->openai usage');
  logger = upstream.requests.at(-1);
  eq(logger.body.system, 'sys prompt', 'openai system translated to anthropic system');
  eq(logger.body.messages[0].content, 'hi there', 'openai user translated to anthropic');

  // Anthropic client -> OpenAI provider
  res = await call(env, '/v1/messages', {
    method: 'POST',
    body: {
      model: 'stream-model',
      max_tokens: 20,
      messages: [{ role: 'user', content: 'hello' }]
    }
  });
  eq(res.status, 200, 'anthropic client openai provider 200');
  eq(res.json.type, 'message', 'openai->anthropic response type');
  includes(res.json.content[0].text, 'ok:stream-model:oai-key', 'openai->anthropic text');
  logger = upstream.requests.at(-1);
  eq(logger.body.max_tokens, 20, 'anthropic->openai max_tokens');
  eq(logger.body.messages[0].role, 'user', 'anthropic->openai message role');

  // Streaming: OpenAI pass-through
  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: { model: 'stream-model', stream: true, messages: [{ role: 'user', content: 'hi' }] }
  });
  eq(res.status, 200, 'openai stream 200');
  includes(res.headers.get('content-type'), 'text/event-stream', 'openai stream content type');
  includes(res.text, 'stream-ok', 'openai stream content');
  includes(res.text, '[DONE]', 'openai stream done marker');
  eq(res.headers.get('x-sentient-provider'), 'oai', 'openai stream provider header');

  // Streaming: Anthropic provider -> OpenAI SSE
  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: { model: 'anth/claude-test', stream: true, messages: [{ role: 'user', content: 'hi' }] }
  });
  eq(res.status, 200, 'anthropic->openai stream 200');
  includes(res.text, 'chat.completion.chunk', 'anthropic->openai chunk object');
  includes(res.text, 'anth-stream', 'anthropic->openai stream text');
  includes(res.text, '[DONE]', 'anthropic->openai stream done');
  logger = upstream.requests.at(-1);
  eq(logger.body.stream, true, 'anthropic upstream stream flag');

  // Streaming: Anthropic client -> Anthropic provider passthrough
  res = await call(env, '/v1/messages', {
    method: 'POST',
    body: { model: 'claude-test', stream: true, max_tokens: 30, messages: [{ role: 'user', content: 'hi' }] }
  });
  eq(res.status, 200, 'anthropic client stream 200');
  includes(res.text, 'message_start', 'anthropic stream event');
  includes(res.text, 'anth-stream', 'anthropic stream delta');

  // Gemini OpenAI client non-stream
  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: {
      model: 'gemini-model',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hello gem' }
      ]
    }
  });
  eq(res.status, 200, 'gemini request 200');
  eq(res.json.choices[0].message.content, 'gemini-ok', 'gemini->openai text');
  eq(res.json.usage.total_tokens, 5, 'gemini->openai usage');
  eq(res.headers.get('x-sentient-provider'), 'gem', 'gemini provider header');
  logger = upstream.requests.at(-1);
  eq(logger.path, '/gemini/v1beta/models/gemini-model:generateContent', 'gemini unresolved path');
  eq(logger.headers['x-goog-api-key'], 'gem-key', 'gemini api key header');
  eq(logger.body.systemInstruction.parts[0].text, 'sys', 'gemini system instruction');
  eq(logger.body.contents[0].role, 'user', 'gemini user content');
  eq(logger.body.generationConfig.maxOutputTokens, 1024, 'gemini default max tokens');

  // Gemini streaming
  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: { model: 'gemini-model', stream: true, messages: [{ role: 'user', content: 'hi' }] }
  });
  eq(res.status, 200, 'gemini stream 200');
  includes(res.text, 'gem-stream', 'gemini stream delta');
  includes(res.text, '[DONE]', 'gemini stream done');
  logger = upstream.requests.at(-1);
  includes(logger.path + logger.query, 'streamGenerateContent?alt=sse', 'gemini stream URL');

  // Tool translation sanity (OpenAI tool -> Anthropic tool)
  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: {
      model: 'anth/claude-test',
      messages: [{ role: 'user', content: 'weather?' }],
      tools: [{ type: 'function', function: { name: 'get_weather', description: 'weather', parameters: { type: 'object', properties: { city: { type: 'string' } } } } }]
    }
  });
  eq(res.status, 200, 'tool translation request 200');
  logger = upstream.requests.at(-1);
  eq(logger.body.tools[0].name, 'get_weather', 'tool name translated');
  eq(logger.body.tools[0].input_schema.type, 'object', 'tool schema translated');

  // Documented OpenAI fields: max_completion_tokens and tool_choice none
  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: {
      model: 'anth/claude-test',
      max_completion_tokens: 77,
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: {} } } }],
      tool_choice: 'none'
    }
  });
  eq(res.status, 200, 'anthropic max_completion_tokens request 200');
  logger = upstream.requests.at(-1);
  eq(logger.body.max_tokens, 77, 'max_completion_tokens mapped to Anthropic max_tokens');
  eq(logger.body.tool_choice, { type: 'none' }, 'tool_choice none documented Anthropic shape');

  // Documented Anthropic fields: tool_choice none and usage
  res = await call(env, '/v1/messages', {
    method: 'POST',
    body: {
      model: 'stream-model',
      max_tokens: 20,
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ name: 'get_weather', input_schema: { type: 'object', properties: {} } }],
      tool_choice: { type: 'none' }
    }
  });
  eq(res.status, 200, 'anthropic tool_choice none request 200');
  logger = upstream.requests.at(-1);
  eq(logger.body.tool_choice, 'none', 'Anthropic tool_choice none mapped to OpenAI');

  // Gemini: documented parametersJsonSchema and toolConfig
  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: {
      model: 'gem/gemini-model',
      max_completion_tokens: 55,
      top_k: 7,
      seed: 42,
      presence_penalty: 0.1,
      frequency_penalty: 0.2,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: 'weather?' }],
      tools: [{
        type: 'function',
        function: {
          name: 'get_weather',
          description: 'weather',
          parameters: {
            type: 'object',
            additionalProperties: false,
            properties: { city: { type: 'string' } },
            required: ['city']
          }
        }
      }],
      tool_choice: { type: 'function', function: { name: 'get_weather' } }
    }
  });
  eq(res.status, 200, 'gemini documented request 200');
  logger = upstream.requests.at(-1);
  eq(logger.body.tools[0].functionDeclarations[0].parametersJsonSchema.additionalProperties, false, 'Gemini uses documented parametersJsonSchema');
  ok(logger.body.tools[0].functionDeclarations[0].parameters === undefined, 'Gemini parameters and parametersJsonSchema are mutually exclusive');
  eq(logger.body.toolConfig, { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['get_weather'] } }, 'Gemini toolConfig named tool');
  eq(logger.body.generationConfig.maxOutputTokens, 55, 'Gemini max_completion_tokens mapped');
  eq(logger.body.generationConfig.topK, 7, 'Gemini topK mapped');
  eq(logger.body.generationConfig.seed, 42, 'Gemini seed mapped');
  eq(logger.body.generationConfig.presencePenalty, 0.1, 'Gemini presencePenalty mapped');
  eq(logger.body.generationConfig.frequencyPenalty, 0.2, 'Gemini frequencyPenalty mapped');
  eq(logger.body.generationConfig.responseMimeType, 'application/json', 'Gemini json_object responseMimeType');

  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: {
      model: 'gem/gemini-model',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: {} } } }],
      tool_choice: 'none'
    }
  });
  eq(res.status, 200, 'gemini tool_choice none 200');
  logger = upstream.requests.at(-1);
  eq(logger.body.toolConfig, { functionCallingConfig: { mode: 'NONE' } }, 'Gemini tool_choice none maps to NONE');

  // Gemini function call responses (non-stream and stream)
  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: {
      model: 'gem/gemini-tool',
      messages: [{ role: 'user', content: 'weather?' }],
      tools: [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: {} } } }]
    }
  });
  eq(res.status, 200, 'gemini tool response 200');
  eq(res.json.choices[0].finish_reason, 'tool_calls', 'Gemini functionCall finish_reason');
  eq(res.json.choices[0].message.tool_calls[0].function.name, 'get_weather', 'Gemini functionCall name');
  eq(res.json.choices[0].message.tool_calls[0].function.arguments, '{"city":"Paris"}', 'Gemini functionCall args');

  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: {
      model: 'gem/gemini-tool',
      stream: true,
      messages: [{ role: 'user', content: 'weather?' }],
      tools: [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: {} } } }]
    }
  });
  eq(res.status, 200, 'gemini tool stream 200');
  includes(res.text, '"tool_calls"', 'Gemini stream tool_calls delta');
  includes(res.text, 'get_weather', 'Gemini stream tool name');
  includes(res.text, '"finish_reason":"tool_calls"', 'Gemini stream finish_reason tool_calls');

  // Anthropic streaming tool_use -> OpenAI SSE tool_calls
  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: {
      model: 'anth/claude-tool',
      stream: true,
      messages: [{ role: 'user', content: 'weather?' }],
      tools: [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: {} } } }]
    }
  });
  eq(res.status, 200, 'anthropic tool stream to openai 200');
  includes(res.text, '"tool_calls"', 'Anthropic tool_use mapped to OpenAI tool_calls delta');
  includes(res.text, 'get_weather', 'Anthropic tool stream name');
  excludes(res.text, 'input_json_delta', 'Anthropic input_json_delta not leaked into OpenAI delta');
  includes(res.text, '"finish_reason":"tool_calls"', 'Anthropic tool stream finish_reason');

  // Anthropic non-stream tool_use -> OpenAI tool_calls
  res = await call(env, '/v1/chat/completions', {
    method: 'POST',
    body: {
      model: 'anth/claude-tool',
      messages: [{ role: 'user', content: 'weather?' }],
      tools: [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: {} } } }]
    }
  });
  eq(res.status, 200, 'anthropic tool non-stream 200');
  eq(res.json.choices[0].finish_reason, 'tool_calls', 'Anthropic tool_use finish_reason');
  eq(res.json.choices[0].message.tool_calls[0].function.arguments, '{"city":"Paris"}', 'Anthropic tool_use args mapped');

  // OpenAI streaming tool_calls -> Anthropic SSE content blocks
  res = await call(env, '/v1/messages', {
    method: 'POST',
    body: {
      model: 'stream-tool-model',
      stream: true,
      max_tokens: 50,
      messages: [{ role: 'user', content: 'weather?' }],
      tools: [{ name: 'get_weather', input_schema: { type: 'object', properties: {} } }]
    }
  });
  eq(res.status, 200, 'openai tool stream to anthropic 200');
  includes(res.text, 'event: content_block_start', 'Anthropic tool block start');
  includes(res.text, '"type":"tool_use"', 'Anthropic tool_use block');
  includes(res.text, 'event: content_block_delta', 'Anthropic tool block delta');
  includes(res.text, 'input_json_delta', 'Anthropic input_json_delta emitted');
  includes(res.text, '{\\"city\\":', 'Anthropic tool argument fragment 1 emitted');
  includes(res.text, '\\"Paris\\"}', 'Anthropic tool argument fragment 2 emitted');
  includes(res.text, '"stop_reason":"tool_use"', 'Anthropic tool stop_reason');
}

async function testClassification() {
  const env = localEnv();
  await addProvider(env, {
    id: 'probe', label: 'Probe Fake', protocol: 'openai', baseUrl: `${ORIGIN}/probe/v1`,
    models: [
      { id: 'probe-free', tier: 'unknown' },
      { id: 'probe-paid', tier: 'unknown' },
      { id: 'probe-costly', tier: 'unknown' },
      { id: 'probe-429', tier: 'unknown' },
      { id: 'probe-401', tier: 'unknown' }
    ],
    groups: [{ name: 'free', env: 'PROBE_KEYS', allowedTiers: 'free' }]
  });
  await setKeys(env, 'probe', 'free', ['probe-key']);

  let res = await call(env, '/v1/admin/discover', { method: 'POST', body: { provider: 'probe' } });
  eq(res.status, 200, 'discover 200');
  const disc = res.json.results[0];
  eq(disc.ok, true, 'discover ok');
  eq(disc.discovered, 3, 'discover 3 metadata models');

  res = await call(env, '/v1/admin/catalog');
  let model = res.json.models.find(m => m.provider === 'probe' && m.id === 'tag-free:free');
  eq(model.tier, 'free', 'tag :free classified free');
  eq(model.classification.source, 'tag', 'tag source');
  model = res.json.models.find(m => m.provider === 'probe' && m.id === 'priced-paid');
  eq(model.tier, 'paid', 'positive price classified paid');
  eq(model.classification.source, 'price', 'price source');
  model = res.json.models.find(m => m.provider === 'probe' && m.id === 'zero-price');
  eq(model.tier, 'free', 'zero price classified free');
  eq(model.classification.source, 'price', 'zero price source');

  res = await call(env, '/v1/admin/classify', { method: 'POST', body: { provider: 'probe', force: true } });
  eq(res.status, 200, 'classify 200');
  const results = res.json.results;
  const byModel = Object.fromEntries(results.map(r => [`${r.provider}/${r.model}`, r]));
  eq(byModel['probe/probe-free'].tier, 'free', 'probe untagged 200 -> free');
  eq(byModel['probe/probe-free'].source, 'probe', 'probe source recorded');
  eq(byModel['probe/probe-paid'].tier, 'paid', 'probe 402 -> paid');
  eq(byModel['probe/probe-costly'].tier, 'paid', 'probe cost header -> paid');
  eq(byModel['probe/probe-costly'].evidence.cost, 0.002, 'probe cost evidence');
  eq(byModel['probe/probe-429'].tier, 'unknown', 'probe 429 stays unknown');
  eq(byModel['probe/probe-429'].error, 'quota_or_rate_limit', 'probe 429 error');
  eq(byModel['probe/probe-401'].tier, 'unknown', 'probe 401 stays unknown');
  eq(byModel['probe/probe-401'].error, 'key_error', 'probe 401 key_error');

  res = await call(env, '/v1/admin/catalog?tier=free');
  ok(res.json.models.every(m => m.tier === 'free'), 'catalog tier filter free');
  model = res.json.models.find(m => m.provider === 'probe' && m.id === 'probe-free');
  eq(model.classification.source, 'probe', 'persisted probe classification');

  // Manual tier override and enable/disable
  res = await call(env, '/v1/admin/catalog/probe/probe-free', {
    method: 'PUT',
    body: { tier: 'paid', enabled: false }
  });
  eq(res.status, 200, 'manual model update 200');
  eq(res.json.model.tier, 'paid', 'manual tier override');
  eq(res.json.model.classification.source, 'manual', 'manual classification source');
  eq(res.json.model.enabled, false, 'manual enabled false');
  res = await call(env, '/v1/admin/catalog/probe/probe-free', { method: 'PUT', body: { enabled: true } });
  eq(res.json.model.enabled, true, 'manual re-enable');
  res = await call(env, '/v1/admin/catalog/nope/nope', { method: 'PUT', body: { tier: 'free' } });
  eq(res.status, 404, 'catalog update unknown provider 404');

  // Group validation
  res = await call(env, '/v1/admin/groups', { method: 'PUT', body: { provider: 'probe', group: 'free', env: 'not valid!' } });
  eq(res.status, 400, 'invalid group env rejected');
  res = await call(env, '/v1/admin/groups', { method: 'PUT', body: { provider: 'probe', group: 'free', allowedTiers: 'nope' } });
  eq(res.status, 400, 'invalid allowedTiers rejected');
  res = await call(env, '/v1/admin/groups', { method: 'PUT', body: { provider: 'probe', group: 'missing', allowedTiers: 'free' } });
  eq(res.status, 404, 'unknown group 404');
}

async function testConfigFileSync() {
  // providers.json seed sanity
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const providers = JSON.parse(fs.readFileSync(path.join(root, 'providers.json'), 'utf8'));
  eq(providers.version, 1, 'providers.json version');
  ok(Array.isArray(providers.providers) && providers.providers.length >= 40, 'providers.json seeded');
  for (const provider of providers.providers) {
    ok(['openai', 'anthropic', 'gemini'].includes(provider.protocol), `${provider.id} protocol supported`);
    ok(!('apiKey' in provider) && !('key' in provider), `${provider.id} has no embedded secret`);
  }
  const seedFile = fs.readFileSync(path.join(root, 'src', 'core', 'providers-seed.js'), 'utf8');
  includes(seedFile, 'export const PROVIDERS_SEED', 'providers-seed module generated');

  // Single-file .env.example has a plug slot for every seeded provider credential group.
  const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const envNames = new Set();
  for (const provider of providers.providers) {
    for (const group of provider.groups || []) {
      if (group.env) {
        envNames.add(group.env);
        ok(envExample.includes(`\n${group.env}=\n`), `.env.example slot ${group.env}`);
      }
    }
    if (provider.baseUrlEnv) includes(envExample, provider.baseUrlEnv, `.env.example base URL hint ${provider.baseUrlEnv}`);
  }
  includes(envExample, 'GATEWAY_TOKEN=', '.env.example gateway token slot');
  includes(envExample, 'CUSTOM_PROVIDERS_JSON=', '.env.example custom provider slot');
  const { collectProviderEnvNames, buildWorkerEnv } = await import('./env-helper.mjs');
  const collected = collectProviderEnvNames(root);
  for (const name of envNames) ok(collected.has(name), `deploy env collection includes ${name}`);
  const fakeDotenv = { GATEWAY_TOKEN: 'tok_test', GROQ_KEYS: 'k1,k2', CUSTOM_PROVIDERS_JSON: '[{"id":"local","groups":[{"name":"free","env":"LOCAL_PLUG_KEYS"}]}]', LOCAL_PLUG_KEYS: 'lp1' };
  const built = buildWorkerEnv({ gatewayToken: 'tok_test', dotenv: fakeDotenv, rootDir: root, providers: {}, cloudflare: {} });
  eq(built.GROQ_KEYS, 'k1,k2', 'deploy sync uses .env provider keys');
  eq(built.LOCAL_PLUG_KEYS, 'lp1', 'deploy sync uses .env custom provider keys');
}

const tests = [
  ['public & auth', testPublicAndAuth],
  ['keys local/cloud + env writer', testKeysLocalAndCloud],
  ['failover, quota, paid tier, aliases', testFailoverQuotaPaid],
  ['auto loops through exhausted/failed candidates', testAutoLoopsThroughFailures],
  ['adapters & streaming', testAdaptersAndStreaming],
  ['classification & discovery', testClassification],
  ['provider seed config', testConfigFileSync]
];

try {
  for (const [name, fn] of tests) {
    await fn();
    console.log(`  ✓ ${name}`);
  }
  console.log(`\nAll core tests passed (${passed} assertions).`);
} catch (err) {
  console.error(`\n✗ Test failed: ${err.message}`);
  if (err.stack) console.error(err.stack.split('\n').slice(1, 4).join('\n'));
  process.exitCode = 1;
} finally {
  await new Promise(resolve => server.close(resolve));
}
