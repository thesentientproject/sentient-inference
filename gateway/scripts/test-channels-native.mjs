/**
 * Cryptographic proof tests for latest official native webhook verification:
 *  - Slack Events API: v0:{timestamp}:{rawBody} HMAC-SHA256 + url_verification challenge
 *  - Discord Interactions: Ed25519 (X-Signature-Ed25519 + X-Signature-Timestamp), type 1 PING / type 4 reply
 *  - Twilio Webhooks: form-urlencoded + JSON bodySHA256 with X-Twilio-Signature (HMAC-SHA1 Base64)
 *  - Microsoft Teams Outgoing Webhooks: Authorization: HMAC <Base64 HMAC-SHA256> (Base64-decoded token) + type:"message"
 *  - LINE Messaging API: x-line-signature (Base64 HMAC-SHA256)
 *  - WhatsApp Cloud API: X-Hub-Signature-256 + Graph API v27.0 outbound URL
 *  - Groq payload sanitization (strips logprobs, logit_bias, top_logprobs, forces n=1)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { handleChannelMessage } from '../src/core/channels.js';
import { createLocalToolRuntime } from '../src/core/agent-local-runtime.js';
import { buildProviderRequest } from '../src/core/adapters.js';
import { emptyState } from '../src/core/state.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`PASS ${name}`);
}

const tempRoot = process.env.SG_TEST_TMP || path.join(os.tmpdir(), 'sentient-gateway-tests');
await fs.mkdir(tempRoot, { recursive: true });
const workspace = await fs.mkdtemp(path.join(tempRoot, 'sg-ch-native-'));
const memoryKv = new Map();
memoryKv.put = (k, v) => memoryKv.set(k, v);
memoryKv.delete = (k) => memoryKv.delete(k);
const dummyStore = { state: emptyState(), keyOverrides: {}, memoryKv };
const withRuntime = (extra = {}) => ({
  AGENT_DEFAULT_MODEL: 'pollinations_text/openai-fast',
  AGENT_STEP_DELAY_MS: '0',
  __AGENT_RUNTIME: createLocalToolRuntime({
    workspaceDir: workspace,
    fetchImpl: async () => { throw new Error('Unexpected tool fetch'); },
    execEnabled: false
  }),
  ...extra
});
const okModelFetch = (replyText = 'NATIVE_OK') => async (url) => {
  const u = String(url);
  if (u.includes('graph.facebook.com')) {
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }
  return new Response(JSON.stringify({
    choices: [{ index: 0, message: { role: 'assistant', content: replyText }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

await test('Slack uses official v0:{ts}:{rawBody} basestring, rejects missing v0:, and echoes url_verification', async () => {
  const secret = 'slack_official_secret';
  const ts = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify({ type: 'url_verification', challenge: 'chk_12345' });
  const goodSig = 'v0=' + crypto.createHmac('sha256', secret).update(`v0:${ts}:${rawBody}`).digest('hex');
  const legacyBadSig = 'v0=' + crypto.createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest('hex');

  const okRes = await handleChannelMessage({
    channel: 'slack',
    payload: JSON.parse(rawBody),
    rawBody,
    headers: new Headers({ 'x-slack-request-timestamp': ts, 'x-slack-signature': goodSig }),
    env: { SLACK_SIGNING_SECRET: secret },
    store: dummyStore
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.challenge, 'chk_12345');

  const badRes = await handleChannelMessage({
    channel: 'slack',
    payload: JSON.parse(rawBody),
    rawBody,
    headers: new Headers({ 'x-slack-request-timestamp': ts, 'x-slack-signature': legacyBadSig }),
    env: { SLACK_SIGNING_SECRET: secret },
    store: dummyStore
  });
  assert.equal(badRes.status, 401);
});

await test('Discord native Ed25519 verifies PING (type 1), returns type 4 for command (type 2), rejects forged sig', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const pubHex = spki.subarray(spki.length - 32).toString('hex');
  const ts = String(Math.floor(Date.now() / 1000));

  const pingBody = JSON.stringify({ type: 1 });
  const pingSig = crypto.sign(null, Buffer.from(ts + pingBody), privateKey).toString('hex');
  const pingOk = await handleChannelMessage({
    channel: 'discord',
    payload: { type: 1 },
    rawBody: pingBody,
    headers: new Headers({ 'x-signature-ed25519': pingSig, 'x-signature-timestamp': ts }),
    env: { DISCORD_PUBLIC_KEY: pubHex },
    store: dummyStore
  });
  assert.equal(pingOk.status, 200);
  assert.equal(pingOk.body.type, 1);

  const cmdPayload = {
    type: 2,
    id: 'int_2',
    channel_id: 'ch_2',
    data: { name: 'ask', options: [{ name: 'prompt', value: 'Hi Discord' }] },
    member: { user: { id: 'u1', username: 'alice' } }
  };
  const cmdBody = JSON.stringify(cmdPayload);
  const cmdSig = crypto.sign(null, Buffer.from(ts + cmdBody), privateKey).toString('hex');
  const cmdOk = await handleChannelMessage({
    channel: 'discord',
    payload: cmdPayload,
    rawBody: cmdBody,
    headers: new Headers({ 'x-signature-ed25519': cmdSig, 'x-signature-timestamp': ts }),
    env: withRuntime({ DISCORD_PUBLIC_KEY: pubHex }),
    store: dummyStore,
    fetchImpl: okModelFetch('DISCORD_TYPE4_OK')
  });
  assert.equal(cmdOk.status, 200);
  assert.equal(cmdOk.body.type, 4);
  assert.equal(cmdOk.body.data?.content, 'DISCORD_TYPE4_OK');

  const badRes = await handleChannelMessage({
    channel: 'discord',
    payload: { type: 1 },
    rawBody: pingBody,
    headers: new Headers({ 'x-signature-ed25519': '00'.repeat(64), 'x-signature-timestamp': ts }),
    env: { DISCORD_PUBLIC_KEY: pubHex },
    store: dummyStore
  });
  assert.equal(badRes.status, 401);
});

await test('Twilio native X-Twilio-Signature verifies form-urlencoded and JSON bodySHA256, rejects tampered', async () => {
  const authToken = 'tw_test_auth_token_123';
  const formUrl = 'https://gw.example.com/v1/channels/twilio';
  const formParams = { Body: 'Hello Twilio', From: '+15551234567', MessageSid: 'SM123' };
  const sigInput = formUrl + Object.keys(formParams).sort().map(k => k + formParams[k]).join('');
  const formSig = crypto.createHmac('sha1', authToken).update(sigInput).digest('base64');

  const env = withRuntime({ TWILIO_AUTH_TOKEN: authToken });

  const badForm = await handleChannelMessage({
    channel: 'twilio',
    payload: formParams,
    formParams,
    requestUrl: formUrl,
    headers: new Headers({ 'x-twilio-signature': 'INVALID==' }),
    env,
    store: dummyStore,
    fetchImpl: okModelFetch('TWILIO_OK')
  });
  assert.equal(badForm.status, 401);

  const okForm = await handleChannelMessage({
    channel: 'twilio',
    payload: formParams,
    formParams,
    requestUrl: formUrl,
    headers: new Headers({ 'x-twilio-signature': formSig }),
    env,
    store: dummyStore,
    fetchImpl: okModelFetch('TWILIO_OK')
  });
  assert.equal(okForm.status, 200);
  assert.equal(okForm.body.reply, 'TWILIO_OK');

  const rawJson = JSON.stringify({ Body: 'Hello JSON Twilio', From: '+15550001111' });
  const bodySha = crypto.createHash('sha256').update(rawJson).digest('hex');
  const jsonUrl = `https://gw.example.com/v1/channels/twilio?bodySHA256=${bodySha.toUpperCase()}`;
  const jsonSig = crypto.createHmac('sha1', authToken).update(jsonUrl).digest('base64');

  const okJson = await handleChannelMessage({
    channel: 'twilio',
    payload: JSON.parse(rawJson),
    rawBody: rawJson,
    requestUrl: jsonUrl,
    headers: new Headers({ 'x-twilio-signature': jsonSig }),
    env,
    store: dummyStore,
    fetchImpl: okModelFetch('TWILIO_JSON_OK')
  });
  assert.equal(okJson.status, 200);
  assert.equal(okJson.body.reply, 'TWILIO_JSON_OK');

  const tamperedJson = await handleChannelMessage({
    channel: 'twilio',
    payload: { Body: 'TAMPERED', From: '+15550001111' },
    rawBody: JSON.stringify({ Body: 'TAMPERED', From: '+15550001111' }),
    requestUrl: jsonUrl,
    headers: new Headers({ 'x-twilio-signature': jsonSig }),
    env,
    store: dummyStore,
    fetchImpl: okModelFetch('SHOULD_NOT_RUN')
  });
  assert.equal(tamperedJson.status, 401);
});

await test('Microsoft Teams native Authorization: HMAC (Base64-decoded token) verifies and returns type:message', async () => {
  const rawKey = crypto.randomBytes(32);
  const tokenB64 = rawKey.toString('base64');
  const rawBody = JSON.stringify({ text: 'Hello Teams', from: { id: 'u1', name: 'Alice' } });
  const goodSig = crypto.createHmac('sha256', rawKey).update(rawBody).digest('base64');
  const env = withRuntime({ TEAMS_SECURITY_TOKEN: tokenB64 });

  const badRes = await handleChannelMessage({
    channel: 'teams',
    payload: JSON.parse(rawBody),
    rawBody,
    headers: new Headers({ Authorization: 'HMAC AAAAAAAA' }),
    env,
    store: dummyStore
  });
  assert.equal(badRes.status, 401);

  const okRes = await handleChannelMessage({
    channel: 'teams',
    payload: JSON.parse(rawBody),
    rawBody,
    headers: new Headers({ Authorization: `HMAC ${goodSig}` }),
    env,
    store: dummyStore,
    fetchImpl: okModelFetch('TEAMS_OK')
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.type, 'message');
  assert.equal(okRes.body.text, 'TEAMS_OK');
});

await test('LINE x-line-signature (Base64 HMAC-SHA256) verifies valid and rejects invalid', async () => {
  const secret = 'line_secret_abc';
  const rawBody = JSON.stringify({ events: [{ type: 'message', replyToken: 'rt_1', message: { id: 'm1', type: 'text', text: 'Hi LINE' }, source: { userId: 'u_line' } }] });
  const goodSig = crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
  const env = withRuntime({ LINE_CHANNEL_SECRET: secret });

  const badRes = await handleChannelMessage({
    channel: 'line',
    payload: JSON.parse(rawBody),
    rawBody,
    headers: new Headers({ 'x-line-signature': 'invalid==' }),
    env,
    store: dummyStore
  });
  assert.equal(badRes.status, 401);

  const okRes = await handleChannelMessage({
    channel: 'line',
    payload: JSON.parse(rawBody),
    rawBody,
    headers: new Headers({ 'x-line-signature': goodSig }),
    env,
    store: dummyStore,
    fetchImpl: okModelFetch('LINE_OK')
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.reply, 'LINE_OK');
});

await test('WhatsApp Cloud API verifies X-Hub-Signature-256 and sends outbound via Graph API v27.0', async () => {
  const appSecret = 'wa_app_secret';
  const rawBody = JSON.stringify({
    entry: [{ changes: [{ value: { messages: [{ id: 'w1', from: '15551230000', text: { body: 'Hi WA' } }] } }] }]
  });
  const goodSig = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const calledUrls = [];
  const fetchSpy = async (url, init) => {
    calledUrls.push(String(url));
    return okModelFetch('WA_OK')(url, init);
  };
  const env = withRuntime({
    WHATSAPP_APP_SECRET: appSecret,
    WHATSAPP_ACCESS_TOKEN: 'wa_tok',
    WHATSAPP_PHONE_NUMBER_ID: '123456'
  });

  const okRes = await handleChannelMessage({
    channel: 'whatsapp',
    payload: JSON.parse(rawBody),
    rawBody,
    headers: new Headers({ 'x-hub-signature-256': goodSig }),
    env,
    store: dummyStore,
    fetchImpl: fetchSpy
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.delivered, true);
  assert.ok(calledUrls.some(u => u.includes('https://graph.facebook.com/v27.0/123456/messages')), `Expected v27.0 call, got: ${calledUrls.join(', ')}`);
});

await test('Groq buildProviderRequest strips logprobs, logit_bias, top_logprobs and forces n=1', async () => {
  const built = buildProviderRequest(
    { id: 'groq', protocol: 'openai', baseUrl: 'https://api.groq.com/openai/v1' },
    { secret: 'gsk_123' },
    { body: { messages: [{ role: 'user', content: 'hi' }], logprobs: true, top_logprobs: 5, logit_bias: { '1': 2 }, n: 3 }, modelId: 'qwen/qwen3.8-27b', stream: false }
  );
  assert.equal(built.payload.logprobs, undefined);
  assert.equal(built.payload.top_logprobs, undefined);
  assert.equal(built.payload.logit_bias, undefined);
  assert.equal(built.payload.n, 1);
});

console.log(`\n${passed}/${passed} native channel & provider doc tests passed`);
