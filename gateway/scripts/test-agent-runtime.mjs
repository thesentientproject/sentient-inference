#!/usr/bin/env node
/**
 * Agent runtime (phase 1, read-only) tests: fake upstream model + fake web
 * fetch, real local workspace files and exec allowlist. No network or API keys
 * required. Validates read-only enforcement, skills/MCP resolution, retries,
 * deadlines, and the canonical /v1/agent + /v1/agent/run shapes via runAgentRuntime.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AGENT_TOOL_DEFINITIONS,
  createKvRuntime,
  filterReadOnlyAgentTools,
  READ_ONLY_AGENT_TOOL_NAMES,
  runToolCall
} from '../src/core/agent-tools.js';
import { createLocalToolRuntime } from '../src/core/agent-local-runtime.js';
import { runAgentRuntime } from '../src/core/agent-runtime.js';
import { emptyState } from '../src/core/state.js';
import { saveSkill } from '../src/skills.js';
import { saveRemoteMcp, setLocalMcpDispatcher, discoverRemoteMcpTools } from '../src/skills.js';

const results = [];
const ok = (name, cond, detail = '') => results.push({ name, pass: !!cond, detail });
const check = (name, cond, detail = '') => { ok(name, cond, detail); if (!cond) console.log(`FAIL ${name} — ${detail}`); };

const MODEL = 'pollinations_text/openai-fast';
const user = (content) => ({ role: 'user', content });

// Captures the last model request (messages + tools) made through routeChat.
// We inject a fetchImpl that returns canned assistant responses and records
// the request body it receives.
let lastModelRequest = null;
let modelCallCount = 0;

function fakeProvider(responses) {
  const calls = [];
  return async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ url: u, body });
    modelCallCount++;
    lastModelRequest = { messages: body?.messages, tools: body?.tools, model: body?.model };

    // Web search/fetch URLs get usable results so web_search works in tests.
    if (u.includes('duckduckgo.com')) {
      return new Response('<html><body><a rel="nofollow" href="https://example.com/result">Test Result</a></body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' }
      });
    }
    if (u.includes('wikipedia.org')) {
      return new Response(JSON.stringify({ query: { search: [{ title: 'Test', snippet: 'A test snippet', pageid: 1 }] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }

    const next = responses.shift();
    if (!next) throw new Error('Fake provider ran out of responses');
    return new Response(JSON.stringify({ choices: [{ message: next.message }] }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-sentient-provider': next.provider || 'fake',
        'x-sentient-model': next.model || 'fake-model'
      }
    });
  };
}

const store = { state: emptyState(), keyOverrides: {}, memoryKv: new Map() };
const tempRoot = process.env.SG_TEST_TMP || path.join(os.tmpdir(), 'sentient-gateway-tests');
await fs.mkdir(tempRoot, { recursive: true });
const workspace = await fs.mkdtemp(path.join(tempRoot, 'sg-agent-runtime-'));

// =====================================================================
// Task 1: read-only runtime primitives
// =====================================================================

// read-only blocks file_write, allows web_search, no automatic retry, trace shape.
const responses1 = [
  { message: { role: 'assistant', content: '{"tool":"file_write","arguments":{"path":"x.txt","content":"hi"}}' } },
  { message: { role: 'assistant', content: '{"tool":"web_search","arguments":{"query":"x"}}' } },
  { message: { role: 'assistant', content: 'done after read-only tools' } }
];
const fetch1 = fakeProvider(responses1);
const runtime1 = createLocalToolRuntime({ workspaceDir: workspace, fetchImpl: fetch1, execEnabled: false });
const res1 = await runAgentRuntime({
  env: { __AGENT_RUNTIME: runtime1, AGENT_MAX_STEPS: '5', AGENT_MAX_TOOL_CALLS: '5', AGENT_FETCH_TIMEOUT_MS: '5000' },
  store,
  body: { model: MODEL, messages: [user('write then search')] },
  clientFormat: 'openai',
  fetchImpl: fetch1,
  now: 0,
  readOnly: true
});
const data1 = res1.ok ? await res1.json() : null;
const events1 = data1?.gateway_tool_events || [];
const attempts1 = data1?.gateway_attempts || [];
ok('read-only returns 200', res1.status === 200, String(res1.status));
ok('read-only blocks file_write (denied tool result)', events1.some(e => e.tool === 'file_write' && !e.ok), JSON.stringify(events1));
ok('read-only allows web_search', events1.some(e => e.tool === 'web_search' && e.ok), JSON.stringify(events1));
ok('no automatic tool retry', events1.filter(e => e.tool === 'web_search').length === 1, JSON.stringify(events1));
ok('trace/attempt shape', events1.every(e => e.tool && e.step != null && e.durationMs != null) && Array.isArray(attempts1), JSON.stringify({ events1, attempts1 }));

// hallucinated tool via native tool_calls returns a denied result, not executed
const hallucinatedResponses = [
  { message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'nonexistent_tool', arguments: {} } }] } },
  { message: { role: 'assistant', content: 'done' } }
];
const fetchHall = fakeProvider(hallucinatedResponses);
const resHall = await runAgentRuntime({
  env: { __AGENT_RUNTIME: runtime1, AGENT_MAX_STEPS: '5', AGENT_MAX_TOOL_CALLS: '5' },
  store,
  body: { model: MODEL, messages: [user('use a fake tool')] },
  clientFormat: 'openai',
  fetchImpl: fetchHall,
  now: 0,
  readOnly: true
});
const dataHall = resHall.ok ? await resHall.json() : null;
const eventsHall = dataHall?.gateway_tool_events || [];
ok('hallucinated native tool is denied', eventsHall.some(e => e.tool === 'nonexistent_tool' && !e.ok), JSON.stringify(eventsHall));

// deadline returns 504 agent_timeout
const hangingFetch = (url, init) => new Promise((_, reject) => {
  if (init?.signal) {
    init.signal.addEventListener('abort', () => reject(init.signal.reason || new Error('aborted')), { once: true });
  }
});
const resDeadline = await runAgentRuntime({
  env: { __AGENT_RUNTIME: runtime1, AGENT_MAX_STEPS: '5', AGENT_MAX_TOOL_CALLS: '5' },
  store,
  body: { model: MODEL, messages: [user('slow')] },
  clientFormat: 'openai',
  fetchImpl: hangingFetch,
  now: 0,
  readOnly: true,
  deadlineAt: Date.now() + 50
});
ok('deadline returns 504 agent_timeout', resDeadline.status === 504, String(resDeadline.status));

// =====================================================================
// Task 2: skills and tool allowlists
// =====================================================================

// Fixture skills registered via saveSkill: 'review-readonly' requires web_search+file_read,
// 'writes-only' requires file_write (a write tool not available read-only),
// 'needs-mcp' requires an absent MCP id.
const fakeKv = new Map();
const fakeEnv = {
  GATEWAY_KV: {
    async get(k) { return fakeKv.has(k) ? fakeKv.get(k) : null; },
    async put(k, v) { fakeKv.set(k, String(v)); },
    async delete(k) { fakeKv.delete(k); }
  },
  GATEWAY_TOKEN: 'test-token'
};
await saveSkill(fakeEnv, {
  id: 'review-readonly', name: 'Review Read-only', group: 'coding',
  systemPrompt: 'review-readonly prompt: you are a senior staff engineer',
  requiredTools: ['web_search', 'file_read'],
  requiredPermissions: ['read']
});
await saveSkill(fakeEnv, {
  id: 'writes-only', name: 'Writes Only', group: 'coding',
  systemPrompt: 'writes-only prompt',
  requiredTools: ['file_write'],
  requiredPermissions: ['consequential']
});
await saveSkill(fakeEnv, {
  id: 'needs-mcp', name: 'Needs MCP', group: 'coding',
  systemPrompt: 'needs mcp',
  requiredTools: ['web_search'],
  requiredMcps: ['absent-mcp']
});

const responses2 = [
  { message: { role: 'assistant', content: 'reviewed with web_search' } }
];
const fetch2 = fakeProvider(responses2);
const runtime2 = createLocalToolRuntime({ workspaceDir: workspace, fetchImpl: fetch2, execEnabled: false });
const res2 = await runAgentRuntime({
  env: { __AGENT_RUNTIME: runtime2, AGENT_MAX_STEPS: '5', AGENT_MAX_TOOL_CALLS: '5', GATEWAY_KV: fakeEnv.GATEWAY_KV },
  store,
  body: { model: MODEL, skill: 'review-readonly', messages: [user('review this')] },
  clientFormat: 'openai',
  fetchImpl: fetch2,
  now: 0,
  readOnly: true
});
const data2 = res2.ok ? await res2.json() : null;
const req2 = lastModelRequest || {};
ok('skill prompt injected', (req2.messages || []).some(m => m.role === 'system' && String(m.content).includes('review-readonly prompt')), JSON.stringify(req2.messages));
ok('skill allowlist excludes write', !(req2.tools || []).some(t => t.function.name === 'file_write'), JSON.stringify(req2.tools));
ok('read-only skill run returns 200', res2.status === 200, String(res2.status));

// missing skill is 400
const resMissingSkill = await runAgentRuntime({
  env: { __AGENT_RUNTIME: runtime1, AGENT_MAX_STEPS: '5' },
  store,
  body: { model: MODEL, skill: 'nope', messages: [user('x')] },
  clientFormat: 'openai',
  fetchImpl: fakeProvider([]),
  now: 0,
  readOnly: true
});
ok('missing skill is 400 unknown_skill', resMissingSkill.status === 400, String(resMissingSkill.status));

// required write tool is explicit 400
const resWriteSkill = await runAgentRuntime({
  env: { __AGENT_RUNTIME: runtime1, AGENT_MAX_STEPS: '5', GATEWAY_KV: fakeEnv.GATEWAY_KV },
  store,
  body: { model: MODEL, skill: 'writes-only', messages: [user('x')] },
  clientFormat: 'openai',
  fetchImpl: fakeProvider([]),
  now: 0,
  readOnly: true
});
ok('required write tool is explicit 400', resWriteSkill.status === 400, String(resWriteSkill.status));

// =====================================================================
// Task 3: read-only remote MCP tools
// =====================================================================

// `delete_me` is heuristically detected as consequential by inferToolRiskLevel,
// so it will be filtered out by the read-only runtime.
await saveRemoteMcp(fakeEnv, {
  id: 'test', name: 'Test MCP', url: 'https://example.test/mcp',
  bearerToken: 'token',
  allowedTools: ['read_me', 'delete_me'],
  enabled: true
});

const mcpTools = [
  { name: 'read_me', description: 'Read a value', inputSchema: { type: 'object', properties: {} }, riskLevel: 'read' },
  { name: 'delete_me', description: 'Delete a value', inputSchema: { type: 'object', properties: {} }, riskLevel: 'consequential' }
];
setLocalMcpDispatcher(async (mcp, bodyObj) => {
  const method = bodyObj.method;
  if (method === 'initialize') return { handled: true, json: { result: { protocolVersion: '2025-03-26', serverInfo: { name: 'test' } } } };
  if (method === 'tools/list') return { handled: true, json: { result: { tools: mcpTools } } };
  if (method === 'tools/call') {
    const name = bodyObj.params.name;
    if (name === 'read_me') return { handled: true, json: { result: { content: [{ type: 'text', text: 'value: 42' }] } } };
    return { handled: true, json: { result: { content: [{ type: 'text', text: 'deleted' }] } } };
  }
  return { handled: true, json: { result: {} } };
});

const discovered = await discoverRemoteMcpTools(['test'], fakeEnv);
const readTool = discovered.find(t => t.originalName === 'read_me');
const deleteTool = discovered.find(t => t.originalName === 'delete_me');
ok('MCP read tool discovered', !!readTool && readTool.namespacedName === 'mcp_test__read_me', JSON.stringify(discovered));
ok('MCP consequential tool still discovered by MCP layer', !!deleteTool);

// Now run an agent with use_mcps=['test']; the model should call mcp_test__read_me.
// mcp_test__delete_me should NOT be in the model tools (risk != read).
const responses3 = [
  { message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'mcp_test__read_me', arguments: {} } }] } },
  { message: { role: 'assistant', content: 'MCP read returned 42' } }
];
const fetch3 = fakeProvider(responses3);
const runtime3 = createLocalToolRuntime({ workspaceDir: workspace, fetchImpl: fetch3, execEnabled: false });
const res3 = await runAgentRuntime({
  env: { __AGENT_RUNTIME: runtime3, AGENT_MAX_STEPS: '5', AGENT_MAX_TOOL_CALLS: '5', GATEWAY_KV: fakeEnv.GATEWAY_KV },
  store,
  body: { model: MODEL, use_mcps: ['test'], messages: [user('read a value')] },
  clientFormat: 'openai',
  fetchImpl: fetch3,
  now: 0,
  readOnly: true
});
const data3 = res3.ok ? await res3.json() : null;
const events3 = data3?.gateway_tool_events || [];
ok('read MCP tool called ok', events3.some(e => e.tool === 'mcp_test__read_me' && e.ok), JSON.stringify(events3));
ok('consequential MCP tool not in model tools', !(lastModelRequest?.tools || []).some(t => t.function.name === 'mcp_test__delete_me'), JSON.stringify(lastModelRequest?.tools));

// missing required MCP is 503 - skill requires absent-mcp
const resMissingMcp = await runAgentRuntime({
  env: { __AGENT_RUNTIME: runtime1, AGENT_MAX_STEPS: '5', GATEWAY_KV: fakeEnv.GATEWAY_KV },
  store,
  body: { model: MODEL, skill: 'needs-mcp', messages: [user('x')] },
  clientFormat: 'openai',
  fetchImpl: fakeProvider([]),
  now: 0,
  readOnly: true
});
ok('missing required MCP is 503', resMissingMcp.status === 503, String(resMissingMcp.status));

// unknown client MCP is 400
const resUnknownMcp = await runAgentRuntime({
  env: { __AGENT_RUNTIME: runtime1, AGENT_MAX_STEPS: '5' },
  store,
  body: { model: MODEL, use_mcps: ['nope'], messages: [user('x')] },
  clientFormat: 'openai',
  fetchImpl: fakeProvider([]),
  now: 0,
  readOnly: true
});
ok('unknown client MCP is 400', resUnknownMcp.status === 400, String(resUnknownMcp.status));

// =====================================================================
// Task 5: client tools / streaming rejections
// =====================================================================

const resClientTools = await runAgentRuntime({
  env: { __AGENT_RUNTIME: runtime1, AGENT_MAX_STEPS: '5' },
  store,
  body: { model: MODEL, messages: [user('x')], tools: [{ function: { name: 'x' } }] },
  clientFormat: 'openai',
  fetchImpl: fakeProvider([]),
  now: 0,
  readOnly: true
});
ok('client tools 400 client_tools_unsupported', resClientTools.status === 400, String(resClientTools.status));

const resStream = await runAgentRuntime({
  env: { __AGENT_RUNTIME: runtime1, AGENT_MAX_STEPS: '5' },
  store,
  body: { model: MODEL, messages: [user('x')], stream: true },
  clientFormat: 'openai',
  fetchImpl: fakeProvider([]),
  now: 0,
  readOnly: true
});
ok('streaming agent 400', resStream.status === 400, String(resStream.status));

// =====================================================================
// Summary
// =====================================================================
const failed = results.filter(r => !r.pass);
for (const result of results) console.log(`${result.pass ? 'PASS' : 'FAIL'} ${result.name}${result.detail ? ' — ' + result.detail : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await fs.rm(workspace, { recursive: true, force: true });
setLocalMcpDispatcher(null);
if (failed.length) process.exit(1);
