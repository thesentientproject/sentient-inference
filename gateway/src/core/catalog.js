/**
 * Model discovery and free/paid classification.
 * Metadata first; only untagged models are probed with max_tokens: 1 using a free group.
 */
import { authHeadersForProvider, buildProviderRequest } from './adapters.js';
import { selectKey } from './keys.js';

function trimBaseUrl(url) {
  return String(url || '').replace(/\/+$/, '');
}

function parsePriceValue(value) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function classifyModelMetadata(raw, idOverride = '') {
  const id = String(idOverride || raw?.id || raw?.name || '').replace(/^models\//, '');
  const rawTier = raw?.tier;
  let tier = 'unknown';
  let source = 'unknown';
  let evidence = null;

  if (rawTier === 'free' || rawTier === 'paid') {
    tier = rawTier;
    source = 'tag';
    evidence = 'explicit tier';
  } else if (/(?::free|-free|\/free)$/i.test(id)) {
    tier = 'free';
    source = 'tag';
    evidence = 'free suffix';
  } else if (raw?.free === true) {
    tier = 'free';
    source = 'tag';
    evidence = 'free flag';
  } else {
    const pricing = raw?.pricing && typeof raw.pricing === 'object' ? raw.pricing : null;
    if (pricing) {
      const values = [
        parsePriceValue(pricing.prompt),
        parsePriceValue(pricing.completion),
        parsePriceValue(pricing.input),
        parsePriceValue(pricing.output)
      ].filter(v => v !== null);
      if (values.length) {
        const anyPaid = values.some(v => v > 0);
        tier = anyPaid ? 'paid' : 'free';
        source = 'price';
        evidence = anyPaid ? 'positive price metadata' : 'zero price metadata';
      }
    } else if (raw?.price !== undefined && raw?.price !== null) {
      const price = parsePriceValue(raw.price);
      if (price !== null) {
        tier = price > 0 ? 'paid' : 'free';
        source = 'price';
        evidence = price > 0 ? 'positive price' : 'zero price';
      }
    }
  }

  const context = raw?.context_length ?? raw?.inputTokenLimit ?? raw?.context_window ?? raw?.context ?? null;
  return {
    id,
    tier,
    classification: {
      source,
      checkedAt: source === 'unknown' ? null : new Date().toISOString(),
      evidence
    },
    context: Number.isFinite(Number(context)) && context !== null ? Number(context) : null,
    capabilities: { ...(raw?.capabilities || {}) },
    limits: { ...(raw?.limits || {}) },
    price: raw?.price ?? (raw?.pricing ? { ...raw.pricing } : null),
    enabled: true
  };
}

export function mergeDiscoveredModel(store, providerId, model) {
  if (!store.state.catalog[providerId]) store.state.catalog[providerId] = {};
  const table = store.state.catalog[providerId];
  const existing = table[model.id] || {};
  const manualTier = existing.classification?.source === 'manual';
  table[model.id] = {
    ...existing,
    ...model,
    tier: manualTier ? existing.tier : model.tier,
    classification: manualTier ? existing.classification : model.classification,
    enabled: existing.enabled !== undefined ? existing.enabled : (model.enabled !== false)
  };
  return table[model.id];
}

function firstCredential(provider) {
  for (const group of provider.groups || []) {
    if (group.keys?.length) return group.keys[0];
    if (group.keyless) return null;
  }
  return null;
}

function discoveryUrl(provider, secret) {
  const base = trimBaseUrl(provider.baseUrl);
  return { url: `${base}/models`, headers: authHeadersForProvider(provider, secret) };
}

export async function discoverProvider(provider, env, store, { fetchImpl = fetch } = {}) {
  const credential = firstCredential(provider);
  if (!credential && !provider.groups?.some(g => g.keyless)) {
    return { ok: false, provider: provider.id, error: 'No API key configured', discovered: 0, models: [] };
  }
  const { url, headers } = discoveryUrl(provider, credential?.secret || null);
  let response;
  try {
    const init = { method: 'GET', headers };
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) init.signal = AbortSignal.timeout(20000);
    response = await fetchImpl(url, init);
  } catch (err) {
    return { ok: false, provider: provider.id, error: String(err?.message || err), discovered: 0, models: [] };
  }
  if (!response.ok) {
    return { ok: false, provider: provider.id, error: `HTTP ${response.status}`, discovered: 0, models: [] };
  }
  let json = null;
  try { json = await response.json(); } catch {
    return { ok: false, provider: provider.id, error: 'Invalid JSON from /models', discovered: 0, models: [] };
  }
  let list = [];
  if (provider.protocol === 'gemini') {
    list = (json?.models || []).filter(m => {
      const methods = m?.supportedGenerationMethods;
      return !Array.isArray(methods) || methods.includes('generateContent');
    });
  } else {
    list = json?.data || json?.models || json?.result?.data || [];
  }
  const ids = [];
  for (const raw of list) {
    const id = String(raw?.id || raw?.name || '').replace(/^models\//, '');
    if (!id) continue;
    if (provider.protocol === 'gemini' && /(embed|tts|image|audio|whisper|moderation|rerank)/i.test(id)) continue;
    const model = classifyModelMetadata(raw, id);
    if (provider.local && model.tier === 'unknown') {
      model.tier = 'free';
      model.classification = {
        source: 'tag',
        checkedAt: new Date().toISOString(),
        evidence: 'local self-hosted model'
      };
    }
    mergeDiscoveredModel(store, provider.id, model);
    ids.push(id);
  }
  return { ok: true, provider: provider.id, discovered: ids.length, models: ids };
}

function costSignal(response, json) {
  const headerNames = ['x-litellm-response-cost', 'x-request-cost', 'x-cost', 'x-openrouter-cost'];
  for (const name of headerNames) {
    const value = parsePriceValue(response.headers?.get?.(name));
    if (value !== null && value > 0) return { cost: value, source: `header:${name}` };
  }
  const usage = json?.usage || {};
  for (const value of [usage.cost, usage.total_cost, usage.totalCost, json?.cost]) {
    const parsed = parsePriceValue(value);
    if (parsed !== null && parsed > 0) return { cost: parsed, source: 'body:cost' };
  }
  return { cost: 0, source: 'none' };
}

export async function probeProviderModel(provider, modelId, env, store, { fetchImpl = fetch } = {}) {
  const group = (provider.groups || []).find(g =>
    (g.allowedTiers === 'free' || g.allowedTiers === 'both') &&
    (g.keyless || g.keys?.length)
  );
  if (!group) return { provider: provider.id, model: modelId, tier: 'unknown', error: 'no_free_probe_group' };
  const key = selectKey(group, store) || (group.keyless ? { secret: null } : null);
  if (!key) return { provider: provider.id, model: modelId, tier: 'unknown', error: 'no_active_probe_key' };

  const built = buildProviderRequest(provider, key, {
    body: { messages: [{ role: 'user', content: 'hi' }], max_tokens: 1 },
    modelId,
    stream: false
  });
  let response;
  try {
    const init = {
      method: 'POST',
      headers: built.headers,
      body: JSON.stringify(built.payload)
    };
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) init.signal = AbortSignal.timeout(Math.min(Number(provider.timeoutMs) || 60000, 20000));
    response = await fetchImpl(built.url, init);
  } catch (err) {
    return { provider: provider.id, model: modelId, tier: 'unknown', error: String(err?.message || err) };
  }
  let json = null;
  try { json = await response.json(); } catch {}
  const nowIso = new Date().toISOString();

  if (response.status === 200) {
    const signal = costSignal(response, json);
    const tier = signal.cost > 0 ? 'paid' : 'free';
    const evidence = {
      httpStatus: 200,
      cost: signal.cost,
      costSource: signal.source,
      probe: 'max_tokens=1'
    };
    mergeDiscoveredModel(store, provider.id, {
      id: modelId,
      tier,
      classification: { source: 'probe', checkedAt: nowIso, evidence },
      enabled: true
    });
    return { provider: provider.id, model: modelId, tier, source: 'probe', evidence };
  }
  if (response.status === 402 || response.status === 403) {
    const evidence = { httpStatus: response.status, probe: 'max_tokens=1' };
    mergeDiscoveredModel(store, provider.id, {
      id: modelId,
      tier: 'paid',
      classification: { source: 'probe', checkedAt: nowIso, evidence },
      enabled: true
    });
    return { provider: provider.id, model: modelId, tier: 'paid', source: 'probe', evidence };
  }
  if (response.status === 401) {
    return { provider: provider.id, model: modelId, tier: 'unknown', error: 'key_error', evidence: { httpStatus: 401 } };
  }
  if (response.status === 429) {
    return { provider: provider.id, model: modelId, tier: 'unknown', error: 'quota_or_rate_limit', evidence: { httpStatus: 429 } };
  }
  return { provider: provider.id, model: modelId, tier: 'unknown', error: `HTTP ${response.status}`, evidence: { httpStatus: response.status } };
}

export async function classifyProviderModels(provider, env, store, { force = false, fetchImpl = fetch, ttlMs = 24 * 3600 * 1000, now = Date.now() } = {}) {
  const results = [];
  const table = store.state.catalog[provider.id] || {};
  for (const model of provider.models) {
    const persisted = table[model.id];
    const classification = persisted?.classification || model.classification || {};
    const tier = persisted?.tier || model.tier;
    const isProbe = classification.source === 'probe';
    const checkedAt = classification.checkedAt ? Date.parse(classification.checkedAt) : 0;
    const stale = !checkedAt || now - checkedAt > ttlMs;
    const shouldProbe = tier === 'unknown' || (isProbe && (force || stale));
    if (!shouldProbe) continue;
    const result = await probeProviderModel(provider, model.id, env, store, { fetchImpl });
    results.push(result);
  }
  return results;
}
