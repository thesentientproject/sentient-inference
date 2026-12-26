#!/usr/bin/env node
/**
 * Agent tool-loop tests: fake upstream model + fake web fetch, real local
 * workspace files and exec allowlist. No network or API keys required.
 */
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AGENT_TOOL_DEFINITIONS,
  createKvRuntime,
  runToolCall
} from '../src/core/agent-tools.js';
import { createLocalToolRuntime } from '../src/core/agent-local-runtime.js';
import { agentSse, runAgentLoop } from '../src/core/agent.js';
import { emptyState } from '../src/core/state.js';

const results = [];
const ok = (name, cond, detail = '') => results.push({ name, pass: !!cond, detail });
const check = (name, cond, detail = '') => { ok(name, cond, detail); if (!cond) console.log(`FAIL ${name} — ${detail}`); };

function fakeProvider(responses) {
  const calls = [];
  return async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), body });
    if (String(url).includes('text.pollinations.ai')) {
      const next = responses.shift();
      if (!next) throw new Error('Fake provider ran out of responses');
      const message = next.message || { role: 'assistant', content: '' };
      return new Response(JSON.stringify({
        id: 'fake-chatcmpl-1',
        object: 'chat.completion',
        created: 0,
        model: 'fake-model',
        choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).includes('duckduckgo.com')) {
      const html = `<html><head><title>Search</title></head><body>
        <a rel="nofollow" href="https://example.com/news"><b>Example News</b></a>
        <td class="result-snippet">A fresh snippet about agents.</td>
        <a rel="nofollow" href="https://example.com/agents">Agents 101</a>
        <td class="result-snippet">Second result.</td>
      </body></html>`;
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (String(url).includes('example.com/search')) {
      const html = `<html><head><title>Search</title></head><body>
        <a rel="nofollow" href="https://example.com/news"><b>Example News</b></a>
        <td class="result-snippet">A fresh snippet about agents.</td>
        <a rel="nofollow" href="https://example.com/agents">Agents 101</a>
        <td class="result-snippet">Second result.</td>
      </body></html>`;
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (String(url).includes('example.com/article')) {
      return new Response('<html><head><title>Test Article</title></head><body><h1>Hello</h1><p>World text</p></body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' }
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
}

const tempRoot = process.env.SG_TEST_TMP || path.join(os.tmpdir(), 'sentient-gateway-tests');
await fs.mkdir(tempRoot, { recursive: true });
const store = { state: emptyState(), keyOverrides: {}, memoryKv: new Map() };
const workspace = await fs.mkdtemp(path.join(tempRoot, 'sg-agent-'));
const runtime = createLocalToolRuntime({
  workspaceDir: workspace,
  fetchImpl: fakeProvider([]),
  execEnabled: true
});

const webSearch = await runToolCall(runtime, 'web_search', { query: 'agent news', max_results: 2 });
ok('web_search returns parsed results', webSearch.ok && /Example News/.test(webSearch.output) && /example.com\/news/.test(webSearch.output), webSearch.output.slice(0, 160));

const fetched = await runToolCall(runtime, 'web_fetch', { url: 'https://example.com/article' });
ok('web_fetch extracts title/text', fetched.ok && /Test Article/.test(fetched.output) && /World text/.test(fetched.output), fetched.output.slice(0, 160));

const blockedPrivate = await runToolCall(runtime, 'web_fetch', { url: 'http://127.0.0.1/admin' });
ok('web_fetch blocks private addresses', !blockedPrivate.ok && /blocked/i.test(blockedPrivate.error), blockedPrivate.error);

const write = await runToolCall(runtime, 'file_write', { path: 'notes/hello.txt', content: 'line1\nline2\n' });
ok('file_write creates nested file', write.ok && (await fs.readFile(path.join(workspace, 'notes/hello.txt'), 'utf8')) === 'line1\nline2\n', write.error || write.output);

const edit = await runToolCall(runtime, 'file_edit', { path: 'notes/hello.txt', old_string: 'line2', new_string: 'line2 edited' });
ok('file_edit replaces text', edit.ok && (await fs.readFile(path.join(workspace, 'notes/hello.txt'), 'utf8')).includes('line2 edited'), edit.error);

const listed = await runToolCall(runtime, 'file_list', { path: 'notes', recursive: true });
ok('file_list shows entries', listed.ok && /hello\.txt/.test(listed.output), listed.output);

const moved = await runToolCall(runtime, 'file_move', { from: 'notes/hello.txt', to: 'notes/moved.txt' });
ok('file_move renames within workspace', moved.ok && (await fs.readFile(path.join(workspace, 'notes/moved.txt'), 'utf8')).includes('line2 edited') && !existsSync(path.join(workspace, 'notes/hello.txt')), moved.error || moved.output);

const deleted = await runToolCall(runtime, 'file_delete', { path: 'notes/moved.txt' });
ok('file_delete removes file', deleted.ok && !existsSync(path.join(workspace, 'notes/moved.txt')), deleted.error || deleted.output);

const traversal = await runToolCall(runtime, 'file_read', { path: '../escape.txt' });
ok('file_read blocks path traversal', !traversal.ok && /escapes|denied/i.test(traversal.error), traversal.error);

const secret = await runToolCall(runtime, 'file_read', { path: '.env' });
ok('file_read denies .env', !secret.ok && /denied|protected/i.test(secret.error), secret.error);

const execOk = await runToolCall(runtime, 'exec', { command: 'pwd' });
ok('exec allowlisted pwd works', execOk.ok && execOk.output.includes(workspace), execOk.output.slice(0, 120));

const execBad = await runToolCall(runtime, 'exec', { command: 'node -e "process.exit(0)"' });
ok('exec denies non-allowlisted binary', !execBad.ok && /not allowed/i.test(execBad.error), execBad.error);

const execEscape = await runToolCall(runtime, 'exec', { command: 'cat /etc/passwd' });
ok('exec blocks absolute paths outside workspace', !execEscape.ok && /outside workspace/i.test(execEscape.error), execEscape.error);

// ---- JSON tool-call fallback through the real agent loop ----
const jsonResponses = [
  { message: { role: 'assistant', content: '{"tool":"web_search","arguments":{"query":"current time","max_results":2}}' } },
  { message: { role: 'assistant', content: '{"tool":"file_write","arguments":{"path":"agent-demo.txt","content":"agent loop works"}}' } },
  { message: { role: 'assistant', content: 'DONE 42' } }
];
const jsonFetch = fakeProvider(jsonResponses);
const jsonRuntime = createLocalToolRuntime({
  workspaceDir: workspace,
  fetchImpl: jsonFetch,
  execEnabled: false
});
const jsonLoop = await runAgentLoop({
  env: { __AGENT_RUNTIME: jsonRuntime, AGENT_MAX_STEPS: '5', AGENT_MAX_TOOL_CALLS: '5', AGENT_FETCH_TIMEOUT_MS: '5000' },
  store,
  body: {
    model: 'pollinations_text/openai-fast',
    messages: [{ role: 'user', content: 'Search then write a file and answer DONE.' }],
    tools: AGENT_TOOL_DEFINITIONS,
    stream: false
  },
  clientFormat: 'openai',
  fetchImpl: jsonFetch,
  now: 0
});
const final = jsonLoop?.ok && jsonLoop?.status === 200 ? await jsonLoop.json() : null;
ok('agent loop returns 200/final content', !!final && final.choices?.[0]?.message?.content === 'DONE 42', final ? final.choices?.[0]?.message?.content : JSON.stringify(jsonLoop?.error || jsonLoop?.status));
ok('agent loop recorded web_search + file_write', final && final.gateway_tool_events?.some(e => e.name === 'web_search') && final.gateway_tool_events.some(e => e.name === 'file_write'), JSON.stringify(final?.gateway_tool_events?.map(e => e.name)));
ok('agent loop wrote file through tool loop', final && await fs.readFile(path.join(workspace, 'agent-demo.txt'), 'utf8').then(() => true, () => false));
ok('agent loop reports steps', final && final.gateway_steps >= 3, String(final?.gateway_steps));

// ---- pacing between steps (free-provider rate limit workaround) ----
const delayedResponses = [
  { message: { role: 'assistant', content: '{"tool":"web_search","arguments":{"query":"pacing"}}' } },
  { message: { role: 'assistant', content: '{"tool":"file_write","arguments":{"path":"pacing.txt","content":"paced"}}' } },
  { message: { role: 'assistant', content: 'PACED' } }
];
const delayedFetch = fakeProvider(delayedResponses);
const delayedRuntime = createLocalToolRuntime({ workspaceDir: workspace, fetchImpl: delayedFetch, execEnabled: false });
const delayedStart = Date.now();
const delayedLoop = await runAgentLoop({
  env: { __AGENT_RUNTIME: delayedRuntime, AGENT_MAX_STEPS: '5', AGENT_MAX_TOOL_CALLS: '5', AGENT_STEP_DELAY_MS: '300' },
  store,
  body: { model: 'pollinations_text/openai-fast', messages: [{ role: 'user', content: 'Pace these tools.' }], tools: AGENT_TOOL_DEFINITIONS },
  clientFormat: 'openai',
  fetchImpl: delayedFetch,
  now: 0
});
const delayedData = delayedLoop?.ok && delayedLoop?.status === 200 ? await delayedLoop.json() : null;
ok('agent loop honors step delay', !!delayedData && delayedData.choices[0].message.content === 'PACED' && Date.now() - delayedStart >= 600, `${Date.now() - delayedStart}ms`);

// ---- native tool_calls path ----
const nativeResponses = [
  { message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'store_put', arguments: JSON.stringify({ namespace: 'demo', key: 'answer', value: '42' }) } }] } },
  { message: { role: 'assistant', content: 'Native done' } }
];
const nativeFetch = fakeProvider(nativeResponses);
const nativeRuntime = createLocalToolRuntime({ workspaceDir: workspace, fetchImpl: nativeFetch, execEnabled: false });
const nativeLoop = await runAgentLoop({
  env: { __AGENT_RUNTIME: nativeRuntime, AGENT_MAX_STEPS: '5', AGENT_MAX_TOOL_CALLS: '5' },
  store,
  body: { model: 'pollinations_text/openai-fast', messages: [{ role: 'user', content: 'Store 42 and answer.' }], tools: AGENT_TOOL_DEFINITIONS },
  clientFormat: 'openai',
  fetchImpl: nativeFetch,
  now: 0
});
const nativeData = nativeLoop?.ok && nativeLoop?.status === 200 ? await nativeLoop.json() : null;
ok('agent loop supports native tool_calls', !!nativeData && nativeData.choices[0]?.message?.content === 'Native done' && nativeData.gateway_tool_events?.some(e => e.name === 'store_put' && e.ok), JSON.stringify(nativeLoop?.error || nativeData?.gateway_tool_events || nativeData?.error));

// ---- streaming helper ----
const sse = agentSse({ id: 'x', model: 'm', choices: [{ message: { content: 'hello' } }], gateway_tool_events: [] }, 'openai');
const sseText = await sse.text();
ok('agentSse emits OpenAI chunks + DONE', sse.headers.get('content-type').includes('text/event-stream') && sseText.includes('hello') && sseText.endsWith('data: [DONE]\n\n'));

// ---- KV runtime (Cloudflare path) ----
const kv = new Map();
const fakeKv = {
  async get(k) { return kv.has(k) ? kv.get(k) : null; },
  async put(k, v) { kv.set(k, String(v)); },
  async delete(k) { kv.delete(k); },
  async list(opts = {}) {
    const prefix = opts.prefix || '';
    return { keys: [...kv.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name, metadata: { size: kv.get(name)?.length } })), list_complete: true, cursor: '' };
  }
};
const kvRuntime = createKvRuntime(fakeKv, { prefix: 'test:' });
const kvWrite = await runToolCall(kvRuntime, 'file_write', { path: 'a/b.txt', content: 'kv content' });
const kvRead = await runToolCall(kvRuntime, 'file_read', { path: 'a/b.txt' });
ok('KV runtime file write/read', kvWrite.ok && kvRead.ok && kvRead.output.includes('kv content') && /<untrusted_data source="file_read"/.test(kvRead.output) && (await kvRuntime.readFile('a/b.txt')) === 'kv content', kvRead.error);
ok('KV runtime list', (await runToolCall(kvRuntime, 'file_list', { path: 'a', recursive: true })).ok);

const failed = results.filter(r => !r.pass);
for (const result of results) console.log(`${result.pass ? 'PASS' : 'FAIL'} ${result.name}${result.detail ? ' — ' + result.detail : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await fs.rm(workspace, { recursive: true, force: true });
if (failed.length) process.exit(1);