/**
 * KV-backed Webhook & Telegram alerting with per-event deduplication cooldown.
 */

let alertsConfig = {
  webhookUrl: '',
  telegramBotToken: '',
  telegramChatId: '',
  enabled: false
};
let alertsLoadedAt = 0;
const alertCooldowns = new Map(); // eventKey -> untilMs

export async function hydrateAlertsFromKV(env) {
  if (!env?.GATEWAY_KV) return;
  if (Date.now() - alertsLoadedAt < 60_000) return;
  try {
    const raw = await env.GATEWAY_KV.get('alerts:v1', 'json');
    if (raw && typeof raw === 'object') {
      alertsConfig = { ...alertsConfig, ...raw };
    }
    alertsLoadedAt = Date.now();
  } catch {}
}

export function getAlertsConfigSnapshot() {
  return {
    enabled: Boolean(alertsConfig.enabled),
    hasWebhookUrl: Boolean(alertsConfig.webhookUrl),
    webhookPreview: alertsConfig.webhookUrl ? `${alertsConfig.webhookUrl.slice(0, 28)}...` : '',
    hasTelegram: Boolean(alertsConfig.telegramBotToken && alertsConfig.telegramChatId),
    telegramChatId: alertsConfig.telegramChatId || ''
  };
}

export async function saveAlertsConfig(env, next) {
  alertsConfig = {
    webhookUrl: String(next?.webhookUrl ?? alertsConfig.webhookUrl ?? '').trim(),
    telegramBotToken: String(next?.telegramBotToken ?? alertsConfig.telegramBotToken ?? '').trim(),
    telegramChatId: String(next?.telegramChatId ?? alertsConfig.telegramChatId ?? '').trim(),
    enabled: Boolean(next?.enabled ?? (next?.webhookUrl || (next?.telegramBotToken && next?.telegramChatId)))
  };
  if (env?.GATEWAY_KV) {
    await env.GATEWAY_KV.put('alerts:v1', JSON.stringify(alertsConfig));
    alertsLoadedAt = Date.now();
  }
  return getAlertsConfigSnapshot();
}

export async function sendAlertNow(title, details = {}) {
  const results = [];
  const textMsg = `[Unified AI Gateway] ${title}\n${typeof details === 'string' ? details : JSON.stringify(details)}`;

  if (alertsConfig.webhookUrl) {
    try {
      const r = await fetch(alertsConfig.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: textMsg, // Discord compat
          text: textMsg,    // Slack compat
          title,
          details,
          timestamp: new Date().toISOString()
        })
      });
      results.push({ target: 'webhook', ok: r.ok, status: r.status });
    } catch (e) {
      results.push({ target: 'webhook', ok: false, error: e.message });
    }
  }

  if (alertsConfig.telegramBotToken && alertsConfig.telegramChatId) {
    try {
      const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(alertsConfig.telegramBotToken)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: alertsConfig.telegramChatId,
          text: textMsg.slice(0, 4000)
        })
      });
      results.push({ target: 'telegram', ok: r.ok, status: r.status });
    } catch (e) {
      results.push({ target: 'telegram', ok: false, error: e.message });
    }
  }

  return results;
}

// PHASE 2: Send quota exhaustion alert
export async function sendQuotaExhaustionAlert(provider, slotIndex, prediction) {
  const severity = prediction.predictedExhaustionMinutes <= 5 ? '🚨 CRITICAL' : '⚠️ WARNING';
  const title = `${severity}: Quota Exhaustion Predicted`;
  const details = {
    provider,
    slot: slotIndex,
    rpmLimit: prediction.rpmLimit,
    usedThisMinute: prediction.usedThisMinute,
    avgRpm: prediction.avgRpm,
    predictedExhaustionMinutes: prediction.predictedExhaustionMinutes,
    confidence: prediction.confidence
  };
  const textMsg = `[Unified AI Gateway] ${title}\n${JSON.stringify(details, null, 2)}`;

  // Send via Telegram if configured
  if (alertsConfig.telegramBotToken && alertsConfig.telegramChatId) {
    try {
      await fetch(`https://api.telegram.org/bot${encodeURIComponent(alertsConfig.telegramBotToken)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: alertsConfig.telegramChatId,
          text: textMsg.slice(0, 4000),
          parse_mode: 'HTML'
        })
      });
    } catch {}
  }

  // Send via webhook if configured
  if (alertsConfig.webhookUrl) {
    try {
      await fetch(alertsConfig.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: textMsg, title, details, timestamp: new Date().toISOString() })
      });
    } catch {}
  }
}

// PHASE 2: Send provider health degradation alert
export async function sendProviderHealthAlert(provider, healthData) {
  const title = `⚠️ Provider Degradation: ${provider}`;
  const textMsg = `[Unified AI Gateway] ${title}\nError rate: ${healthData.errorRate}% (${healthData.todayErrors}/${healthData.todayReqs} requests failed)\nAvg latency: ${healthData.avgLatency}ms`;

  if (alertsConfig.telegramBotToken && alertsConfig.telegramChatId) {
    try {
      await fetch(`https://api.telegram.org/bot${encodeURIComponent(alertsConfig.telegramBotToken)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: alertsConfig.telegramChatId,
          text: textMsg.slice(0, 4000)
        })
      });
    } catch {}
  }

  if (alertsConfig.webhookUrl) {
    try {
      await fetch(alertsConfig.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: textMsg, title, details: healthData, timestamp: new Date().toISOString() })
      });
    } catch {}
  }
}

export function emitAlert(ctx, eventKey, title, details = {}, dedupeMs = 6 * 60 * 60 * 1000) {
  if (!alertsConfig.enabled) return;
  if (!alertsConfig.webhookUrl && !(alertsConfig.telegramBotToken && alertsConfig.telegramChatId)) return;

  const until = alertCooldowns.get(eventKey) || 0;
  if (Date.now() < until) return;
  alertCooldowns.set(eventKey, Date.now() + dedupeMs);

  const p = sendAlertNow(title, details).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(p);
}

/**
 * Interactive Telegram Bot API Helpers (reuses alerts:v1 bot token & owner chatId allowlist).
 */
export function getTelegramBotCreds(env = null) {
  const token = String(alertsConfig.telegramBotToken || env?.TELEGRAM_BOT_TOKEN || '').trim();
  const ownerChatId = String(alertsConfig.telegramChatId || env?.TELEGRAM_CHAT_ID || '').trim();
  return { token, ownerChatId };
}

export async function getTelegramWebhookSecret(env) {
  const raw = String(env?.GATEWAY_TOKEN || alertsConfig.telegramBotToken || '').trim();
  if (!raw) return '';
  const data = new TextEncoder().encode(raw);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).slice(0, 20).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function tgCall(token, method, payload = {}) {
  const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return await r.json().catch(() => ({ ok: false, status: r.status }));
}

export async function tgSendLongMessage(token, chatId, text, replyToMessageId = null) {
  const full = String(text || '').trim() || '(empty response)';
  const chunks = [];
  for (let i = 0; i < full.length; i += 3800) chunks.push(full.slice(i, i + 3800));
  for (let i = 0; i < chunks.length; i++) {
    await tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: chunks[i],
      ...(i === 0 && replyToMessageId ? { reply_to_message_id: replyToMessageId } : {})
    }).catch(() => {});
  }
}

export async function tgSendPhotoBase64(token, chatId, b64, mimeType = 'image/png', caption = '') {
  const binStr = atob(b64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : 'png';
  const fd = new FormData();
  fd.append('chat_id', String(chatId));
  if (caption) fd.append('caption', caption.slice(0, 900));
  fd.append('photo', new Blob([bytes], { type: mimeType }), `generated.${ext}`);
  const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendPhoto`, {
    method: 'POST',
    body: fd
  });
  return await r.json().catch(() => ({ ok: false }));
}

export async function tgDownloadFile(token, fileId) {
  const meta = await tgCall(token, 'getFile', { file_id: fileId });
  const filePath = meta?.result?.file_path;
  if (!meta?.ok || !filePath) return null;
  const r = await fetch(`https://api.telegram.org/file/bot${encodeURIComponent(token)}/${filePath}`);
  if (!r.ok) return null;
  const buf = new Uint8Array(await r.arrayBuffer());
  return { filePath, bytes: buf, contentType: r.headers.get('content-type') || 'application/octet-stream' };
}

export async function tgRegisterWebhook(env, origin) {
  const { token } = getTelegramBotCreds(env);
  if (!token) throw new Error('Telegram Bot Token is not configured in Alerts/KV yet');
  const secretToken = await getTelegramWebhookSecret(env);
  const webhookUrl = `${origin.replace(/\/+$/, '')}/telegram/webhook`;
  const setRes = await tgCall(token, 'setWebhook', {
    url: webhookUrl,
    secret_token: secretToken,
    allowed_updates: ['message']
  });
  await tgCall(token, 'setMyCommands', {
    commands: [
      { command: 'start', description: 'Welcome & current gateway settings' },
      { command: 'model', description: 'Switch model (e.g. /model auto or groq:...)' },
      { command: 'persona', description: 'Toggle Kawaii or Neutral persona' },
      { command: 'skill', description: 'Pin a skill (or /skill auto)' },
      { command: 'agent', description: 'Toggle Agentic Web/MCP tool mode (/agent on|off)' },
      { command: 'img', description: 'Generate image via FLUX (/img sunset train)' },
      { command: 'pipeline', description: 'Run Smart Pipeline (/pipeline <id> <text>)' },
      { command: 'publish', description: 'Create Novel Publish Pack (/publish <ch> | <text>)' },
      { command: 'cron', description: 'List or run cron schedules' },
      { command: 'status', description: 'Live gateway health & Render status' },
      { command: 'clear', description: 'Clear chat conversation history' }
    ]
  }).catch(() => {});
  return { ok: Boolean(setRes?.ok), webhookUrl, telegram: setRes };
}
