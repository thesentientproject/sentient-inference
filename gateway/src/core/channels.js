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

async function verifySlackSignature({ headers, rawBody, secret }) {
  if (!secret) return false;
  const timestamp = headers.get('x-slack-request-timestamp') || '';
  const signature = headers.get('x-slack-signature') || '';
  if (!timestamp || !signature) return false;
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(age) || age > 300) return false;
  const base = `${timestamp}:${rawBody}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(base));
  const expected = 'v0=' + [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
  return timingEqual(expected, signature);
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
  if (payload?.type !== 1) return null;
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
      if (!extracted) return { ok: false, error: 'Discord interaction type 1 (application command) is required' };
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
  env,
  store,
  fetchImpl = globalThis.fetch,
  now = Date.now()
}) {
  if (!['telegram', 'discord', 'slack', 'webhook'].includes(channel)) return badRequest('Unsupported channel', 'unsupported_channel');

  if (channel === 'telegram') {
    const expected = String(env.TELEGRAM_WEBHOOK_SECRET || '');
    const actual = headers.get('x-telegram-bot-api-secret-token') || '';
    if (!expected || !timingEqual(actual, expected)) return secretError();
  } else if (channel === 'slack') {
    if (!(await verifySlackSignature({ headers, rawBody, secret: String(env.SLACK_SIGNING_SECRET || '') }))) return secretError();
  } else if (channel === 'discord') {
    const expected = String(env.DISCORD_CHANNEL_SECRET || '');
    const actual = headers.get('x-channel-secret') || '';
    if (!expected || !timingEqual(actual, expected)) return secretError();
  } else if (channel === 'webhook') {
    const expected = String(env.WEBHOOK_CHANNEL_SECRET || '');
    const actual = headers.get('x-channel-secret') || '';
    if (!expected || !timingEqual(actual, expected)) return secretError();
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
  const messages = [
    ...prior,
    { role: 'user', content: canonical.message.text }
  ];
  const model = String(env.AGENT_DEFAULT_MODEL || 'auto');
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
  return ok({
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