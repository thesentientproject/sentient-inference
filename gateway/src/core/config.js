/**
 * Merge seed providers.json, env bindings, dashboard overrides and key overlay
 * into one runtime configuration. Secrets stay in memory; admin APIs mask them.
 */
import { PROVIDERS_SEED } from './providers-seed.js';
import { parseKeyList, readEnvString } from './state.js';

function truthy(value) {
  return /^(1|true|yes|on)$/i.test(String(value ?? '').trim());
}

function envKeyList(env, envName) {
  if (!envName) return [];
  const out = [];
  const seen = new Set();
  const push = raw => {
    for (const key of parseKeyList(raw)) {
      if (!seen.has(key)) {
        seen.add(key);
        out.push(key);
      }
    }
  };
  push(readEnvString(env, envName));
  for (let i = 2; i <= 100; i++) {
    const value = readEnvString(env, `${envName}_${i}`);
    if (!value) continue;
    push(value);
  }
  return out;
}

export function effectiveKeyList(env, store, envName) {
  if (!envName) return [];
  if (Object.prototype.hasOwnProperty.call(store.keyOverrides, envName)) {
    return parseKeyList(store.keyOverrides[envName]);
  }
  return envKeyList(env, envName);
}

export function effectiveEnvValue(env, store, envName) {
  if (!envName) return '';
  if (Object.prototype.hasOwnProperty.call(store.keyOverrides, envName)) {
    return parseKeyList(store.keyOverrides[envName])[0] || '';
  }
  return readEnvString(env, envName);
}

function normalizeGroup(provider, group, env, store, providerOverride) {
  const id = `${provider.id}/${group.name}`;
  const override = store.state.overrides.groups?.[id] || {};
  const envName = override.env || group.env || null;
  const hasOverride = envName
    ? Object.prototype.hasOwnProperty.call(store.keyOverrides || {}, envName)
    : false;
  const envKeys = envName ? envKeyList(env, envName) : [];
  const inlineKeys = parseKeyList(group.keys);
  const rawKeys = hasOverride
    ? parseKeyList(store.keyOverrides[envName])
    : (envKeys.length ? envKeys : inlineKeys);
  const keySource = hasOverride ? 'override' : (envKeys.length ? 'env' : (inlineKeys.length ? 'inline' : 'none'));
  const keyless = rawKeys.length === 0 && !envName;
  const keys = rawKeys.map((secret, index) => ({
    id: `${envName || `${provider.id}/${group.name}`}#${index}`,
    index,
    secret,
    type: 'api_key',
    envName
  }));
  const allowedTiers = ['free', 'paid', 'both'].includes(override.allowedTiers)
    ? override.allowedTiers
    : (['free', 'paid', 'both'].includes(group.allowedTiers) ? group.allowedTiers : 'free');
  const quotaLimit = Number.isFinite(Number(override.quotaLimit ?? group.quotaLimit))
    ? Number(override.quotaLimit ?? group.quotaLimit)
    : null;
  const rpmLimit = Number.isFinite(Number(override.rpmLimit ?? group.rpmLimit))
    ? Number(override.rpmLimit ?? group.rpmLimit)
    : null;
  const tpmLimit = Number.isFinite(Number(override.tpmLimit ?? group.tpmLimit))
    ? Number(override.tpmLimit ?? group.tpmLimit)
    : null;
  return {
    id,
    providerId: provider.id,
    name: group.name || 'free',
    env: envName,
    keyless,
    allowedTiers,
    quotaLimit,
    rpmLimit,
    tpmLimit,
    keySource,
    keys,
    headers: { ...(providerOverride?.headers || {}), ...(override.headers || {}) }
  };
}

function normalizeProvider(seedProvider, env, store, { custom = false } = {}) {
  const id = String(seedProvider.id || '').trim();
  const override = store.state.overrides.providers?.[id] || {};
  const baseUrlEnv = seedProvider.baseUrlEnv || null;
  const envBaseUrl = baseUrlEnv ? readEnvString(env, baseUrlEnv) : '';
  const baseUrlTemplate = String(override.baseUrl || envBaseUrl || seedProvider.baseUrl || '').trim();
  const rawExtraEnvs = Array.isArray(seedProvider.extraEnvs) ? seedProvider.extraEnvs : [];
  let resolvedBaseUrl = baseUrlTemplate;
  const extraEnvs = [];
  const missingConfig = [];
  for (const item of rawExtraEnvs) {
    if (!item?.env) continue;
    const hasOverride = Object.prototype.hasOwnProperty.call(store.keyOverrides || {}, item.env);
    const val = effectiveEnvValue(env, store, item.env);
    const configured = Boolean(val);
    if (item.replaces && configured) {
      resolvedBaseUrl = resolvedBaseUrl.split(item.replaces).join(encodeURIComponent(val));
    }
    if (item.required && !configured) {
      missingConfig.push(item.env);
    }
    extraEnvs.push({
      env: item.env,
      label: item.label || item.env,
      placeholder: item.placeholder || '',
      required: Boolean(item.required),
      replaces: item.replaces || null,
      docsUrl: item.docsUrl || null,
      configured,
      source: hasOverride ? 'override' : (readEnvString(env, item.env) ? 'env' : 'none'),
      value: val
    });
  }
  // Catch any unreplaced placeholder tokens (e.g. {ACCOUNT_ID}) not already reported via extraEnvs.
  const replacedByExtra = new Set(rawExtraEnvs.filter(e => e?.required && e?.replaces).map(e => e.replaces));
  const unresolvedMatch = resolvedBaseUrl.match(/\{([A-Z0-9_]+)\}/g);
  if (unresolvedMatch) {
    for (const tok of unresolvedMatch) {
      if (!replacedByExtra.has(tok) && !missingConfig.includes(tok)) missingConfig.push(tok);
    }
  }
  const protocol = String(override.protocol || seedProvider.protocol || 'openai').trim();
  const provider = {
    id,
    label: String(override.label || seedProvider.label || id),
    protocol,
    baseUrl: resolvedBaseUrl,
    baseUrlTemplate,
    baseUrlEnv,
    extraEnvs,
    missingConfig,
    statusNote: seedProvider.statusNote || null,
    ipBoundFree: Boolean(override.ipBoundFree ?? seedProvider.ipBoundFree),
    ipBoundNotice: seedProvider.ipBoundNotice || null,
    timeoutMs: Number(override.timeoutMs || seedProvider.timeoutMs || 60000),
    enabled: override.enabled === undefined ? seedProvider.enabled !== false : Boolean(override.enabled),
    custom,
    local: Boolean(override.local ?? seedProvider.local),
    headers: { ...(seedProvider.headers || {}), ...(override.headers || {}) },
    groups: [],
    models: []
  };
  const groups = Array.isArray(seedProvider.groups) && seedProvider.groups.length
    ? seedProvider.groups
    : [{ name: 'free', env: `${id.toUpperCase()}_KEYS`, allowedTiers: 'free' }];
  provider.groups = groups.map(group => normalizeGroup(provider, group, env, store, override));

  const modelMap = new Map();
  const seedModels = seedProvider.catalog?.models || seedProvider.models || [];
  for (const model of seedModels) {
    if (!model?.id) continue;
    modelMap.set(model.id, normalizeModelEntry(model));
  }
  const stateModels = store.state.catalog?.[id] || {};
  for (const [modelId, model] of Object.entries(stateModels)) {
    if (!model) continue;
    const base = modelMap.get(modelId) || { id: modelId, tier: 'unknown', enabled: true };
    modelMap.set(modelId, normalizeModelEntry({ ...base, ...model, id: modelId }));
  }
  provider.models = [...modelMap.values()];
  return provider;
}

function normalizeModelEntry(model) {
  const tier = ['free', 'paid'].includes(model.tier) ? model.tier : 'unknown';
  return {
    id: String(model.id),
    tier,
    classification: {
      source: model.classification?.source || 'tag',
      checkedAt: model.classification?.checkedAt || null,
      evidence: model.classification?.evidence || null
    },
    context: model.context ?? null,
    capabilities: { ...(model.capabilities || {}) },
    limits: { ...(model.limits || {}) },
    price: model.price ?? null,
    enabled: model.enabled !== false
  };
}

function parseCustomProviderEnv(env) {
  const raw = readEnvString(env, 'CUSTOM_PROVIDERS_JSON');
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.providers) ? parsed.providers : Object.values(parsed || {}));
    return list.filter(p => p && typeof p === 'object' && p.id).map(p => ({ ...p, custom: true }));
  } catch {
    return [];
  }
}

export function getRuntimeConfig(env, store) {
  const providers = [];
  for (const seed of PROVIDERS_SEED) {
    providers.push(normalizeProvider(seed, env, store, { custom: false }));
  }
  const customById = new Map();
  for (const custom of parseCustomProviderEnv(env)) customById.set(String(custom.id), custom);
  for (const custom of Object.values(store.state.customProviders || {})) {
    if (custom?.id) customById.set(String(custom.id), custom);
  }
  for (const custom of customById.values()) {
    if (!PROVIDERS_SEED.some(p => p.id === custom.id)) {
      providers.push(normalizeProvider(custom, env, store, { custom: true }));
    } else {
      // Custom override of a seed provider id behaves like a dashboard override.
      const idx = providers.findIndex(p => p.id === custom.id);
      if (idx >= 0) providers[idx] = normalizeProvider({ ...PROVIDERS_SEED[idx], ...custom }, env, store, { custom: false });
    }
  }

  const routingOverride = store.state.overrides.routing || {};
  const order = Array.isArray(routingOverride.providerOrder) ? routingOverride.providerOrder : [];
  const orderIndex = new Map(order.map((id, index) => [String(id), index]));
  providers.sort((a, b) => {
    const ai = orderIndex.has(a.id) ? orderIndex.get(a.id) : Number.MAX_SAFE_INTEGER;
    const bi = orderIndex.has(b.id) ? orderIndex.get(b.id) : Number.MAX_SAFE_INTEGER;
    return ai - bi || 0;
  });

  const enablePaid = routingOverride.enablePaid === undefined
    ? truthy(readEnvString(env, 'ENABLE_PAID'))
    : Boolean(routingOverride.enablePaid);
  const autoFallback = routingOverride.autoFallback === undefined
    ? true
    : Boolean(routingOverride.autoFallback);
  const qualifyModelIds = routingOverride.qualifyModelIds === undefined
    ? truthy(readEnvString(env, 'QUALIFY_MODEL_IDS'))
    : Boolean(routingOverride.qualifyModelIds);
  const aliases = { ...(routingOverride.aliases || {}) };
  const paidToken = effectiveEnvValue(env, store, 'PAID_TOKEN');
  const probeTtlRaw = routingOverride.probeTtlMs !== undefined
    ? Number(routingOverride.probeTtlMs)
    : Number(readEnvString(env, 'PROBE_TTL_MS'));
  const probeTtlMs = Number.isFinite(probeTtlRaw) && probeTtlRaw > 0 ? probeTtlRaw : 24 * 3600 * 1000;

  return {
    providers,
    providerById: new Map(providers.map(p => [p.id, p])),
    routing: {
      aliases,
      providerOrder: order,
      enablePaid,
      autoFallback,
      qualifyModelIds,
      paidToken,
      probeTtlMs
    }
  };
}

export function providerGroup(config, providerId, groupName) {
  const provider = config.providerById.get(providerId);
  if (!provider) return null;
  return provider.groups.find(g => g.name === groupName) || null;
}

export function mergeModelOverride(store, providerId, modelId, patch) {
  if (!store.state.catalog[providerId]) store.state.catalog[providerId] = {};
  const current = store.state.catalog[providerId][modelId] || { id: modelId };
  store.state.catalog[providerId][modelId] = { ...current, ...patch, id: modelId };
  return store.state.catalog[providerId][modelId];
}
