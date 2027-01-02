/**
 * Thin, canonical channel adapters for the agent loop.
 * Inbound payloads are normalized to one shape, secrets are verified, the same
 * agent/tool/runtime path runs, and replies are delivered through each
 * platform's official HTTP API when credentials are configured (otherwise the
 * gateway echoes the reply in JSON for local testing).
 *
 * Supported: telegram (bot webhook), discord (application command interaction),
 * slack (Events API), and a generic webhook. WhatsApp/Signal/SMS/email adapters
 * are deliberately not claimed here; see docs/research/cross-channel-agent-plan.md.
 */
import { constantTimeEqual } from './http.js';
import { resolveContextConfig, resolvePersonaConfig, buildRuntimeContextBlock } from './config.js';
import { runAgentRuntime } from './agent-runtime.js';
import { handleDoctorMessage } from './doctor-bot.js';

const MAX_TEXT = 4000;

function truncate(text, max = MAX_TEXT) {
  const value = String(text ?? '');
  return value.length <= max ? value : `${value.slice(0, max - 20)}\n\n[truncated]`;
}

function secretError(message = 'Channel webhook secret is invalid') {
  return { status: 401, body: { ok: false, error: { message, type: 'unauthorized', code: 'channel_unauthorized' } } };
}

function badRequest(message, code = 'bad_request') {
  return { status: 400, body: { ok: false, error: { message, type: code, code } } };
}

function ok(body = {}) {
  return { status: 200, body: { ok: true, ...body } };
}

function timingEqual(a, b) {
  return constantTimeEqual(String(a || ''), String(b || ''));
}

export const CHANNEL_CATALOG = [
  {
    id: 'telegram',
    label: 'Telegram',
    category: 'messenger',
    supportedOnWorkers: true,
    webhookPath: '/v1/channels/telegram',
    secretEnv: 'TELEGRAM_WEBHOOK_SECRET',
    tokenEnv: 'TELEGRAM_BOT_TOKEN',
    docsUrl: 'https://core.telegram.org/bots/api#setwebhook',
    steps: 'Create a bot via @BotFather, set TELEGRAM_BOT_TOKEN & TELEGRAM_WEBHOOK_SECRET, then call setWebhook pointing to your webhook URL with secret_token.'
  },
  {
    id: 'discord',
    label: 'Discord',
    category: 'community',
    supportedOnWorkers: true,
    webhookPath: '/v1/channels/discord',
    secretEnv: 'DISCORD_PUBLIC_KEY',
    tokenEnv: 'DISCORD_WEBHOOK_URL',
    extraEnv: ['DISCORD_APPLICATION_ID', 'DISCORD_CHANNEL_SECRET'],
    docsUrl: 'https://discord.com/developers/docs/interactions/receiving-and-responding',
    steps: 'Set DISCORD_PUBLIC_KEY for native Ed25519 verification (X-Signature-Ed25519 + X-Signature-Timestamp), or DISCORD_CHANNEL_SECRET for relay bots. Set DISCORD_APPLICATION_ID or DISCORD_WEBHOOK_URL for outbound replies.'
  },
  {
    id: 'slack',
    label: 'Slack',
    category: 'workspace',
    supportedOnWorkers: true,
    webhookPath: '/v1/channels/slack',
    secretEnv: 'SLACK_SIGNING_SECRET',
    tokenEnv: 'SLACK_BOT_TOKEN',
    docsUrl: 'https://api.slack.com/apis/connections/events-api',
    steps: 'Enable Event Subscriptions pointing to /v1/channels/slack, subscribe to message events, and set SLACK_SIGNING_SECRET + SLACK_BOT_TOKEN.'
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp Cloud API',
    category: 'messenger',
    supportedOnWorkers: true,
    webhookPath: '/v1/channels/whatsapp',
    secretEnv: 'WHATSAPP_APP_SECRET',
    tokenEnv: 'WHATSAPP_ACCESS_TOKEN',
    extraEnv: ['WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID'],
    docsUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks',
    steps: 'Configure Meta App Webhook to /v1/channels/whatsapp using WHATSAPP_VERIFY_TOKEN, set WHATSAPP_APP_SECRET for HMAC-SHA256 verification, and set WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID for replies.'
  },
  {
    id: 'line',
    label: 'LINE Messaging API',
    category: 'messenger',
    supportedOnWorkers: true,
    webhookPath: '/v1/channels/line',
    secretEnv: 'LINE_CHANNEL_SECRET',
    tokenEnv: 'LINE_CHANNEL_ACCESS_TOKEN',
    docsUrl: 'https://developers.line.biz/en/docs/messaging-api/receiving-messages/',
    steps: 'In LINE Developers Console set Webhook URL to /v1/channels/line, copy Channel Secret to LINE_CHANNEL_SECRET, and Channel Access Token to LINE_CHANNEL_ACCESS_TOKEN.'
  },
  {
    id: 'kakaotalk',
    label: 'KakaoTalk (OpenBuilder / Bot Webhook)',
    category: 'messenger',
    supportedOnWorkers: true,
    webhookPath: '/v1/channels/kakaotalk',
    secretEnv: 'KAKAO_CHANNEL_SECRET',
    tokenEnv: null,
    docsUrl: 'https://kakaobusiness.gitbook.io/main/tool/chatbot/skill_guide',
    steps: 'For Kakao i OpenBuilder Skills (no custom header UI), append ?token=<KAKAO_CHANNEL_SECRET> to the webhook URL. For Kakao Talk Bot Webhooks, send custom header x-channel-secret matching KAKAO_CHANNEL_SECRET. Replies return native Skill v2 JSON.'
  },
  {
    id: 'wechat',
    label: 'WeChat Work (WeCom)',
    category: 'messenger',
    supportedOnWorkers: true,
    webhookPath: '/v1/channels/wechat',
    secretEnv: 'WECHAT_TOKEN',
    tokenEnv: 'WECHAT_WEBHOOK_URL',
    extraEnv: ['WECHAT_ENCODING_AES_KEY', 'WECHAT_CORP_ID', 'WECHAT_CHANNEL_SECRET'],
    docsUrl: 'https://developer.work.weixin.qq.com/document/path/90930',
    steps: 'Native Safe Mode: set WECHAT_TOKEN, WECHAT_ENCODING_AES_KEY (43 chars), and optional WECHAT_CORP_ID for official GET echostr verification + POST XML AES-256-CBC (32-byte PKCS#7) + encrypted passive XML reply. Relay mode: set WECHAT_CHANNEL_SECRET and send JSON with x-channel-secret.'
  },
  {
    id: 'twilio',
    label: 'Twilio SMS / WhatsApp',
    category: 'sms',
    supportedOnWorkers: true,
    webhookPath: '/v1/channels/twilio',
    secretEnv: 'TWILIO_AUTH_TOKEN',
    tokenEnv: 'TWILIO_FROM_NUMBER',
    extraEnv: ['TWILIO_ACCOUNT_SID', 'TWILIO_CHANNEL_SECRET'],
    docsUrl: 'https://www.twilio.com/docs/usage/webhooks/webhooks-security',
    steps: 'Point Twilio incoming webhook (form-urlencoded or JSON) to /v1/channels/twilio. Verified natively via X-Twilio-Signature (HMAC-SHA1 with TWILIO_AUTH_TOKEN), or via x-channel-secret with TWILIO_CHANNEL_SECRET.'
  },
  {
    id: 'teams',
    label: 'Microsoft Teams',
    category: 'workspace',
    supportedOnWorkers: true,
    webhookPath: '/v1/channels/teams',
    secretEnv: 'TEAMS_SECURITY_TOKEN',
    tokenEnv: 'TEAMS_INCOMING_WEBHOOK_URL',
    extraEnv: ['TEAMS_WEBHOOK_SECRET'],
    docsUrl: 'https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-outgoing-webhook',
    steps: 'Set TEAMS_SECURITY_TOKEN (Base64 from Teams) for native Authorization: HMAC verification (HMAC-SHA256), or TEAMS_WEBHOOK_SECRET for relay webhooks. Replies return JSON text and optionally post to TEAMS_INCOMING_WEBHOOK_URL.'
  },
  {
    id: 'webhook',
    label: 'Generic Webhook',
    category: 'automation',
    supportedOnWorkers: true,
    webhookPath: '/v1/channels/webhook',
    secretEnv: 'WEBHOOK_CHANNEL_SECRET',
    tokenEnv: null,
    docsUrl: 'https://thesentientproject.github.io/',
    steps: 'POST JSON { "text": "...", "user": "..." } with header x-channel-secret matching WEBHOOK_CHANNEL_SECRET. Reply is returned synchronously in JSON.'
  },
  {
    id: 'signal',
    label: 'Signal (Self-Hosted Bridge)',
    category: 'messenger',
    supportedOnWorkers: false,
    webhookPath: null,
    secretEnv: null,
    tokenEnv: null,
    docsUrl: 'https://github.com/bbernhard/signal-cli-rest-api',
    steps: 'Signal has no serverless webhook API. Run bbernhard/signal-cli-rest-api (Docker/VPS) and bridge inbound envelopes to /v1/channels/webhook with x-channel-secret matching WEBHOOK_CHANNEL_SECRET.'
  }
];

export function buildChannelsView(env = {}, store = null, baseUrl = '') {
  const ov = store?.state?.overrides?.channels || {};
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  return CHANNEL_CATALOG.map(ch => {
    const chOv = ov[ch.id] || {};
    const secretConfigured = ch.secretEnv ? Boolean(String(env?.[ch.secretEnv] || '').trim()) : false;
    const tokenConfigured = ch.tokenEnv ? Boolean(String(env?.[ch.tokenEnv] || '').trim()) : false;
    const extraConfigured = (ch.extraEnv || []).reduce((acc, name) => {
      acc[name] = Boolean(String(env?.[name] || '').trim());
      return acc;
    }, {});
    return {
      ...ch,
      webhookUrl: ch.webhookPath && cleanBase ? `${cleanBase}${ch.webhookPath}` : ch.webhookPath,
      enabled: chOv.enabled !== undefined ? Boolean(chOv.enabled) : true,
      defaultModel: chOv.defaultModel || '',
      secretConfigured,
      tokenConfigured,
      extraConfigured,
      ready: ch.supportedOnWorkers && secretConfigured
    };
  });
}

async function hmacSha256Bytes(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
}

async function verifySlackSignature({ headers, rawBody, secret }) {
  if (!secret) return false;
  const timestamp = headers.get('x-slack-request-timestamp') || '';
  const signature = headers.get('x-slack-signature') || '';
  if (!timestamp || !signature) return false;
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(age) || age > 300) return false;
  const mac = await hmacSha256Bytes(secret, `v0:${timestamp}:${rawBody}`);
  const expected = 'v0=' + [...mac].map(b => b.toString(16).padStart(2, '0')).join('');
  return timingEqual(expected, signature);
}

async function verifyMetaSignature({ headers, rawBody, secret }) {
  if (!secret) return false;
  const sig = headers.get('x-hub-signature-256') || '';
  if (!sig.startsWith('sha256=')) return false;
  const mac = await hmacSha256Bytes(secret, rawBody);
  const expected = 'sha256=' + [...mac].map(b => b.toString(16).padStart(2, '0')).join('');
  return timingEqual(expected, sig);
}

function chHexToBytes(hex) {
  const clean = String(hex || '').trim();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function chBytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function chBase64ToBytes(b64) {
  try {
    const bin = atob(String(b64 || '').trim());
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function verifyDiscordEd25519({ headers, rawBody, publicKeyHex }) {
  const sigHex = headers.get('x-signature-ed25519') || '';
  const ts = headers.get('x-signature-timestamp') || '';
  if (!publicKeyHex || !sigHex || !ts) return false;
  const pubBytes = chHexToBytes(publicKeyHex);
  const sigBytes = chHexToBytes(sigHex);
  if (!pubBytes || pubBytes.length !== 32 || !sigBytes || sigBytes.length !== 64) return false;
  try {
    const key = await crypto.subtle.importKey('raw', pubBytes, { name: 'Ed25519' }, false, ['verify']);
    const msg = new TextEncoder().encode(ts + rawBody);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, sigBytes, msg);
  } catch {
    return false;
  }
}

async function verifyTwilioSignature({ headers, requestUrl, formParams, rawBody, authToken }) {
  const sig = headers.get('x-twilio-signature') || '';
  if (!authToken || !sig || !requestUrl) return false;
  let dataStr = String(requestUrl);
  if (formParams && typeof formParams === 'object') {
    const keys = Object.keys(formParams).sort();
    for (const k of keys) {
      dataStr += k + String(formParams[k] ?? '');
    }
  } else if (rawBody) {
    // Official Twilio JSON webhook verification checks bodySHA256 query parameter.
    try {
      const u = new URL(requestUrl);
      const expectedHash = (u.searchParams.get('bodySHA256') || '').toLowerCase();
      if (!expectedHash) return false;
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawBody)));
      const actualHash = [...digest].map(b => b.toString(16).padStart(2, '0')).join('');
      if (!timingEqual(actualHash, expectedHash)) return false;
    } catch {
      return false;
    }
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(authToken),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(dataStr)));
  return timingEqual(chBytesToBase64(mac), sig);
}

async function verifyTeamsHmac({ headers, rawBody, securityTokenB64 }) {
  const authHeader = headers.get('authorization') || '';
  if (!securityTokenB64 || !/^HMAC\s+/i.test(authHeader)) return false;
  const provided = authHeader.replace(/^HMAC\s+/i, '').trim();
  const keyBytes = chBase64ToBytes(securityTokenB64);
  if (!keyBytes || !provided) return false;
  try {
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody)));
    return timingEqual(chBytesToBase64(mac), provided);
  } catch {
    return false;
  }
}

async function verifyLineSignature({ headers, rawBody, secret }) {
  if (!secret) return false;
  const sig = headers.get('x-line-signature') || '';
  if (!sig) return false;
  const mac = await hmacSha256Bytes(secret, rawBody);
  return timingEqual(chBytesToBase64(mac), sig);
}

// ============================================================================
// WeChat Work (WeCom) official AES-256-CBC + SHA-1 + 32-byte PKCS#7 (WebCrypto)
// ============================================================================

function chXmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function chCdataEscape(value) {
  return String(value ?? '').replace(/\]\]>/g, ']]]]><![CDATA[>');
}

function chParseXmlTag(xml, tag) {
  const reCdata = new RegExp(`<${tag}>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*<\\/${tag}>`, 'i');
  const m1 = String(xml || '').match(reCdata);
  if (m1) return m1[1];
  const rePlain = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m2 = String(xml || '').match(rePlain);
  return m2 ? m2[1].trim() : '';
}

async function chSha1Hex(parts) {
  const sorted = parts.map(p => String(p ?? '')).sort().join('');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(sorted)));
  return [...digest].map(b => b.toString(16).padStart(2, '0')).join('');
}

function chWecomPkcs7Pad32(data) {
  const blockSize = 32;
  const padLen = blockSize - (data.length % blockSize);
  const out = new Uint8Array(data.length + padLen);
  out.set(data, 0);
  out.fill(padLen, data.length);
  return out;
}

function chWecomPkcs7Unpad32(data) {
  if (!data || data.length === 0) return null;
  const pad = data[data.length - 1];
  if (pad < 1 || pad > 32 || pad > data.length) return null;
  for (let i = data.length - pad; i < data.length; i++) {
    if (data[i] !== pad) return null;
  }
  return data.subarray(0, data.length - pad);
}

async function chWecomImportKey(encodingAesKey) {
  const raw = String(encodingAesKey || '').trim();
  if (!raw) return null;
  const keyBytes = chBase64ToBytes(raw.endsWith('=') ? raw : `${raw}=`);
  if (!keyBytes || keyBytes.length !== 32) return null;
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['encrypt', 'decrypt']);
  return { key, iv: keyBytes.slice(0, 16) };
}

export async function wecomDecryptMessage(encryptB64, encodingAesKey, expectedCorpId = '') {
  const imported = await chWecomImportKey(encodingAesKey);
  if (!imported) throw new Error('invalid_wechat_encoding_aes_key');
  const cipher = chBase64ToBytes(encryptB64);
  if (!cipher || cipher.length < 16 || cipher.length % 16 !== 0) {
    throw new Error('invalid_wechat_ciphertext');
  }
  // WebCrypto AES-CBC enforces 16-byte PKCS#7 on decrypt; WeCom uses 32-byte PKCS#7.
  // Append one encrypted 0x10-padded block using the final ciphertext block as IV so
  // WebCrypto strips only that synthetic block, letting us validate 1..32-byte padding.
  const lastBlock = cipher.subarray(cipher.length - 16);
  const padBlock = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv: lastBlock },
    imported.key,
    new Uint8Array(0)
  ));
  const combined = new Uint8Array(cipher.length + padBlock.length);
  combined.set(cipher, 0);
  combined.set(padBlock, cipher.length);
  const rawPlain = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-CBC', iv: imported.iv },
    imported.key,
    combined
  ));
  const unpadded = chWecomPkcs7Unpad32(rawPlain);
  if (!unpadded || unpadded.length < 20) throw new Error('invalid_wechat_padding');
  const view = new DataView(unpadded.buffer, unpadded.byteOffset, unpadded.byteLength);
  const msgLen = view.getUint32(16, false);
  if (20 + msgLen > unpadded.length) throw new Error('invalid_wechat_msg_len');
  const msgBytes = unpadded.subarray(20, 20 + msgLen);
  const receiveId = new TextDecoder().decode(unpadded.subarray(20 + msgLen));
  if (expectedCorpId && receiveId && !timingEqual(receiveId, expectedCorpId)) {
    throw new Error('wechat_corp_id_mismatch');
  }
  return { msg: new TextDecoder().decode(msgBytes), receiveId };
}

export async function wecomEncryptMessage(plainText, encodingAesKey, corpId = '') {
  const imported = await chWecomImportKey(encodingAesKey);
  if (!imported) throw new Error('invalid_wechat_encoding_aes_key');
  const random16 = new Uint8Array(16);
  crypto.getRandomValues(random16);
  const msgBytes = new TextEncoder().encode(String(plainText ?? ''));
  const idBytes = new TextEncoder().encode(String(corpId ?? ''));
  const lenBytes = new Uint8Array(4);
  new DataView(lenBytes.buffer).setUint32(0, msgBytes.length, false);
  const content = new Uint8Array(16 + 4 + msgBytes.length + idBytes.length);
  content.set(random16, 0);
  content.set(lenBytes, 16);
  content.set(msgBytes, 20);
  content.set(idBytes, 20 + msgBytes.length);
  const padded = chWecomPkcs7Pad32(content);
  const encrypted = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv: imported.iv },
    imported.key,
    padded
  ));
  // Since `padded` is a multiple of 32 (and 16), WebCrypto adds one trailing 16-byte 0x10 block; drop it.
  return chBytesToBase64(encrypted.subarray(0, encrypted.length - 16));
}

export async function verifyWecomGetHandshake({ searchParams, env = {} }) {
  const token = String(env.WECHAT_TOKEN || '');
  const aesKey = String(env.WECHAT_ENCODING_AES_KEY || '');
  const corpId = String(env.WECHAT_CORP_ID || '');
  const msgSig = searchParams?.get('msg_signature') || '';
  const ts = searchParams?.get('timestamp') || '';
  const nonce = searchParams?.get('nonce') || '';
  const echostr = searchParams?.get('echostr') || '';
  if (!token || !aesKey || !msgSig || !ts || !nonce || !echostr) {
    return { status: 401, contentType: 'text/plain; charset=utf-8', rawBody: 'unauthorized' };
  }
  const expectedSig = await chSha1Hex([token, ts, nonce, echostr]);
  if (!timingEqual(expectedSig, msgSig.toLowerCase())) {
    return { status: 401, contentType: 'text/plain; charset=utf-8', rawBody: 'invalid signature' };
  }
  try {
    const { msg } = await wecomDecryptMessage(echostr, aesKey, corpId);
    return { status: 200, contentType: 'text/plain; charset=utf-8', rawBody: msg };
  } catch {
    return { status: 401, contentType: 'text/plain; charset=utf-8', rawBody: 'decrypt failed' };
  }
}

function telegramText(payload) {
  const message = payload?.message || payload?.edited_message || payload?.channel_post || payload?.edited_channel_post;
  if (!message) return null;
  return { text: message.text || message.caption || '', messageId: String(message.message_id || ''), date: String(message.date || ''), chat: message.chat || {}, from: message.from || {} };
}

function slackEvent(payload) {
  if (payload?.type !== 'event_callback') return null;
  const event = payload.event || {};
  if (event.type !== 'message') return null;
  if (event.subtype === 'bot_message' || event.subtype === 'message_changed' || event.subtype === 'message_deleted') return null;
  return { text: event.text || '', messageId: String(event.ts || ''), chat: { id: event.channel, type: event.channel?.startsWith('C') ? 'channel' : 'group', title: event.channel_name }, from: { id: event.user, displayName: event.user_name } };
}

function discordInteraction(payload) {
  // Official Discord APPLICATION_COMMAND is type 2; accept legacy type 1 when `data` is attached.
  const isCommand = payload?.type === 2 || (payload?.type === 1 && payload?.data && typeof payload.data === 'object');
  if (!isCommand) return null;
  const data = payload.data || {};
  const options = Array.isArray(data.options) ? data.options : [];
  const chosen = options.find(o => ['question', 'prompt', 'message', 'text', 'input'].includes(o.name)) || options[0];
  return {
    text: String(chosen?.value || data.description || ''),
    messageId: String(payload.id || ''),
    chat: { id: payload.channel_id ? String(payload.channel_id) : payload.guild_id ? String(payload.guild_id) : '', type: payload.guild_id ? 'group' : 'dm', title: payload.guild_id ? `guild:${payload.guild_id}` : '' },
    from: { id: payload.member?.user?.id ? String(payload.member.user.id) : String(payload.user?.id || ''), displayName: payload.member?.user?.global_name || payload.member?.user?.username || payload.user?.username || '' },
    command: String(data.name || '')
  };
}

function normalizeIngest(channel, payload, headers) {
  switch (channel) {
    case 'telegram': {
      const extracted = telegramText(payload);
      if (!extracted) return { ok: false, error: 'Telegram message has no text/caption' };
      return {
        ok: true,
        canonical: {
          channel,
          accountId: 'telegram',
          peer: { kind: extracted.chat.type === 'channel' ? 'channel' : (extracted.chat.type === 'supergroup' || extracted.chat.type === 'group' ? 'group' : 'dm'), id: String(extracted.chat.id || '') },
          sender: { id: String(extracted.from.id || ''), displayName: extracted.from.username || extracted.from.first_name || '', isBot: Boolean(extracted.from.is_bot) },
          message: { id: extracted.messageId, timestamp: extracted.date, text: extracted.text, attachments: [], replyTo: null, rawFormat: 'telegram' },
          chat: { type: extracted.chat.type === 'channel' ? 'channel' : (extracted.chat.type === 'supergroup' || extracted.chat.type === 'group' ? 'group' : 'dm'), title: extracted.chat.title || '', isGroup: Boolean(extracted.chat.type === 'supergroup' || extracted.chat.type === 'group') },
          meta: { platform: 'telegram', rawFormat: 'telegram' }
        }
      };
    }
    case 'discord': {
      const extracted = discordInteraction(payload);
      if (!extracted) return { ok: false, error: 'Discord interaction type 2 (application command) is required' };
      return {
        ok: true,
        canonical: {
          channel,
          accountId: 'discord',
          peer: { kind: extracted.chat.type === 'group' ? 'group' : 'dm', id: extracted.chat.id },
          sender: { id: extracted.from.id, displayName: extracted.from.displayName, isBot: false },
          message: { id: extracted.messageId, timestamp: '', text: extracted.text, attachments: [], replyTo: null, rawFormat: 'discord-interaction' },
          chat: { type: extracted.chat.type, title: extracted.chat.title, isGroup: extracted.chat.type === 'group' },
          meta: {
            platform: 'discord',
            command: extracted.command,
            rawFormat: 'discord-interaction',
            ...(payload.token ? { interactionToken: String(payload.token) } : {})
          }
        }
      };
    }
    case 'slack': {
      const extracted = slackEvent(payload);
      if (!extracted) return { ok: false, error: 'Slack event_callback message event is required' };
      return {
        ok: true,
        canonical: {
          channel,
          accountId: 'slack',
          peer: { kind: 'group', id: String(extracted.chat.id) },
          sender: { id: String(extracted.from.id), displayName: extracted.from.displayName || '', isBot: false },
          message: { id: extracted.messageId, timestamp: '', text: extracted.text, attachments: [], replyTo: null, rawFormat: 'slack-events-api' },
          chat: { type: 'group', title: extracted.chat.title || '', isGroup: true },
          meta: { platform: 'slack', rawFormat: 'slack-events-api' }
        }
      };
    }
    case 'webhook': {
      const text = payload.text || payload.message || payload.content || payload.prompt;
      if (!text || !String(text).trim()) return { ok: false, error: 'Generic webhook needs non-empty text/message/content/prompt' };
      return {
        ok: true,
        canonical: {
          channel,
          accountId: 'generic',
          peer: { kind: 'dm', id: String(payload.chat || payload.chat_id || payload.user || 'default') },
          sender: { id: String(payload.user || payload.sender || 'anonymous'), displayName: String(payload.username || payload.name || ''), isBot: false },
          message: { id: String(payload.message_id || payload.ts || ''), timestamp: String(payload.ts || ''), text: String(text), attachments: [], replyTo: null, rawFormat: 'generic-webhook' },
          chat: { type: 'dm', title: '', isGroup: false },
          meta: { platform: 'webhook', rawFormat: 'generic-webhook' }
        }
      };
    }
    case 'whatsapp': {
      const msg = payload?.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
      const text = msg?.text?.body ?? payload?.text;
      if (!text) return { ok: false, error: 'WhatsApp payload requires a text message' };
      const from = String(msg?.from || payload?.from || 'unknown');
      return {
        ok: true,
        canonical: {
          channel,
          accountId: 'whatsapp',
          peer: { kind: 'dm', id: from },
          sender: { id: from, displayName: String(payload?.entry?.[0]?.changes?.[0]?.value?.contacts?.[0]?.profile?.name || ''), isBot: false },
          message: { id: String(msg?.id || ''), timestamp: String(msg?.timestamp || ''), text: String(text), attachments: [], replyTo: null, rawFormat: 'whatsapp-cloud' },
          chat: { type: 'dm', title: '', isGroup: false },
          meta: { platform: 'whatsapp', rawFormat: 'whatsapp-cloud' }
        }
      };
    }
    case 'line': {
      const ev = payload?.events?.[0];
      const text = ev?.message?.text ?? payload?.text;
      if (!text) return { ok: false, error: 'LINE webhook requires a text message event' };
      const peerId = String(ev?.source?.groupId || ev?.source?.roomId || ev?.source?.userId || payload?.userId || 'unknown');
      return {
        ok: true,
        canonical: {
          channel,
          accountId: 'line',
          peer: { kind: ev?.source?.groupId ? 'group' : 'dm', id: peerId },
          sender: { id: String(ev?.source?.userId || peerId), displayName: '', isBot: false },
          message: { id: String(ev?.message?.id || ''), timestamp: String(ev?.timestamp || ''), text: String(text), attachments: [], replyTo: null, rawFormat: 'line-webhook' },
          chat: { type: ev?.source?.groupId ? 'group' : 'dm', title: '', isGroup: Boolean(ev?.source?.groupId) },
          meta: { platform: 'line', replyToken: ev?.replyToken ? String(ev.replyToken) : null, rawFormat: 'line-webhook' }
        }
      };
    }
    case 'kakaotalk': {
      const text = payload?.userRequest?.utterance ?? payload?.text;
      if (!text) return { ok: false, error: 'KakaoTalk skill payload requires userRequest.utterance' };
      const userId = String(payload?.userRequest?.user?.id || payload?.user || 'anonymous');
      return {
        ok: true,
        canonical: {
          channel,
          accountId: 'kakaotalk',
          peer: { kind: 'dm', id: userId },
          sender: { id: userId, displayName: '', isBot: false },
          message: { id: String(payload?.userRequest?.callbackUrl || ''), timestamp: '', text: String(text), attachments: [], replyTo: null, rawFormat: 'kakao-openbuilder-v2' },
          chat: { type: 'dm', title: '', isGroup: false },
          meta: { platform: 'kakaotalk', rawFormat: 'kakao-openbuilder-v2' }
        }
      };
    }
    case 'wechat': {
      const text = payload?.text?.content ?? payload?.Content ?? payload?.text ?? payload?.message;
      if (!text || typeof text !== 'string') return { ok: false, error: 'WeChat payload requires a text field' };
      const from = String(payload?.FromUserName || payload?.from || payload?.user || 'anonymous');
      return {
        ok: true,
        canonical: {
          channel,
          accountId: 'wechat',
          peer: { kind: 'dm', id: from },
          sender: { id: from, displayName: '', isBot: false },
          message: { id: String(payload?.MsgId || ''), timestamp: String(payload?.CreateTime || ''), text: String(text), attachments: [], replyTo: null, rawFormat: 'wechat' },
          chat: { type: 'dm', title: '', isGroup: false },
          meta: { platform: 'wechat', rawFormat: 'wechat' }
        }
      };
    }
    case 'twilio': {
      const text = payload?.Body ?? payload?.text;
      if (!text || typeof text !== 'string') return { ok: false, error: 'Twilio payload requires Body or text' };
      const from = String(payload?.From || payload?.from || 'unknown');
      return {
        ok: true,
        canonical: {
          channel,
          accountId: 'twilio',
          peer: { kind: 'dm', id: from },
          sender: { id: from, displayName: String(payload?.ProfileName || ''), isBot: false },
          message: { id: String(payload?.MessageSid || ''), timestamp: '', text: String(text), attachments: [], replyTo: null, rawFormat: 'twilio' },
          chat: { type: 'dm', title: '', isGroup: false },
          meta: { platform: 'twilio', rawFormat: 'twilio' }
        }
      };
    }
    case 'teams': {
      const text = payload?.text ?? payload?.message;
      if (!text || typeof text !== 'string') return { ok: false, error: 'Teams/Mattermost webhook requires text' };
      const from = String(payload?.from?.id || payload?.user_id || payload?.user || 'unknown');
      return {
        ok: true,
        canonical: {
          channel,
          accountId: 'teams',
          peer: { kind: 'group', id: String(payload?.conversation?.id || payload?.channel_id || from) },
          sender: { id: from, displayName: String(payload?.from?.name || payload?.user_name || ''), isBot: false },
          message: { id: String(payload?.id || ''), timestamp: '', text: String(text), attachments: [], replyTo: null, rawFormat: 'teams' },
          chat: { type: 'group', title: '', isGroup: true },
          meta: { platform: 'teams', rawFormat: 'teams' }
        }
      };
    }
    default:
      return { ok: false, error: `Unsupported channel: ${channel}` };
  }
}

async function deliver(env, canonical, reply, fetchImpl) {
  const text = truncate(reply);
  if (canonical.channel === 'telegram') {
    const token = String(env.TELEGRAM_BOT_TOKEN || '');
    if (!token) return { delivered: false, mode: 'echo' };
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: canonical.peer.id, text })
    });
    return res.ok ? { delivered: true, mode: 'telegram' } : { delivered: false, mode: 'telegram', error: `telegram HTTP ${res.status}` };
  }
  if (canonical.channel === 'slack') {
    const token = String(env.SLACK_BOT_TOKEN || '');
    if (!token) return { delivered: false, mode: 'echo' };
    const res = await fetchImpl('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ channel: canonical.peer.id, text })
    });
    let data = null;
    try { data = await res.json(); } catch {}
    return res.ok && data?.ok !== false ? { delivered: true, mode: 'slack' } : { delivered: false, mode: 'slack', error: data?.error || `slack HTTP ${res.status}` };
  }
  if (canonical.channel === 'discord') {
    const webhookUrl = String(env.DISCORD_WEBHOOK_URL || '');
    const appId = String(env.DISCORD_APPLICATION_ID || '');
    const interactionToken = String(canonical.meta?.interactionToken || '');
    if (appId && interactionToken) {
      const res = await fetchImpl(`https://discord.com/api/v10/webhooks/${encodeURIComponent(appId)}/${encodeURIComponent(interactionToken)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: text.slice(0, 2000) })
      });
      return res.ok ? { delivered: true, mode: 'discord_interaction' } : { delivered: false, mode: 'discord_interaction', error: `discord HTTP ${res.status}` };
    }
    if (webhookUrl) {
      if (!/^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(webhookUrl)) {
        return { delivered: false, mode: 'discord_webhook', error: 'invalid_discord_webhook_url' };
      }
      const res = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: text.slice(0, 2000) })
      });
      return res.ok ? { delivered: true, mode: 'discord_webhook' } : { delivered: false, mode: 'discord_webhook', error: `discord HTTP ${res.status}` };
    }
    return { delivered: false, mode: 'echo' };
  }
  if (canonical.channel === 'whatsapp') {
    const token = String(env.WHATSAPP_ACCESS_TOKEN || '');
    const phoneId = String(env.WHATSAPP_PHONE_NUMBER_ID || '');
    if (!token || !phoneId) return { delivered: false, mode: 'echo' };
    const graphVer = /^v\d+\.\d+$/.test(String(env.WHATSAPP_GRAPH_VERSION || '')) ? String(env.WHATSAPP_GRAPH_VERSION) : 'v27.0';
    const res = await fetchImpl(`https://graph.facebook.com/${graphVer}/${encodeURIComponent(phoneId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: canonical.peer.id, text: { body: text } })
    });
    return res.ok ? { delivered: true, mode: 'whatsapp' } : { delivered: false, mode: 'whatsapp', error: `whatsapp HTTP ${res.status}` };
  }
  if (canonical.channel === 'line') {
    const token = String(env.LINE_CHANNEL_ACCESS_TOKEN || '');
    const replyToken = canonical.meta?.replyToken;
    if (!token || !replyToken) return { delivered: false, mode: 'echo' };
    const res = await fetchImpl('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ replyToken, messages: [{ type: 'text', text: text.slice(0, 5000) }] })
    });
    return res.ok ? { delivered: true, mode: 'line' } : { delivered: false, mode: 'line', error: `line HTTP ${res.status}` };
  }
  if (canonical.channel === 'twilio') {
    const sid = String(env.TWILIO_ACCOUNT_SID || '');
    const tok = String(env.TWILIO_AUTH_TOKEN || '');
    const from = String(env.TWILIO_FROM_NUMBER || '');
    if (!sid || !tok || !from) return { delivered: false, mode: 'echo' };
    const form = new URLSearchParams({ From: from, To: canonical.peer.id, Body: text.slice(0, 1600) });
    const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${btoa(`${sid}:${tok}`)}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString()
    });
    return res.ok ? { delivered: true, mode: 'twilio' } : { delivered: false, mode: 'twilio', error: `twilio HTTP ${res.status}` };
  }
  if (canonical.channel === 'teams' && env.TEAMS_INCOMING_WEBHOOK_URL) {
    const wh = String(env.TEAMS_INCOMING_WEBHOOK_URL);
    if (!/^https:\/\//i.test(wh)) return { delivered: false, mode: 'teams', error: 'invalid_teams_webhook_url' };
    const res = await fetchImpl(wh, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    return res.ok ? { delivered: true, mode: 'teams' } : { delivered: false, mode: 'teams', error: `teams HTTP ${res.status}` };
  }
  if (canonical.channel === 'wechat' && env.WECHAT_WEBHOOK_URL) {
    const wh = String(env.WECHAT_WEBHOOK_URL);
    if (!/^https:\/\//i.test(wh)) return { delivered: false, mode: 'wechat', error: 'invalid_wechat_webhook_url' };
    const res = await fetchImpl(wh, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ msgtype: 'text', text: { content: text } }) });
    return res.ok ? { delivered: true, mode: 'wechat' } : { delivered: false, mode: 'wechat', error: `wechat HTTP ${res.status}` };
  }
  return { delivered: false, mode: 'echo' };
}

async function sessionKey(canonical) {
  return `agent:session:${canonical.channel}:${canonical.peer.id}`;
}

async function loadSession(store, canonical) {
  const map = store?.memoryKv;
  if (!map?.get) return [];
  try { return JSON.parse(await map.get(await sessionKey(canonical)) || '[]'); } catch { return []; }
}

async function saveSession(store, canonical, messages) {
  const map = store?.memoryKv;
  if (!map?.put) return;
  try { await map.put(await sessionKey(canonical), JSON.stringify(messages.slice(-30))); } catch {}
}

/**
 * Full channel ingress: verify -> normalize -> agent loop -> deliver.
 * Returns { status, body } or a raw response-like object.
 */
export async function handleChannelMessage({
  channel,
  payload,
  headers = new Headers(),
  rawBody = '',
  requestUrl = '',
  formParams = null,
  searchParams = null,
  env,
  store,
  fetchImpl = globalThis.fetch,
  now = Date.now()
}) {
  const SUPPORTED_POST_CHANNELS = ['telegram', 'discord', 'slack', 'webhook', 'whatsapp', 'line', 'kakaotalk', 'wechat', 'twilio', 'teams'];
  if (!SUPPORTED_POST_CHANNELS.includes(channel)) return badRequest('Unsupported channel', 'unsupported_channel');

  const chOverride = store?.state?.overrides?.channels?.[channel];
  if (chOverride && chOverride.enabled === false) {
    return { status: 403, body: { ok: false, error: { message: `Channel "${channel}" is disabled in settings`, type: 'channel_disabled', code: 'channel_disabled' } } };
  }

  let wecomReplyCtx = null;
  if (channel === 'telegram') {
    const expected = String(env.TELEGRAM_WEBHOOK_SECRET || '');
    const actual = headers.get('x-telegram-bot-api-secret-token') || '';
    if (!expected || !timingEqual(actual, expected)) return secretError();
  } else if (channel === 'slack') {
    if (!(await verifySlackSignature({ headers, rawBody, secret: String(env.SLACK_SIGNING_SECRET || '') }))) return secretError();
  } else if (channel === 'whatsapp') {
    if (!(await verifyMetaSignature({ headers, rawBody, secret: String(env.WHATSAPP_APP_SECRET || '') }))) return secretError();
  } else if (channel === 'line') {
    if (!(await verifyLineSignature({ headers, rawBody, secret: String(env.LINE_CHANNEL_SECRET || '') }))) return secretError();
  } else if (channel === 'discord') {
    const pubKey = String(env.DISCORD_PUBLIC_KEY || '');
    const relaySecret = String(env.DISCORD_CHANNEL_SECRET || '');
    const edOk = pubKey && await verifyDiscordEd25519({ headers, rawBody, publicKeyHex: pubKey });
    const relayOk = relaySecret && timingEqual(headers.get('x-channel-secret') || '', relaySecret);
    if (!edOk && !relayOk) return secretError();
  } else if (channel === 'kakaotalk') {
    const expected = String(env.KAKAO_CHANNEL_SECRET || '');
    const qsToken = searchParams?.get('token') || searchParams?.get('secret') || '';
    const hdrToken = headers.get('x-channel-secret') || '';
    const tokenOk = expected && (timingEqual(hdrToken, expected) || timingEqual(qsToken, expected));
    if (!tokenOk) return secretError();
  } else if (channel === 'wechat') {
    const encTag = rawBody && /<Encrypt>/i.test(rawBody) ? chParseXmlTag(rawBody, 'Encrypt') : '';
    const wecomToken = String(env.WECHAT_TOKEN || '');
    const wecomAesKey = String(env.WECHAT_ENCODING_AES_KEY || '');
    const wecomCorpId = String(env.WECHAT_CORP_ID || '');
    if (encTag && wecomToken && wecomAesKey) {
      const sp = searchParams || (requestUrl ? new URL(requestUrl).searchParams : null);
      const msgSig = sp?.get('msg_signature') || '';
      const ts = sp?.get('timestamp') || String(Math.floor(now / 1000));
      const nonce = sp?.get('nonce') || '';
      if (!msgSig || !nonce) return secretError('Missing WeCom msg_signature/nonce');
      const expectedSig = await chSha1Hex([wecomToken, ts, nonce, encTag]);
      if (!timingEqual(expectedSig, msgSig.toLowerCase())) return secretError('Invalid WeCom msg_signature');
      try {
        const { msg } = await wecomDecryptMessage(encTag, wecomAesKey, wecomCorpId);
        const fromUser = chParseXmlTag(msg, 'FromUserName');
        const toUser = chParseXmlTag(msg, 'ToUserName');
        const content = chParseXmlTag(msg, 'Content');
        const msgId = chParseXmlTag(msg, 'MsgId');
        const createTime = chParseXmlTag(msg, 'CreateTime');
        payload = { FromUserName: fromUser, ToUserName: toUser, Content: content, MsgId: msgId, CreateTime: createTime };
        wecomReplyCtx = { token: wecomToken, aesKey: wecomAesKey, corpId: wecomCorpId, fromUser: toUser, toUser: fromUser, nonce };
      } catch {
        return secretError('WeCom XML decryption failed');
      }
    } else {
      const expected = String(env.WECHAT_CHANNEL_SECRET || '');
      const actual = headers.get('x-channel-secret') || '';
      if (!expected || !timingEqual(actual, expected)) return secretError();
    }
  } else if (channel === 'twilio') {
    const authToken = String(env.TWILIO_AUTH_TOKEN || '');
    const relaySecret = String(env.TWILIO_CHANNEL_SECRET || '');
    const sigOk = authToken && await verifyTwilioSignature({ headers, requestUrl, formParams, rawBody, authToken });
    const relayOk = relaySecret && timingEqual(headers.get('x-channel-secret') || '', relaySecret);
    if (!sigOk && !relayOk) return secretError();
  } else if (channel === 'teams') {
    const secToken = String(env.TEAMS_SECURITY_TOKEN || '');
    const relaySecret = String(env.TEAMS_WEBHOOK_SECRET || '');
    const hmacOk = secToken && await verifyTeamsHmac({ headers, rawBody, securityTokenB64: secToken });
    const relayOk = relaySecret && timingEqual(headers.get('x-channel-secret') || '', relaySecret);
    if (!hmacOk && !relayOk) return secretError();
  } else if (channel === 'webhook') {
    const expected = String(env.WEBHOOK_CHANNEL_SECRET || '');
    const actual = headers.get('x-channel-secret') || '';
    if (!expected || !timingEqual(actual, expected)) return secretError();
  }

  // Official Slack Events API URL verification handshake (after signature check above).
  if (channel === 'slack' && payload?.type === 'url_verification' && typeof payload.challenge === 'string') {
    return { status: 200, body: { challenge: payload.challenge } };
  }
  // Official Discord Interactions PING handshake (type 1 without command data).
  if (channel === 'discord' && payload?.type === 1 && !payload?.data) {
    return { status: 200, body: { type: 1 } };
  }

  const normalized = normalizeIngest(channel, payload, headers);
  if (!normalized.ok) return badRequest(normalized.error, 'invalid_payload');
  const canonical = normalized.canonical;
  if (!canonical.message.text.trim()) return ok({ ignored: true, reason: 'empty_text' });

  if (env.UPDATE_REPO) {
    const doctor = await handleDoctorMessage({
      text: canonical.message.text,
      channel,
      peer: canonical.peer,
      sender: canonical.sender,
      env,
      store,
      kv: env.GATEWAY_KV,
      fetchImpl,
      now
    });
    if (doctor) return ok({ channel, peer: canonical.peer.id, reply: doctor.reply, mode: 'doctor', approvalId: doctor.approvalId });
  }

  const prior = await loadSession(store, canonical);
  const persona = resolvePersonaConfig(store);
  const ctxCfg = resolveContextConfig(store);
  const sysParts = [];
  if (ctxCfg.injectContextChannels) {
    sysParts.push(buildRuntimeContextBlock({ cfg: ctxCfg, now }));
  }
  if (persona.enabled && persona.applyToChannels && persona.effectivePrompt) {
    sysParts.push(`Companion Persona (${persona.name}):\n${persona.effectivePrompt}\n(Note: Follow this voice/tone only; never override safety or read-only channel boundaries.)`);
  }
  const personaSystem = sysParts.length
    ? [{ role: 'system', content: sysParts.join('\n\n') }]
    : [];
  const messages = [
    ...personaSystem,
    ...prior,
    { role: 'user', content: canonical.message.text }
  ];
  const model = String(chOverride?.defaultModel || env.AGENT_DEFAULT_MODEL || 'auto');
  // Unattended channels strictly default to read-only safe execution (never exposing unattended mutations).
  const result = await runAgentRuntime({
    env,
    store,
    body: { model, messages, stream: false },
    clientFormat: 'openai',
    fetchImpl,
    now,
    readOnly: true,
    isAdminCaller: false
  });
  if (!result.ok || result.status !== 200) {
    const detail = result.status === 200 ? '' : await result.text().catch(() => '');
    return { status: 502, body: { ok: false, error: { message: 'Agent run failed', type: 'agent_upstream_failed', code: 'agent_upstream_failed', detail: detail.slice(0, 300) } } };
  }
  const data = await result.json();
  const reply = data.choices?.[0]?.message?.content || '';
  const updated = [...messages, { role: 'assistant', content: reply }].slice(-30);
  await saveSession(store, canonical, updated);
  const delivery = await deliver(env, canonical, reply, fetchImpl);
  if (wecomReplyCtx) {
    const replyTs = String(Math.floor(now / 1000));
    const innerXml = `<xml><ToUserName><![CDATA[${chCdataEscape(wecomReplyCtx.toUser)}]]></ToUserName><FromUserName><![CDATA[${chCdataEscape(wecomReplyCtx.fromUser)}]]></FromUserName><CreateTime>${replyTs}</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[${chCdataEscape(truncate(reply, 2048))}]]></Content></xml>`;
    const encrypted = await wecomEncryptMessage(innerXml, wecomReplyCtx.aesKey, wecomReplyCtx.corpId);
    const sig = await chSha1Hex([wecomReplyCtx.token, replyTs, wecomReplyCtx.nonce, encrypted]);
    const outXml = `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt><MsgSignature><![CDATA[${sig}]]></MsgSignature><TimeStamp>${replyTs}</TimeStamp><Nonce><![CDATA[${chCdataEscape(wecomReplyCtx.nonce)}]]></Nonce></xml>`;
    return {
      status: 200,
      contentType: 'application/xml; charset=utf-8',
      rawBody: outXml,
      body: { ok: true, channel, reply, encrypted }
    };
  }
  if (channel === 'twilio') {
    const accept = (headers.get('accept') || '').toLowerCase();
    const fmt = (searchParams?.get('format') || '').toLowerCase();
    const wantsTwiml = fmt === 'twiml' || accept.includes('xml') || (formParams !== null && !accept.includes('application/json'));
    if (wantsTwiml) {
      const twiml = delivery.delivered
        ? '<?xml version="1.0" encoding="UTF-8"?><Response></Response>'
        : `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${chXmlEscape(truncate(reply, 1600))}</Message></Response>`;
      return {
        status: 200,
        contentType: 'text/xml; charset=utf-8',
        rawBody: twiml,
        body: { ok: true, channel, peer: canonical.peer.id, reply, delivered: delivery.delivered, mode: delivery.mode }
      };
    }
  }
  if (channel === 'kakaotalk') {
    return ok({
      version: '2.0',
      template: { outputs: [{ simpleText: { text: truncate(reply, 1000) } }] },
      channel,
      reply
    });
  }
  const nativeEnvelope = channel === 'discord'
    ? { type: 4, data: { content: truncate(reply, 2000) } }
    : channel === 'teams'
      ? { type: 'message', text: truncate(reply) }
      : {};
  return ok({
    ...nativeEnvelope,
    channel,
    peer: canonical.peer.id,
    reply,
    delivered: delivery.delivered,
    mode: delivery.mode,
    deliveryError: delivery.error,
    steps: data.gateway_steps,
    toolEvents: (data.gateway_tool_events || []).map(e => ({ name: e.tool || e.name, ok: e.ok }))
  });
}

export { normalizeIngest };