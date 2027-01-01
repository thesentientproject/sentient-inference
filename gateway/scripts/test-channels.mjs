#!/usr/bin/env node
/**
 * Channel adapter tests: webhook secret auth, canonical normalization, the same
 * agent loop as /v1/agent, outbound delivery (platform HTTP when configured,
 * JSON echo otherwise), and per-chat sessions. No network or API keys required.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { handleChannelMessage } from '../src/core/channels.js';
import { createLocalToolRuntime } from '../src/core/agent-local-runtime.js';
import { emptyState } from '../src/core/state.js';

const results = [];
const ok = (name, cond, detail = '') => results.push({ name, pass: !!cond, detail });
const check = (name, cond, detail = '') => { ok(name, cond, detail); if (!cond) console.log(`FAIL ${name} — ${detail}`); };

const TELEGRAM_SECRET = 'telegram-secret';
const SLACK_SECRET = 'slack-secret';

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

function fakeFetch(responses, log) {
  let i = 0;
  return async (url, init) => {
    const u = String(url);
    log.push({ url: u, body: init?.body ? JSON.parse(init.body) : null });
    if (u.includes('text.pollinations.ai')) {
      const next = responses[Math.min(i++, responses.length - 1)];
      const message = next?.message || { role: 'assistant', content: '' };
      return jsonResponse({
        id: 'fake-chatcmpl-1',
        object: 'chat.completion',
        created: 0,
        model: 'fake-model',
        choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      });
    }
    if (u.includes('api.telegram.org')) return jsonResponse({ ok: true, result: { message_id: 1 } });
    if (u.includes('slack.com/api/chat.postMessage')) return jsonResponse({ ok: true });
    throw new Error(`Unexpected fetch: ${u}`);
  };
}

const tempRoot = process.env.SG_TEST_TMP || path.join(os.tmpdir(), 'sentient-gateway-tests');
await fs.mkdir(tempRoot, { recursive: true });
const workspace = await fs.mkdtemp(path.join(tempRoot, 'sg-channels-'));
const memoryKv = new Map();
memoryKv.put = (key, value) => memoryKv.set(key, value);
memoryKv.delete = (key) => memoryKv.delete(key);
const store = { state: emptyState(), keyOverrides: {}, memoryKv };

function envFor(extra = {}) {
  return {
    AGENT_DEFAULT_MODEL: 'pollinations_text/openai-fast',
    AGENT_MAX_STEPS: '4',
    AGENT_MAX_TOOL_CALLS: '6',
    AGENT_STEP_DELAY_MS: '0',
    __AGENT_RUNTIME: createLocalToolRuntime({
      workspaceDir: workspace,
      fetchImpl: async () => { throw new Error('Unexpected tool fetch'); },
      execEnabled: false
    }),
    ...extra
  };
}

async function channel(channelName, payload, headers, env, rawBody, responses = [{ message: { role: 'assistant', content: 'CHANNEL_OK' } }]) {
  const log = [];
  const fetchImpl = fakeFetch(responses, log);
  const result = await handleChannelMessage({
    channel: channelName,
    payload,
    headers,
    rawBody: rawBody ?? JSON.stringify(payload),
    env,
    store,
    fetchImpl,
    now: 0
  });
  return { ...result, log };
}

const tgPayload = {
  message: {
    message_id: 101,
    date: 1700000000,
    chat: { id: 42, type: 'private' },
    from: { id: 7, username: 'alice', first_name: 'Alice' },
    text: 'What is the capital of France?'
  }
};
const tgHeaders = (secret) => new Headers(secret ? { 'x-telegram-bot-api-secret-token': secret } : {});

const missing = await channel('telegram', tgPayload, tgHeaders(''), envFor());
check('telegram rejects missing secret', missing.status === 401 && missing.body.error?.code === 'channel_unauthorized', JSON.stringify(missing.body));

const wrong = await channel('telegram', tgPayload, tgHeaders('wrong'), envFor({ TELEGRAM_WEBHOOK_SECRET: TELEGRAM_SECRET }));
check('telegram rejects wrong secret', wrong.status === 401, JSON.stringify(wrong.body));

const echo = await channel('telegram', tgPayload, tgHeaders(TELEGRAM_SECRET), envFor({ TELEGRAM_WEBHOOK_SECRET: TELEGRAM_SECRET }));
const echoProviderCall = echo.log.find(c => c.url.includes('text.pollinations.ai'));
check('telegram runs agent and echoes without bot token', echo.status === 200 && echo.body.ok && echo.body.reply === 'CHANNEL_OK' && echo.body.delivered === false && echo.body.mode === 'echo' && Boolean(echoProviderCall), JSON.stringify(echo.body));
check('telegram normalizes peer/sender', echo.body.peer === '42', JSON.stringify(echo.body.peer));

const second = await channel('telegram', { ...tgPayload, message: { ...tgPayload.message, message_id: 102, text: 'And the capital of Germany?' } }, tgHeaders(TELEGRAM_SECRET), envFor({ TELEGRAM_WEBHOOK_SECRET: TELEGRAM_SECRET }));
const secondProviderCall = second.log.find(c => c.url.includes('text.pollinations.ai'));
const sawAssistant = secondProviderCall?.body?.messages?.some(m => m.role === 'assistant' && m.content === 'CHANNEL_OK');
check('telegram keeps per-chat session', second.status === 200 && sawAssistant, JSON.stringify(secondProviderCall?.body?.messages));

const delivered = await channel('telegram', tgPayload, tgHeaders(TELEGRAM_SECRET), envFor({ TELEGRAM_WEBHOOK_SECRET: TELEGRAM_SECRET, TELEGRAM_BOT_TOKEN: 'bot-token' }));
const send = delivered.log.find(c => c.url.includes('sendMessage') && c.url.includes('api.telegram.org'));
check('telegram delivers through Bot API when configured', delivered.status === 200 && delivered.body.delivered === true && delivered.body.mode === 'telegram' && String(send?.body?.chat_id) === '42' && send?.body?.text === 'CHANNEL_OK', JSON.stringify({ body: delivered.body, send: send?.body }));

const slackRaw = JSON.stringify({ type: 'event_callback', event: { type: 'message', channel: 'C1', user: 'U1', text: 'hello slack', ts: '1700000001.000100' } });
const slackTs = String(Math.floor(Date.now() / 1000));
const slackSig = () => 'v0=' + crypto.createHmac('sha256', SLACK_SECRET).update(`v0:${slackTs}:${slackRaw}`).digest('hex');
const slackEnv = envFor({ SLACK_SIGNING_SECRET: SLACK_SECRET });

const slackBad = await channel('slack', JSON.parse(slackRaw), new Headers({ 'x-slack-request-timestamp': slackTs, 'x-slack-signature': 'v0=deadbeef' }), slackEnv, slackRaw);
check('slack rejects bad signature', slackBad.status === 401, JSON.stringify(slackBad.body));

const slackOk = await channel('slack', JSON.parse(slackRaw), new Headers({ 'x-slack-request-timestamp': slackTs, 'x-slack-signature': slackSig() }), slackEnv, slackRaw);
check('slack accepts valid signature and echoes', slackOk.status === 200 && slackOk.body.reply === 'CHANNEL_OK' && slackOk.body.mode === 'echo', JSON.stringify(slackOk.body));

const discordPayload = {
  type: 1,
  id: 'int-1',
  channel_id: 'C2',
  guild_id: 'G1',
  data: { name: 'ask', options: [{ name: 'question', value: 'discord question' }] },
  member: { user: { id: 'U2', username: 'bob', global_name: 'Bob' } }
};
const discord = await channel('discord', discordPayload, new Headers({ 'x-channel-secret': 'discord-secret' }), envFor({ DISCORD_CHANNEL_SECRET: 'discord-secret' }));
check('discord normalizes interaction and echoes', discord.status === 200 && discord.body.reply === 'CHANNEL_OK' && discord.body.peer === 'C2', JSON.stringify(discord.body));

const generic = await channel('webhook', { text: 'generic question', chat: 'general', user: 'u3' }, new Headers({ 'x-channel-secret': 'webhook-secret' }), envFor({ WEBHOOK_CHANNEL_SECRET: 'webhook-secret' }));
check('generic webhook works', generic.status === 200 && generic.body.reply === 'CHANNEL_OK', JSON.stringify(generic.body));

const empty = await channel('telegram', { ...tgPayload, message: { ...tgPayload.message, text: '   ' } }, tgHeaders(TELEGRAM_SECRET), envFor({ TELEGRAM_WEBHOOK_SECRET: TELEGRAM_SECRET }));
check('telegram ignores empty text', empty.status === 200 && empty.body.ignored === true, JSON.stringify(empty.body));

const unsupported = await handleChannelMessage({
  channel: 'signal',
  payload: { text: 'hi' },
  headers: new Headers(),
  rawBody: '{}',
  env: envFor(),
  store,
  fetchImpl: fakeFetch([], []),
  now: 0
});
check('unsupported channel rejected', unsupported.status === 400, JSON.stringify(unsupported.body));

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  console.log('\nFailures:');
  for (const f of failed) console.log(`- ${f.name}: ${f.detail}`);
  process.exitCode = 1;
}