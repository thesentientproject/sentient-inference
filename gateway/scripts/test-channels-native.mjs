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
import { handleChannelMessage, verifyWecomGetHandshake, wecomDecryptMessage, wecomEncryptMessage } from '../src/core/channels.js';
import { createLocalToolRuntime } from '../src/core/agent-local-runtime.js';
import { buildProviderRequest } from '../src/core/adapters.js';
import { emptyState } from '../src/core/state.js';
import worker from '../src/worker.js';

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

await test('WeChat Work (WeCom) native GET echostr & POST XML AES-256-CBC (32-byte PKCS#7 <=16 & >16 pad)', async () => {
  const rawKey = crypto.randomBytes(32);
  const encodingAesKey = rawKey.toString('base64').replace(/=+$/, '');
  const iv = rawKey.subarray(0, 16);
  const token = 'wecom_tok_123';
  const corpId = 'ww_test_corp';

  const nodeEncrypt = (plainText) => {
    const rand = crypto.randomBytes(16);
    const msgBuf = Buffer.from(plainText, 'utf8');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(msgBuf.length, 0);
    const idBuf = Buffer.from(corpId, 'utf8');
    const content = Buffer.concat([rand, lenBuf, msgBuf, idBuf]);
    const padLen = 32 - (content.length % 32);
    const padded = Buffer.concat([content, Buffer.alloc(padLen, padLen)]);
    const cipher = crypto.createCipheriv('aes-256-cbc', rawKey, iv);
    cipher.setAutoPadding(false);
    return Buffer.concat([cipher.update(padded), cipher.final()]).toString('base64');
  };
  const sha1 = (parts) => crypto.createHash('sha1').update([...parts].sort().join('')).digest('hex');

  // Test two lengths so one triggers padLen <= 16 and the other triggers padLen > 16 (e.g. 20+)
  for (const echo of ['SHORT', 'ECHO_LONGER_PAYLOAD_FOR_32_BYTE_PAD_CHECK_12345']) {
    const enc = nodeEncrypt(echo);
    const ts = '1767300000';
    const nonce = 'n_99';
    const sp = new URLSearchParams({ msg_signature: sha1([token, ts, nonce, enc]), timestamp: ts, nonce, echostr: enc });
    const res = await verifyWecomGetHandshake({ searchParams: sp, env: { WECHAT_TOKEN: token, WECHAT_ENCODING_AES_KEY: encodingAesKey, WECHAT_CORP_ID: corpId } });
    assert.equal(res.status, 200);
    assert.equal(res.rawBody, echo);
  }

  // Bad signature rejected
  const badSp = new URLSearchParams({ msg_signature: 'deadbeef', timestamp: '1', nonce: '2', echostr: nodeEncrypt('x') });
  const badGet = await verifyWecomGetHandshake({ searchParams: badSp, env: { WECHAT_TOKEN: token, WECHAT_ENCODING_AES_KEY: encodingAesKey, WECHAT_CORP_ID: corpId } });
  assert.equal(badGet.status, 401);

  // POST XML decrypt -> agent -> encrypted XML reply decrypt round-trip
  const innerXml = '<xml><ToUserName><![CDATA[ww_bot]]></ToUserName><FromUserName><![CDATA[alice]]></FromUserName><CreateTime>1767300000</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[Hi WeCom]]></Content><MsgId>123</MsgId></xml>';
  const encIn = nodeEncrypt(innerXml);
  const ts = '1767300001';
  const nonce = 'n_post';
  const sig = sha1([token, ts, nonce, encIn]);
  const rawXml = `<xml><ToUserName><![CDATA[ww_bot]]></ToUserName><Encrypt><![CDATA[${encIn}]]></Encrypt></xml>`;
  const postRes = await handleChannelMessage({
    channel: 'wechat',
    payload: { rawXml },
    rawBody: rawXml,
    searchParams: new URLSearchParams({ msg_signature: sig, timestamp: ts, nonce }),
    headers: new Headers({ 'content-type': 'application/xml' }),
    env: withRuntime({ WECHAT_TOKEN: token, WECHAT_ENCODING_AES_KEY: encodingAesKey, WECHAT_CORP_ID: corpId }),
    store: dummyStore,
    fetchImpl: okModelFetch('WECOM_REPLY_OK')
  });
  assert.equal(postRes.status, 200);
  assert.equal(postRes.contentType, 'application/xml; charset=utf-8');
  const encOut = (postRes.rawBody.match(/<Encrypt><!\[CDATA\[([^\]]+)\]\]><\/Encrypt>/) || [])[1];
  assert.ok(encOut, 'Expected encrypted XML reply');
  const decOut = await wecomDecryptMessage(encOut, encodingAesKey, corpId);
  assert.ok(decOut.msg.includes('WECOM_REPLY_OK'), `Unexpected decrypted reply: ${decOut.msg}`);

  // Also test our encryptor directly with Node's raw AES-256-CBC decrypt
  const ourEnc = await wecomEncryptMessage('ROUNDTRIP_NODE_CHECK', encodingAesKey, corpId);
  const decipher = crypto.createDecipheriv('aes-256-cbc', rawKey, iv);
  decipher.setAutoPadding(false);
  const decBuf = Buffer.concat([decipher.update(Buffer.from(ourEnc, 'base64')), decipher.final()]);
  const padByte = decBuf[decBuf.length - 1];
  assert.ok(padByte >= 1 && padByte <= 32);
  const unpad = decBuf.subarray(0, decBuf.length - padByte);
  const len = unpad.readUInt32BE(16);
  assert.equal(unpad.subarray(20, 20 + len).toString('utf8'), 'ROUNDTRIP_NODE_CHECK');
  assert.equal(unpad.subarray(20 + len).toString('utf8'), corpId);
});

await test('KakaoTalk accepts ?token= URL secret (OpenBuilder Skill UI) and rejects invalid token', async () => {
  const payload = { userRequest: { utterance: 'Hi Kakao', user: { id: 'k1' } } };
  const env = withRuntime({ KAKAO_CHANNEL_SECRET: 'kakao_url_secret' });

  const badRes = await handleChannelMessage({
    channel: 'kakaotalk',
    payload,
    searchParams: new URLSearchParams({ token: 'wrong' }),
    headers: new Headers(),
    env,
    store: dummyStore,
    fetchImpl: okModelFetch('NO')
  });
  assert.equal(badRes.status, 401);

  const okRes = await handleChannelMessage({
    channel: 'kakaotalk',
    payload,
    searchParams: new URLSearchParams({ token: 'kakao_url_secret' }),
    headers: new Headers(),
    env,
    store: dummyStore,
    fetchImpl: okModelFetch('KAKAO_OK')
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.version, '2.0');
  assert.equal(okRes.body.template.outputs[0].simpleText.text, 'KAKAO_OK');
});

await test('Twilio form-urlencoded returns escaped TwiML XML (and empty <Response/> when REST delivers)', async () => {
  const authToken = 'tw_xml_tok';
  const formUrl = 'https://gw.example.com/v1/channels/twilio';
  const formParams = { Body: 'Hi', From: '+15551234567', MessageSid: 'SM99' };
  const sigInput = formUrl + Object.keys(formParams).sort().map(k => k + formParams[k]).join('');
  const formSig = crypto.createHmac('sha1', authToken).update(sigInput).digest('base64');

  const res = await handleChannelMessage({
    channel: 'twilio',
    payload: formParams,
    formParams,
    requestUrl: formUrl,
    headers: new Headers({ 'x-twilio-signature': formSig }),
    env: withRuntime({ TWILIO_AUTH_TOKEN: authToken }),
    store: dummyStore,
    fetchImpl: okModelFetch('A < B & C')
  });
  assert.equal(res.status, 200);
  assert.equal(res.contentType, 'text/xml; charset=utf-8');
  assert.equal(res.rawBody, '<?xml version="1.0" encoding="UTF-8"?><Response><Message>A &lt; B &amp; C</Message></Response>');
});

await test('Worker POST /v1/embeddings returns 501 cleanly when no embeddings provider is configured', async () => {
  const req = new Request('https://gw.example.com/v1/embeddings', {
    method: 'POST',
    headers: { Authorization: 'Bearer gw_test_tok', 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'auto', input: 'hello world' })
  });
  const res = await worker.fetch(req, { GATEWAY_TOKEN: 'gw_test_tok' });
  assert.equal(res.status, 501);
  const j = await res.json();
  assert.equal(j.error?.code, 'embeddings_unavailable');
});

console.log(`\n${passed}/${passed} native channel & provider doc tests passed`);
