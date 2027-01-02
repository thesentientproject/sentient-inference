/**
 * Single routing algorithm:
 * resolve model/alias -> tier filter -> provider -> group -> healthiest key -> dispatch/failover.
 */
import { getRuntimeConfig } from './config.js';
import {
  availableKeys,
  groupAllowsTier,
  groupQuotaRemaining,
  isGroupUsable,
  markKeyCooldown,
  markKeyExhausted,
  parseRetryAfter,
  recordGroupUsage,
  recordKeySuccess,
  selectKey
} from './keys.js';
import {
  anthropicToOpenAIResponse,
  buildProviderRequest,
  openAIToAnthropicResponse,
  openAIStreamToAnthropicStream,
  parseProviderJsonResponse,
  transformProviderStream
} from './adapters.js';
import { collectRuntimeSecrets, errorResponse, jsonResponse, constantTimeEqual, redactSecrets } from './http.js';
import { resolveEgressSettings, shouldUseEgressProxy } from './egress-policy.js';
import { saveState } from './state.js';

function hiddenReasonForModel(provider, model, config, store, now) {
  if (!provider.enabled) return 'provider_disabled';
  if (Array.isArray(provider.missingConfig) && provider.missingConfig.length > 0) {
    return `missing_config:${provider.missingConfig.join(',')}`;
  }
  if (model.enabled === false) return 'disabled';
  if (!['free', 'paid'].includes(model.tier)) return 'unclassified';
  if (model.tier === 'paid' && !config.routing.enablePaid) return 'paid_disabled';
  const matching = provider.groups.filter(g => groupAllowsTier(g, model.tier));
  if (!matching.length) return 'no_group_for_tier';
  for (const group of matching) {
    if (isGroupUsable(group, model.tier, store, now)) return null;
  }
  const hasKeys = matching.some(g => g.keyless || g.keys.length > 0);
  if (!hasKeys) return 'no_keys';
  if (matching.some(g => groupQuotaRemaining(g, store, now) <= 0)) return 'quota_exhausted';
  return 'keys_unavailable';
}

export function buildCatalogEntries(env, store, { now = Date.now(), config = null } = {}) {
  const runtimeConfig = config || getRuntimeConfig(env, store);
  const entries = [];
  for (const provider of runtimeConfig.providers) {
    for (const model of provider.models) {
      const hiddenReason = hiddenReasonForModel(provider, model, runtimeConfig, store, now);
      entries.push({
        providerId: provider.id,
        providerLabel: provider.label,
        protocol: provider.protocol,
        providerOrder: runtimeConfig.providers.indexOf(provider),
        model,
        tier: model.tier,
        visible: hiddenReason === null,
        hiddenReason,
        groups: provider.groups
          .filter(g => groupAllowsTier(g, model.tier))
          .map(g => ({
            name: g.name,
            id: g.id,
            availableKeys: availableKeys(g, store, now).length,
            quotaRemaining: groupQuotaRemaining(g, store, now)
          }))
      });
    }
  }
  return { entries, config: runtimeConfig };
}

// Deprioritize reasoning-only models, unpredictable free meta-routers, and non-chat endpoints
// when selecting the default `auto` model so low max_tokens calls return real text instead of empty reasoning.
const SPECIALIZED_OR_REASONING_RE = /nemotron|deepseek-r1|\br1\b|thinking|reasoning|gpt-oss|openrouter\/free|kilo-auto\/free|embed|tts|whisper|guard|moderation|audio|image|flux|sdxl|transcribe|rerank/i;
// Small-context / Arabic-first / non-tool models (e.g. 4K allam-2-7b) are deprioritized in `auto`
// so plain chats get English replies and coding agents get large tool-capable models.
const LIMITED_FOR_AUTO_RE = /\ballam-2-7b\b/i;
// Providers whose free tier is strictly IP rate-limited and client-restricted should not be
// auto-selected ahead of direct API providers just because they have more stacked keys.
const AUTO_DEPRIORITIZED_PROVIDERS = new Set(['opencode']);
// Groq's free on_demand tier enforces a ~7,000 ITPM cap (returns HTTP 413 on 16K+ OpenCode prompts).
const SMALL_TPM_PROVIDERS = new Set(['groq']);
// Models observed timing out (>30s) when called with tool definitions.
const SLOW_WITH_TOOLS_RE = /^gemini-3\.6-flash$/i;

function estimateRequestTokens(body = {}) {
  let chars = 0;
  if (typeof body.system === 'string') chars += body.system.length;
  else if (Array.isArray(body.system)) chars += JSON.stringify(body.system).length;
  if (Array.isArray(body.messages)) {
    for (const m of body.messages) {
      chars += 12 + (typeof m?.content === 'string' ? m.content.length : JSON.stringify(m?.content || '').length);
      if (m?.tool_calls) chars += JSON.stringify(m.tool_calls).length;
    }
  }
  if (Array.isArray(body.tools) && body.tools.length) chars += JSON.stringify(body.tools).length;
  return Math.ceil(chars / 4);
}

function rankModelEntries(entries, tier, { hasTools = false, estimatedTokens = 0, explicitProviderOrder = [] } = {}) {
  const visible = entries.filter(e => e.visible && (!tier || e.tier === tier));
  const explicitSet = new Set((explicitProviderOrder || []).map(p => String(p).trim().toLowerCase()));
  return [...visible].sort((a, b) => {
    const aDepriorProv = AUTO_DEPRIORITIZED_PROVIDERS.has(a.providerId) && !explicitSet.has(a.providerId) ? 1 : 0;
    const bDepriorProv = AUTO_DEPRIORITIZED_PROVIDERS.has(b.providerId) && !explicitSet.has(b.providerId) ? 1 : 0;
    if (aDepriorProv !== bDepriorProv) return aDepriorProv - bDepriorProv;
    const aTooBigForTpm = estimatedTokens > 6000 && SMALL_TPM_PROVIDERS.has(a.providerId) ? 1 : 0;
    const bTooBigForTpm = estimatedTokens > 6000 && SMALL_TPM_PROVIDERS.has(b.providerId) ? 1 : 0;
    if (aTooBigForTpm !== bTooBigForTpm) return aTooBigForTpm - bTooBigForTpm;
    const aSlowTool = hasTools && SLOW_WITH_TOOLS_RE.test(a.model.id) ? 1 : 0;
    const bSlowTool = hasTools && SLOW_WITH_TOOLS_RE.test(b.model.id) ? 1 : 0;
    if (aSlowTool !== bSlowTool) return aSlowTool - bSlowTool;
    const aTooSmall = Number(a.model.context || 0) > 0 && estimatedTokens > Number(a.model.context) * 0.9 ? 1 : 0;
    const bTooSmall = Number(b.model.context || 0) > 0 && estimatedTokens > Number(b.model.context) * 0.9 ? 1 : 0;
    if (aTooSmall !== bTooSmall) return aTooSmall - bTooSmall;
    const aLimited = LIMITED_FOR_AUTO_RE.test(a.model.id) ? 1 : 0;
    const bLimited = LIMITED_FOR_AUTO_RE.test(b.model.id) ? 1 : 0;
    if (aLimited !== bLimited) return aLimited - bLimited;
    const aSpec = SPECIALIZED_OR_REASONING_RE.test(a.model.id) ? 1 : 0;
    const bSpec = SPECIALIZED_OR_REASONING_RE.test(b.model.id) ? 1 : 0;
    if (aSpec !== bSpec) return aSpec - bSpec;
    const ac = a.groups.reduce((sum, g) => sum + (g.availableKeys || 0), 0);
    const bc = b.groups.reduce((sum, g) => sum + (g.availableKeys || 0), 0);
    return bc - ac || a.providerOrder - b.providerOrder || String(a.model.id).localeCompare(String(b.model.id));
  });
}

function hasNonEmptyOpenAIOutput(json) {
  const choice = json?.choices?.[0];
  if (!choice) return false;
  const msg = choice.message || {};
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) return true;
  if (typeof msg.content === 'string' && msg.content.trim().length > 0) return true;
  if (Array.isArray(msg.content) && msg.content.some(p => typeof p?.text === 'string' && p.text.trim().length > 0)) return true;
  return false;
}

function sseChunkHasVisibleOutput(text) {
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith('data:')) continue;
    const payload = t.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const j = JSON.parse(payload);
      const delta = j?.choices?.[0]?.delta;
      if (!delta) continue;
      if (typeof delta.content === 'string' && delta.content.length > 0) return true;
      if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) return true;
    } catch {}
  }
  return false;
}

async function peekOpenAIStreamForOutput(response, maxBufferBytes = 16384, maxPeekMs = 4000) {
  if (!response?.body?.getReader) return { ok: true, response };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks = [];
  let bytes = 0;
  let textBuf = '';
  let foundOutput = false;
  let hitDone = false;
  const deadline = Date.now() + maxPeekMs;

  let pendingRead = null;
  while (bytes < maxBufferBytes) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    pendingRead = pendingRead || reader.read();
    let timer = null;
    const timed = await Promise.race([
      pendingRead.then(res => ({ kind: 'read', res })),
      new Promise(resolve => { timer = setTimeout(() => resolve({ kind: 'timeout' }), remaining); })
    ]);
    if (timer) clearTimeout(timer);
    if (timed.kind === 'timeout') {
      // Flush immediately so mobile sockets never sit idle and trigger ECONNRESET.
      break;
    }
    pendingRead = null;
    const { done, value } = timed.res;
    if (done) { hitDone = true; break; }
    if (value && value.byteLength) {
      chunks.push(value);
      bytes += value.byteLength;
      textBuf += decoder.decode(value, { stream: true });
      const nl = textBuf.lastIndexOf('\n');
      if (nl !== -1) {
        const complete = textBuf.slice(0, nl + 1);
        textBuf = textBuf.slice(nl + 1);
        if (sseChunkHasVisibleOutput(complete)) { foundOutput = true; break; }
      }
    }
  }
  if (!foundOutput && textBuf && sseChunkHasVisibleOutput(textBuf)) {
    foundOutput = true;
  }
  if (!foundOutput && hitDone) {
    try { await reader.cancel(); } catch {}
    return { ok: false, reason: 'empty_stream_response' };
  }
  const replay = new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      if (hitDone) controller.close();
    },
    async pull(controller) {
      if (hitDone) return;
      try {
        const next = pendingRead ? await pendingRead : await reader.read();
        pendingRead = null;
        if (next.done) { controller.close(); return; }
        if (next.value) controller.enqueue(next.value);
      } catch (err) {
        pendingRead = null;
        controller.error(err);
      }
    },
    cancel(reason) {
      pendingRead = null;
      return reader.cancel(reason);
    }
  });
  return {
    ok: true,
    response: new Response(replay, { status: response.status, statusText: response.statusText, headers: response.headers })
  };
}

function pickBestModel(entries, tier) {
  return rankModelEntries(entries, tier)[0] || null;
}

const SHORT_PROVIDER_TAGS = {
  groq: 'Groq',
  gemini: 'Gemini',
  openrouter: 'OpenRouter',
  nvidia: 'Nvidia',
  mistral: 'Mistral',
  cloudflare: 'CF',
  kilo: 'Kilo',
  opencode: 'OpenCode',
  cohere: 'Cohere',
  pollinations_text: 'Pollinations',
  sambanova: 'SambaNova',
  together: 'Together',
  hyperbolic: 'Hyperbolic',
  huggingface: 'HF',
  cerebras: 'Cerebras',
  siliconflow: 'SiliconFlow',
  anthropic: 'Anthropic',
  ollama: 'Ollama',
  github: 'GitHub',
  freemodel: 'FreeModel',
  xkiro: 'Xkiro',
  scaleway: 'Scaleway'
};

function shortProviderTag(providerId, providerLabel) {
  if (SHORT_PROVIDER_TAGS[providerId]) return SHORT_PROVIDER_TAGS[providerId];
  const cleaned = String(providerLabel || providerId || '').replace(/\s*\([^)]*\)\s*/g, '').trim();
  return cleaned || String(providerId || '');
}

export function listVisibleModels(env, store, { tier = null, qualify = null } = {}) {
  const { entries, config } = buildCatalogEntries(env, store);
  const shouldQualify = qualify !== null ? Boolean(qualify) : Boolean(config.routing?.qualifyModelIds);
  const byId = new Map();
  for (const entry of entries) {
    if (!entry.visible) continue;
    if (tier && entry.tier !== tier) continue;
    const outId = shouldQualify ? `${entry.providerId}/${entry.model.id}` : entry.model.id;
    const tag = shortProviderTag(entry.providerId, entry.providerLabel);
    const shortModel = entry.model.id.startsWith(`${entry.providerId}/`)
      ? entry.model.id.slice(entry.providerId.length + 1)
      : entry.model.id;
    const existing = byId.get(outId);
    const winner = !existing || (existing.tier === 'paid' && entry.tier === 'free');
    if (winner) {
      byId.set(outId, {
        id: outId,
        name: `[${tag}] ${shortModel}`,
        object: 'model',
        created: 0,
        owned_by: entry.providerId,
        base_model_id: entry.model.id,
        tier: entry.tier,
        context_length: entry.model.context || undefined,
        providers: [
          ...(existing ? existing.providers.filter(p => !(p.provider === entry.providerId)) : []),
          { provider: entry.providerId, id: entry.model.id, tier: entry.tier }
        ]
      });
    } else {
      existing.providers.push({ provider: entry.providerId, id: entry.model.id, tier: entry.tier });
    }
  }
  const data = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  if (data.length > 0 && (!tier || tier === 'free')) {
    const hasFree = data.some(m => m.tier === 'free');
    const maxContext = data.reduce((mx, m) => Math.max(mx, Number(m.context_length || 0)), 0) || 128000;
    const providerIds = [...new Set(data.map(m => m.owned_by))];
    data.unshift({
      id: 'auto',
      name: '[Auto] Best Available Model',
      object: 'model',
      created: 0,
      owned_by: 'sentient-gateway',
      tier: hasFree ? 'free' : 'paid',
      context_length: maxContext,
      max_output_tokens: 8192,
      description: 'Auto-selects the best available non-reasoning chat model with failover.',
      providers: providerIds.map(p => ({ provider: p, id: 'auto', tier: hasFree ? 'free' : 'paid' }))
    });
  }
  return { object: 'list', data };
}

export function getCatalogView(env, store, { tier = null } = {}) {
  const { entries } = buildCatalogEntries(env, store);
  return entries
    .filter(e => !tier || e.tier === tier)
    .map(e => ({
      provider: e.providerId,
      providerLabel: e.providerLabel,
      id: e.model.id,
      tier: e.tier,
      enabled: e.model.enabled !== false,
      visible: e.visible,
      hiddenReason: e.hiddenReason,
      classification: e.model.classification,
      context: e.model.context,
      capabilities: e.model.capabilities,
      price: e.model.price,
      groups: e.groups
    }));
}

function resolveRequestedModel(requested, config, entries, tierPin, reqHints = {}) {
  const routing = config.routing;
  let modelId = requested;
  let aliasTier = null;
  const seen = new Set();
  for (let depth = 0; depth < 5; depth++) {
    const alias = routing.aliases[modelId];
    if (alias === undefined || alias === null || seen.has(modelId)) break;
    seen.add(modelId);
    if (typeof alias === 'string') {
      if (alias === 'free' || alias === 'paid') { aliasTier = alias; modelId = alias; break; }
      modelId = alias;
    } else if (typeof alias === 'object') {
      if (alias.tier === 'free' || alias.tier === 'paid') aliasTier = alias.tier;
      if (alias.model) modelId = String(alias.model); else if (aliasTier) modelId = aliasTier;
    }
  }
  const effectiveTier = tierPin || aliasTier || null;

  if (modelId === 'auto' || modelId === 'free' || modelId === 'paid') {
    const wantedTier = effectiveTier || (modelId === 'auto' ? null : modelId);
    const rankedAll = rankModelEntries(entries, null, reqHints);
    const best = rankedAll[0];
    if (!best) return { error: errorResponse(503, 'No visible model available', 'no_models_available') };
    // Auto/free/paid must return every visible candidate in preference order,
    // not just the best one. Otherwise an exhausted/skipped first model ends
    // the loop instead of trying the next healthy model.
    const tier = wantedTier || best.tier;
    const candidateEntries = rankModelEntries(entries, tier, reqHints);
    return { candidateEntries, qualified: false, isAuto: true, requestedModel: requested, resolvedModel: best.model.id, tier };
  }

  // Qualified provider/model targeting.
  const providerIds = [...config.providerById.keys()].sort((a, b) => b.length - a.length);
  for (const providerId of providerIds) {
    const prefix = `${providerId}/`;
    if (modelId.startsWith(prefix)) {
      const rest = modelId.slice(prefix.length);
      const provider = config.providerById.get(providerId);
      if (provider.models.some(m => m.id === rest)) {
        const entry = entries.find(e => e.providerId === providerId && e.model.id === rest);
        if (entry) {
          if (effectiveTier && entry.tier !== effectiveTier) {
            return { error: errorResponse(400, `Model ${providerId}/${rest} is ${entry.tier}, conflicts with requested tier ${effectiveTier}`, 'tier_conflict') };
          }
          return { candidateEntries: [entry], qualified: true, requestedModel: requested, resolvedModel: rest, tier: entry.tier };
        }
      }
    }
  }

  let matches = entries.filter(e => e.model.id === modelId);
  if (!matches.length) {
    return { error: errorResponse(404, `Model not found: ${modelId}`, 'model_not_found') };
  }
  if (effectiveTier) {
    const filtered = matches.filter(e => e.tier === effectiveTier);
    if (!filtered.length) {
      return { error: errorResponse(400, `Model ${modelId} is ${matches[0].tier}, conflicts with requested tier ${effectiveTier}`, 'tier_conflict') };
    }
    matches = filtered;
  } else if (matches.some(e => e.tier === 'free')) {
    matches = matches.filter(e => e.tier === 'free');
  } else {
    matches = matches.filter(e => e.tier === 'paid');
  }
  if (!matches.length) {
    return { error: errorResponse(404, `Model not found: ${modelId}`, 'model_not_found') };
  }
  return { candidateEntries: matches, qualified: false, requestedModel: requested, resolvedModel: matches[0].model.id, tier: matches[0].tier };
}

function mergeResponseHeaders(response, extra) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(extra || {})) {
    if (value !== undefined && value !== null && value !== '') headers.set(key, String(value));
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer = null;
  if (controller && timeoutMs > 0) {
    timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    init = { ...init, signal: controller.signal };
  }
  try {
    return await fetchImpl(url, init);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function attemptCandidate(candidate, { env, store, body, clientFormat, fetchImpl, now, attempts, maxAttempts, allowedGroups = null, isAuto = false }) {
  const provider = candidate.provider;
  const allowSet = Array.isArray(allowedGroups) && allowedGroups.length > 0
    ? new Set(allowedGroups.map(g => String(g).trim().toLowerCase()).filter(Boolean))
    : null;
  const groupList = provider.groups
    .filter(g => groupAllowsTier(g, candidate.model.tier))
    .filter(g => !allowSet || allowSet.has(String(g.name || '').toLowerCase()) || allowSet.has(String(g.id || '').toLowerCase()))
    .sort((a, b) => {
      const ar = groupQuotaRemaining(a, store, now);
      const br = groupQuotaRemaining(b, store, now);
      if (ar === Infinity && br === Infinity) return 0;
      if (ar === Infinity) return -1;
      if (br === Infinity) return 1;
      return br - ar;
    });
  const stream = Boolean(body.stream);
  const sendBody = { ...body };
  delete sendBody.tier;
  const runtimeSecrets = collectRuntimeSecrets(env, store);

  for (const group of groupList) {
    if (!isGroupUsable(group, candidate.model.tier, store, now)) continue;
    const tried = new Set();
    while (attempts.length < maxAttempts) {
      const key = selectKey(group, store, now, tried);
      if (!key) break;
      tried.add(key.id);
      const built = buildProviderRequest(provider, key, { body: sendBody, modelId: candidate.model.id, stream });
      const egressCfg = resolveEgressSettings(env, store);
      const effectiveFetch = (typeof env?.__EGRESS_FETCH === 'function' && shouldUseEgressProxy(egressCfg, provider.id, built.url))
        ? (u, i) => env.__EGRESS_FETCH(egressCfg.proxyUrl, u, i)
        : fetchImpl;
      let res;
      const startedAt = Date.now();
      const attemptTimeoutMs = isAuto
        ? Math.min(Number(provider.timeoutMs) || 60000, 15000)
        : (Number(provider.timeoutMs) || 60000);
      try {
        res = await fetchWithTimeout(effectiveFetch, built.url, {
          method: 'POST',
          headers: built.headers,
          body: JSON.stringify(built.payload)
        }, attemptTimeoutMs);
      } catch (err) {
        attempts.push({
          provider: provider.id,
          model: candidate.model.id,
          group: group.name,
          keyIndex: key.index,
          status: 0,
          error: redactSecrets(String(err?.name === 'AbortError' ? 'timeout' : (err?.message || err)), runtimeSecrets).slice(0, 200)
        });
        markKeyCooldown(store, key, 5000, 'network_error', now);
        continue;
      }

      if (res.ok) {
        const metaHeaders = {
          'X-Sentient-Provider': provider.id,
          'X-Sentient-Model': candidate.model.id,
          'X-Sentient-Group': group.name,
          'X-Sentient-Key-Index': key.index,
          'X-Sentient-Latency-Ms': String(Date.now() - startedAt)
        };
        let canonicalUsage = { prompt_tokens: 0, completion_tokens: 0 };
        if (stream) {
          let outStream;
          if (clientFormat === 'anthropic' && provider.protocol === 'anthropic' && !isAuto) {
            outStream = res;
          } else {
            let canonical = transformProviderStream(provider, res, candidate.model.id);
            if (isAuto) {
              const peeked = await peekOpenAIStreamForOutput(canonical);
              if (!peeked.ok) {
                attempts.push({
                  provider: provider.id,
                  model: candidate.model.id,
                  group: group.name,
                  keyIndex: key.index,
                  status: 200,
                  error: peeked.reason || 'empty_stream_response'
                });
                break;
              }
              canonical = peeked.response;
            }
            outStream = clientFormat === 'anthropic'
              ? openAIStreamToAnthropicStream(canonical, candidate.model.id)
              : canonical;
          }
          recordKeySuccess(store, key, { headers: res.headers, now });
          recordGroupUsage(store, group, { headers: res.headers, tokens: 0, now });
          await saveState(env, { immediate: false });
          return { response: mergeResponseHeaders(outStream, metaHeaders) };
        }

        let rawForAnthropicPass = null;
        if (clientFormat === 'anthropic' && provider.protocol === 'anthropic') {
          try { rawForAnthropicPass = await res.clone().json(); } catch { rawForAnthropicPass = null; }
        }
        const canonical = await parseProviderJsonResponse(provider, res, candidate.model.id);
        if (isAuto && !hasNonEmptyOpenAIOutput(canonical)) {
          attempts.push({
            provider: provider.id,
            model: candidate.model.id,
            group: group.name,
            keyIndex: key.index,
            status: 200,
            error: 'empty_response'
          });
          break;
        }
        if (canonical?.usage) {
          canonicalUsage = {
            prompt_tokens: canonical.usage.prompt_tokens || 0,
            completion_tokens: canonical.usage.completion_tokens || 0
          };
        }
        let outJson;
        if (clientFormat === 'anthropic') {
          outJson = provider.protocol === 'anthropic' && rawForAnthropicPass
            ? rawForAnthropicPass
            : openAIToAnthropicResponse(canonical, candidate.model.id);
        } else {
          outJson = canonical;
        }
        recordKeySuccess(store, key, {
          headers: res.headers,
          promptTokens: canonicalUsage.prompt_tokens,
          completionTokens: canonicalUsage.completion_tokens,
          now
        });
        recordGroupUsage(store, group, {
          headers: res.headers,
          tokens: canonicalUsage.prompt_tokens + canonicalUsage.completion_tokens,
          now
        });
        await saveState(env, { immediate: false });
        return { response: jsonResponse(outJson, 200, metaHeaders) };
      }

      const errorText = await res.text().catch(() => '');
      attempts.push({
        provider: provider.id,
        model: candidate.model.id,
        group: group.name,
        keyIndex: key.index,
        status: res.status,
        error: redactSecrets(errorText, runtimeSecrets).slice(0, 240)
      });
      if (res.status === 429) {
        markKeyCooldown(store, key, parseRetryAfter(res.headers, now), 'rate_limit', now);
        const isLocal = String(env?.LOCAL_MODE || '').trim() === '1';
        if (provider.ipBoundFree && group.allowedTiers === 'free' && !isLocal) {
          // On cloud/Workers shared egress, IP-bound free tiers reject every stacked key
          // from the same IP; stop after 1 ID instead of burning the whole pool into cooldown.
          break;
        }
        continue;
      }
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        markKeyExhausted(store, key, `http_${res.status}`, now);
        continue;
      }
      // Request/model errors and upstream 5xx: move to next group/provider rather than retrying identical key.
      break;
    }
  }
  return null;
}

export async function routeChat({
  env,
  store,
  body,
  clientFormat = 'openai',
  presentedToken = '',
  fetchImpl = fetch,
  now = Date.now(),
  allowFallback = true,
  agentTrace = false,
  allowedGroups = null
}) {
  const { entries, config } = buildCatalogEntries(env, store, { now });
  const requestedModel = String(body?.model || '').trim();
  if (!requestedModel) return errorResponse(400, 'Missing model', 'missing_model');
  const tierPin = body?.tier === 'free' || body?.tier === 'paid' ? body.tier : null;
  const reqHints = {
    hasTools: Array.isArray(body?.tools) && body.tools.length > 0,
    estimatedTokens: estimateRequestTokens(body),
    explicitProviderOrder: config.routing?.providerOrder || []
  };
  const resolved = resolveRequestedModel(requestedModel, config, entries, tierPin, reqHints);
  if (resolved.error) return resolved.error;

  const tier = resolved.tier;
  if (tier === 'paid') {
    if (!config.routing.enablePaid) {
      return errorResponse(403, 'Paid models are disabled. Set ENABLE_PAID=1 or enable paid routing in Command Center.', 'paid_disabled');
    }
    if (config.routing.paidToken && !constantTimeEqual(presentedToken, config.routing.paidToken)) {
      return errorResponse(403, 'Paid model requires PAID_TOKEN', 'paid_token_required');
    }
  }

  const visibleCandidates = resolved.candidateEntries.filter(e => e.visible);
  if (!visibleCandidates.length) {
    const reasons = resolved.candidateEntries.map(e => `${e.providerId}: ${e.hiddenReason}`);
    return errorResponse(503, `Model ${resolved.resolvedModel} is not currently servable`, 'model_unavailable', { reasons });
  }

  const attempts = [];
  const maxAttempts = 24;
  for (const entry of visibleCandidates) {
    const provider = config.providerById.get(entry.providerId);
    if (!provider) continue;
    const result = await attemptCandidate(
      { provider, model: entry.model },
      { env, store, body, clientFormat, fetchImpl, now, attempts, maxAttempts, allowedGroups, isAuto: Boolean(resolved.isAuto) }
    );
    if (result?.response) {
      if (!agentTrace) return result.response;
      const headers = new Headers(result.response.headers);
      headers.set('X-Sentient-Attempts', JSON.stringify(attempts));
      return new Response(result.response.body, {
        status: result.response.status,
        statusText: result.response.statusText,
        headers
      });
    }
  }

  if (allowFallback && config.routing.autoFallback) {
    const triedModels = new Set(visibleCandidates.map(e => e.model.id));
    const fallback = entries.find(e =>
      e.visible &&
      e.tier === tier &&
      !triedModels.has(e.model.id) &&
      (tier !== 'paid' || config.routing.paidToken ? true : true)
    );
    if (fallback) {
      const fallbackResponse = await routeChat({
        env,
        store,
        body: { ...body, model: `${fallback.providerId}/${fallback.model.id}`, tier: undefined },
        clientFormat,
        presentedToken,
        fetchImpl,
        now,
        allowFallback: false,
        agentTrace,
        allowedGroups
      });
      if (fallbackResponse.ok) {
        const headers = new Headers(fallbackResponse.headers);
        headers.set('X-Sentient-Swapped-From', resolved.resolvedModel);
        return new Response(fallbackResponse.body, {
          status: fallbackResponse.status,
          statusText: fallbackResponse.statusText,
          headers
        });
      }
    }
  }

  if (agentTrace) {
    return jsonResponse({
      error: { message: 'All providers failed', type: 'all_providers_failed', code: 'all_providers_failed', attempts },
      gateway_attempts: attempts
    }, 503);
  }
  return errorResponse(503, 'All providers failed', 'all_providers_failed', { attempts });
}

