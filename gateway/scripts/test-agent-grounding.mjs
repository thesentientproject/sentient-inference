/**
 * Offline end-to-end test of the agent loop reliability fixes:
 *  - current date/time (not date-only) injected into the system prompt
 *  - grounding gate forces a websearch call when a current-news question is
 *    answered from memory
 *  - websearch receives freshness/news, returns dated results, and its output
 *    is handed back to the model with role:"tool" + tool_call_id
 *  - final reply keeps its Sources section
 *
 * No network, no secrets: global fetch is mocked for provider + search URLs.
 */
import assert from 'node:assert/strict';
import { runGatewayAgentLoop, buildAgentSystemPrompt } from '../src/agent.js';
import { clearSearchCache } from '../src/websearch.js';

const origFetch = globalThis.fetch;
const providerCalls = [];
const newsDate = new Date(Date.now() - 60 * 60 * 1000).toUTCString();
const articleUrl = 'https://news.example/ai-breakthrough';

function jsonResponse(obj) {
  return new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function chatReply(message, usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }) {
  return jsonResponse({
    id: 'chatcmpl-test',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'openai/gpt-oss-120b',
    choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
    usage
  });
}

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.includes('api.groq.com')) {
    const body = JSON.parse(String(init.body || '{}'));
    providerCalls.push(body);
    const hasToolResult = (body.messages || []).some(m => m.role === 'tool');
    if (!hasToolResult && providerCalls.length === 1) {
      // Deliberately answers news from memory without calling websearch.
      return chatReply({ role: 'assistant', content: 'Old unverified guess from memory.' });
    }
    if (!hasToolResult) {
      // Forced tool_choice call: model now invokes websearch.
      assert.deepEqual(body.tool_choice, { type: 'function', function: { name: 'websearch' } });
      return chatReply({
        role: 'assistant',
        content: null,
        tool_calls: [{
          id: 'call_ws_1',
          type: 'function',
          function: { name: 'websearch', arguments: JSON.stringify({ query: 'latest AI news today', freshness: 'day', news: true, limit: 3 }) }
        }]
      });
    }
    // After the tool result: answer grounded in the dated search result.
    const toolMsg = body.messages.find(m => m.role === 'tool');
    assert.equal(toolMsg.tool_call_id, 'call_ws_1');
    const parsed = JSON.parse(toolMsg.content);
    assert.ok(parsed.results.some(r => r.url === articleUrl && r.publishedAt), 'dated result must reach the model');
    return chatReply({
      role: 'assistant',
      content: `AI breakthrough reported today.\n\nSources:\n- ${articleUrl}`
    });
  }
  if (url.includes('bing.com/news/search')) {
    return new Response(`<?xml version="1.0"?><rss><channel><item>
      <title>AI breakthrough announced today</title>
      <link>${articleUrl}</link>
      <description>Fresh AI news today from the lab.</description>
      <pubDate>${newsDate}</pubDate>
    </item></channel></rss>`, { status: 200, headers: { 'Content-Type': 'application/rss+xml' } });
  }
  if (url.includes('api.duckduckgo.com')) return jsonResponse({});
  if (url.includes('searx.space')) return jsonResponse({ instances: {} });
  return new Response('', { status: 200, headers: { 'Content-Type': 'text/html' } });
};

let pass = 0;
let fail = 0;
const check = async (name, fn) => {
  try { await fn(); pass++; console.log('  ok  ' + name); }
  catch (e) { fail++; console.log('FAIL  ' + name + ' :: ' + e.message); }
};

try {
  clearSearchCache();
  const prompt = buildAgentSystemPrompt({ now: new Date('2026-12-25T10:30:00Z') });
  await check('system prompt carries date+time+weekday and citation rules', () => {
    assert.ok(prompt.includes('2026-12-25T10:30:00.000Z'));
    assert.ok(prompt.includes('Friday'));
    assert.ok(prompt.includes('Sources:'));
  });

  const result = await runGatewayAgentLoop({
    env: { GROQ_KEYS: 'test-key' },
    ctx: {},
    messages: [{ role: 'user', content: "What's the latest AI news today?" }],
    group: 'agent',
    maxSteps: 4,
    conciseOutput: true
  });

  await check('grounding gate forces websearch after text-only answer', () => {
    assert.equal(result.ok, true);
    assert.equal(result.provider, 'groq');
    assert.equal(result.model, 'openai/gpt-oss-120b');
    assert.equal(result.toolTrace.length, 1);
    assert.equal(result.toolTrace[0].tool, 'websearch');
    assert.equal(result.toolTrace[0].ok, true);
  });
  await check('provider saw system date line, tool result, and returned grounded answer', () => {
    assert.equal(providerCalls.length, 3);
    assert.ok(providerCalls[0].messages[0].content.includes('Current date/time:'));
    assert.ok(providerCalls[0].tools.some(t => t.function?.name === 'websearch'));
    assert.equal(result.reply.includes('AI breakthrough'), true);
    assert.ok(result.reply.includes('Sources:'));
    assert.ok(result.reply.includes(articleUrl));
    assert.equal(result.steps, 2);
  });
} finally {
  globalThis.fetch = origFetch;
  clearSearchCache();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
