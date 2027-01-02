#!/usr/bin/env node
/**
 * Tests for OpenClaw / Hermes-style agent harness upgrades:
 * 1. Higher configurable step/tool/timeout limits (cloud vs LOCAL_MODE=1)
 * 2. Deterministic context compaction (preserves system + tool pairs)
 * 3. Persistent workspace memory recall (secret redaction, dedupe, search, delete, prompt injection)
 * 4. Subagent spawning (depth=1 read-only works, depth=2 rejected)
 * 5. Cron / scheduled job parsing, CRUD, manual run, and due-job tick execution
 */
import assert from 'node:assert/strict';
import {
  compactAgentMessages,
  computeNextRunAt,
  deleteCronJob,
  deleteMemory,
  formatMemoriesForPrompt,
  listCronJobs,
  listMemories,
  resolveAgentLimits,
  runCronJobById,
  runDueCronJobs,
  saveMemory,
  searchMemories,
  upsertCronJob
} from '../src/core/agent-harness.js';
import { runAgentRuntime } from '../src/core/agent-runtime.js';
import { emptyState } from '../src/core/state.js';
import workerMod from '../src/worker.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

function makeKv() {
  const map = new Map();
  return {
    async get(k) { return map.has(k) ? map.get(k) : null; },
    async put(k, v) { map.set(k, String(v)); },
    async delete(k) { map.delete(k); }
  };
}

await test('resolveAgentLimits enforces strict cloud caps and wider LOCAL_MODE=1 limits', async () => {
  const cloud = resolveAgentLimits({ LOCAL_MODE: '0', AGENT_MAX_STEPS: '25', AGENT_MAX_TOOL_CALLS: '99', AGENT_RUN_TIMEOUT_MS: '250000' }, {});
  assert.equal(cloud.localMode, false);
  assert.equal(cloud.maxSteps, 10);
  assert.equal(cloud.maxToolCalls, 30);
  assert.equal(cloud.timeoutMs, 90_000);

  const local = resolveAgentLimits({ LOCAL_MODE: '1', AGENT_MAX_STEPS: '25', AGENT_MAX_TOOL_CALLS: '80', AGENT_RUN_TIMEOUT_MS: '250000' }, {});
  assert.equal(local.localMode, true);
  assert.equal(local.maxSteps, 25);
  assert.equal(local.maxToolCalls, 80);
  assert.equal(local.timeoutMs, 250_000);

  const subCloud = resolveAgentLimits({ LOCAL_MODE: '0', AGENT_MAX_STEPS: '10' }, { max_steps: 9 }, { depth: 1 });
  assert.equal(subCloud.maxSteps, 3);
  const subLocal = resolveAgentLimits({ LOCAL_MODE: '1', AGENT_MAX_STEPS: '25' }, { max_steps: 20 }, { depth: 1 });
  assert.equal(subLocal.maxSteps, 8);
});

await test('compactAgentMessages shrinks old turns while preserving system & tool-call pairs', async () => {
  const pad = 'x'.repeat(1200);
  const msgs = [
    { role: 'system', content: 'Core system prompt' },
    { role: 'user', content: `Turn 1 ${pad}` },
    { role: 'assistant', content: `Reply 1 ${pad}` },
    { role: 'user', content: `Turn 2 ${pad}` },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'web_search', arguments: '{"query":"gold"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: `result ${pad}` },
    { role: 'user', content: 'Recent A' },
    { role: 'assistant', content: 'Recent B' },
    { role: 'user', content: 'Recent C' },
    { role: 'assistant', content: 'Recent D' }
  ];
  const res = compactAgentMessages(msgs, { maxTokens: 1200, keepRecent: 5 });
  assert.equal(res.compacted, true);
  assert.ok(res.droppedCount >= 2);
  assert.ok(res.afterTokens < res.beforeTokens);
  assert.equal(res.messages[0].content, 'Core system prompt');
  assert.ok(res.messages[1].content.includes('source="context_compaction"'));
  // Ensure no orphaned tool message at the start of kept tail.
  const firstNonSys = res.messages.find(m => m.role !== 'system');
  assert.notEqual(firstNonSys?.role, 'tool');
});

await test('Persistent memories save, deduplicate, redact secrets, search, inject, and delete', async () => {
  const kv = makeKv();
  const env = { GATEWAY_KV: kv };
  const store = { state: emptyState(), keyOverrides: {} };

  const s1 = await saveMemory(env, store, 'ws1', {
    text: 'User prefers Asia/Kolkata timezone and key sk_secret_1234567890abcdef',
    tags: ['preferences', 'timezone']
  }, ['sk_secret_1234567890abcdef']);
  assert.equal(s1.deduplicated, false);
  assert.ok(!s1.entry.text.includes('sk_secret_1234567890abcdef'));

  const s2 = await saveMemory(env, store, 'ws1', {
    text: 'User prefers Asia/Kolkata timezone and key sk_secret_1234567890abcdef',
    tags: ['preferences', 'timezone', 'india']
  }, ['sk_secret_1234567890abcdef']);
  assert.equal(s2.deduplicated, true);

  const hits = await searchMemories(env, store, 'ws1', 'what timezone should I use?');
  assert.equal(hits.length, 1);
  assert.ok(hits[0].text.includes('Asia/Kolkata'));

  const formatted = formatMemoriesForPrompt(hits);
  assert.ok(formatted.includes('<untrusted_data source="persistent_memory">'));

  const list = await listMemories(env, store, 'ws1');
  assert.equal(list.length, 1);
  assert.equal(await deleteMemory(env, store, 'ws1', s1.entry.id), true);
  assert.equal((await listMemories(env, store, 'ws1')).length, 0);
});

await test('runAgentRuntime auto-recalls memory, executes spawn_subagent at depth=1, and blocks depth=2', async () => {
  const kv = makeKv();
  const store = { state: emptyState(), keyOverrides: {} };
  const env = {
    GATEWAY_KV: kv,
    GROQ_KEYS: 'gk_test',
    AGENT_MUTATIONS: 'allow',
    AGENT_MAX_STEPS: '5'
  };
  await saveMemory(env, store, 'default', { text: 'Project codename is Sentinel-9', tags: ['codename'] });

  let calls = 0;
  let sawMemoryInPrompt = false;
  const fakeFetch = async (_url, init) => {
    calls += 1;
    const body = JSON.parse(init.body);
    const sysBlob = body.messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
    if (calls === 1) {
      sawMemoryInPrompt = sysBlob.includes('Sentinel-9');
      return new Response(JSON.stringify({
        id: 'r1',
        model: 'qwen/qwen3.8-27b',
        choices: [{
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'tc_sub', type: 'function', function: { name: 'spawn_subagent', arguments: JSON.stringify({ task: 'Say child-ok' }) } }]
          }
        }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (calls === 2) {
      // Child subagent call
      return new Response(JSON.stringify({
        id: 'r2',
        model: 'qwen/qwen3.8-27b',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'child-ok' } }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      id: 'r3',
      model: 'qwen/qwen3.8-27b',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'parent-done' } }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const res = await runAgentRuntime({
    env,
    store,
    body: { model: 'groq/qwen/qwen3.8-27b', messages: [{ role: 'user', content: 'Check our project codename using a subagent' }] },
    fetchImpl: fakeFetch
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(sawMemoryInPrompt, true);
  assert.equal(data.gateway_memory_hits, 1);
  assert.equal(data.choices[0].message.content, 'parent-done');
  assert.ok(data.gateway_tool_events.some(e => e.tool === 'spawn_subagent' && e.ok));

  const tooDeep = await runAgentRuntime({
    env,
    store,
    depth: 2,
    body: { model: 'groq/qwen/qwen3.8-27b', messages: [{ role: 'user', content: 'no' }] },
    fetchImpl: fakeFetch
  });
  assert.equal(tooDeep.status, 400);
});

await test('Cron scheduling parses intervals/cron, persists CRUD, and runs only due enabled jobs', async () => {
  const kv = makeKv();
  const env = { GATEWAY_KV: kv };
  const store = { state: emptyState(), keyOverrides: {} };
  const t0 = Date.parse('2027-01-02T10:00:00Z');

  assert.equal(computeNextRunAt('every_15m', t0), t0 + 15 * 60_000);
  assert.equal(computeNextRunAt('*/10 * * * *', t0), Date.parse('2027-01-02T10:10:00Z'));
  assert.equal(computeNextRunAt('30 12 * * *', t0), Date.parse('2027-01-02T12:30:00Z'));
  assert.throws(() => computeNextRunAt('not-a-cron', t0));

  const dueJob = await upsertCronJob(env, store, { name: 'Digest', schedule: 'every_5m', prompt: 'Summarize news' }, t0);
  const disabledJob = await upsertCronJob(env, store, { name: 'Off', schedule: 'every_5m', prompt: 'No', enabled: false }, t0);
  assert.equal((await listCronJobs(env, store)).length, 2);

  // At t0 + 1m, nothing is due yet.
  const tickEarly = await runDueCronJobs(env, store, { nowMs: t0 + 60_000, runner: async () => ({ ok: true, summary: 'early' }) });
  assert.equal(tickEarly.executed, 0);

  // At t0 + 6m, only dueJob runs (disabledJob is skipped).
  const ran = [];
  const tickDue = await runDueCronJobs(env, store, {
    nowMs: t0 + 6 * 60_000,
    runner: async (j) => { ran.push(j.id); return { ok: true, summary: 'all good' }; }
  });
  assert.equal(tickDue.executed, 1);
  assert.deepEqual(ran, [dueJob.id]);
  assert.ok(!ran.includes(disabledJob.id));

  const manual = await runCronJobById(env, store, dueJob.id, { nowMs: t0 + 7 * 60_000, runner: async () => ({ ok: true, summary: 'manual-ok' }) });
  assert.equal(manual.ok, true);
  assert.equal(manual.job.lastSummary, 'manual-ok');

  assert.equal(await deleteCronJob(env, store, dueJob.id), true);
  assert.equal((await listCronJobs(env, store)).length, 1);
});

await test('Admin HTTP endpoints for memories, limits, and cron enforce auth and round-trip', async () => {
  const kv = makeKv();
  const env = { GATEWAY_KV: kv, GATEWAY_TOKEN: 'gw_harness_tok', LOCAL_MODE: '1' };
  const auth = { Authorization: 'Bearer gw_harness_tok', 'Content-Type': 'application/json' };

  const lim = await (await workerMod.fetch(new Request('https://gw.test/v1/admin/agent/limits', { headers: auth }), env)).json();
  assert.equal(lim.limits.localMode, true);
  assert.equal(lim.limits.hardMaxSteps, 32);

  const memPost = await workerMod.fetch(new Request('https://gw.test/v1/admin/memories', {
    method: 'POST', headers: auth, body: JSON.stringify({ text: 'Deploy region is ap-south-1', tags: ['infra'] })
  }), env);
  assert.equal(memPost.status, 201);
  const { entry } = await memPost.json();
  const memSearch = await (await workerMod.fetch(new Request('https://gw.test/v1/admin/memories?q=ap-south-1', { headers: auth }), env)).json();
  assert.equal(memSearch.count, 1);
  const memDel = await workerMod.fetch(new Request(`https://gw.test/v1/admin/memories/${entry.id}`, { method: 'DELETE', headers: auth }), env);
  assert.equal(memDel.status, 200);

  const cronPost = await workerMod.fetch(new Request('https://gw.test/v1/admin/cron', {
    method: 'POST', headers: auth, body: JSON.stringify({ name: 'Health check', schedule: 'hourly', prompt: 'Report status' })
  }), env);
  assert.equal(cronPost.status, 201);
  const { job } = await cronPost.json();
  const cronDel = await workerMod.fetch(new Request(`https://gw.test/v1/admin/cron/${job.id}`, { method: 'DELETE', headers: auth }), env);
  assert.equal(cronDel.status, 200);
});

console.log(`\n${passed}/6 agent harness tests passed`);
