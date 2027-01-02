/**
 * Persistent state snapshot + key overlay + optional D1 offload & debounced KV writes.
 *
 * Mutable routing state lives under one KV key (`sentient:v1:state`), debounced to
 * stay safely below Cloudflare KV's 1,000 writes/day Free tier cap and 1 write/sec-per-key
 * limit. Dashboard key overrides live under `sentient:v1:keys` because cloud Worker env
 * is immutable. High-churn runs/approvals/logs/events offload to `env.SOUL_DB` via optional
 * D1 hooks and degrade cleanly when `env.SOUL_DB` is absent.
 */

export const STATE_KEY = 'sentient:v1:state';
export const KEYS_KEY = 'sentient:v1:keys';
export const DEFAULT_KV_DEBOUNCE_MS = 1500;
export const DEFAULT_KV_MIN_INTERVAL_MS = 10000;

const stores = new WeakMap();
let globalD1Hooks = null;

export function emptyState() {
  return {
    version: 1,
    overrides: {
      providers: {},
      groups: {},
      routing: {},
      catalog: {},
      egress: {},
      search: {},
      channels: {},
      persona: {},
      context: {}
    },
    customProviders: {},
    catalog: {},
    keyMeta: {},
    runtime: {
      keys: {},
      groups: {}
    },
    updatedAt: null
  };
}

export function normalizeState(raw) {
  const base = emptyState();
  if (!raw || typeof raw !== 'object') return base;
  return {
    ...base,
    ...raw,
    overrides: {
      ...base.overrides,
      ...(raw.overrides || {}),
      providers: { ...(raw.overrides?.providers || {}) },
      groups: { ...(raw.overrides?.groups || {}) },
      routing: { ...(raw.overrides?.routing || {}) },
      catalog: { ...(raw.overrides?.catalog || {}) },
      egress: { ...(raw.overrides?.egress || {}) },
      search: { ...(raw.overrides?.search || {}) },
      channels: { ...(raw.overrides?.channels || {}) },
      persona: { ...(raw.overrides?.persona || {}) },
      context: { ...(raw.overrides?.context || {}) }
    },
    customProviders: { ...(raw.customProviders || {}) },
    catalog: { ...(raw.catalog || {}) },
    keyMeta: { ...(raw.keyMeta || {}) },
    runtime: {
      keys: { ...(raw.runtime?.keys || {}) },
      groups: { ...(raw.runtime?.groups || {}) }
    }
  };
}

export function parseKeyList(raw) {
  if (raw === undefined || raw === null) return [];
  if (Array.isArray(raw)) return raw.map(v => String(v).trim()).filter(Boolean);
  if (typeof raw !== 'string') return [];
  const str = raw.trim();
  if (!str) return [];
  if (str.startsWith('[')) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) return parsed.map(v => String(v).trim()).filter(Boolean);
    } catch {}
  }
  return str.split(',').map(v => v.trim()).filter(Boolean);
}

export function readEnvString(env, name) {
  if (!env || !name) return '';
  const value = env[name];
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return value.join(',');
  return String(value).trim();
}

export function hasD1Binding(env) {
  return Boolean(env?.SOUL_DB && typeof env.SOUL_DB.prepare === 'function');
}

/**
 * Register optional D1 repository hooks (e.g., from `src/store/d1.js`).
 * Keeps `core/state.js` bundle-safe and functional even when `env.SOUL_DB` is absent.
 */
export function registerD1OffloadHooks(hooks) {
  globalD1Hooks = hooks && typeof hooks === 'object' ? { ...hooks } : null;
  return globalD1Hooks;
}

export function getD1OffloadHooks(env = null) {
  if (env?.__d1Hooks && typeof env.__d1Hooks === 'object') {
    return globalD1Hooks ? { ...globalD1Hooks, ...env.__d1Hooks } : env.__d1Hooks;
  }
  return globalD1Hooks;
}

export function clearD1OffloadHooks() {
  globalD1Hooks = null;
}

/**
 * Invoke a named D1 offload hook safely when `env.SOUL_DB` is present.
 * Never throws or breaks callers when `env.SOUL_DB` or hooks are absent.
 */
export async function offloadToD1(env, hookName, ...args) {
  if (!hasD1Binding(env)) {
    return { ok: false, offloaded: false, reason: 'no_d1' };
  }
  const hooks = getD1OffloadHooks(env);
  const fn = hooks && typeof hooks[hookName] === 'function' ? hooks[hookName] : null;
  if (!fn) {
    return { ok: false, offloaded: false, reason: 'no_hook' };
  }
  try {
    const result = await fn(env, ...args);
    return { ok: true, offloaded: true, result };
  } catch (err) {
    return {
      ok: false,
      offloaded: false,
      reason: 'hook_error',
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

async function kvGet(store, env, key) {
  const kv = env?.GATEWAY_KV;
  if (kv && typeof kv.get === 'function') {
    try {
      const value = await kv.get(key, 'json');
      if (value !== null && value !== undefined) return value;
    } catch {}
  }
  const raw = store.memoryKv.get(key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

async function kvPut(store, env, key, value) {
  const text = JSON.stringify(value);
  ensureStoreFields(store);
  store.kvMetrics.totalKvPuts += 1;
  const kv = env?.GATEWAY_KV;
  if (kv && typeof kv.put === 'function') {
    await kv.put(key, text);
    return;
  }
  store.memoryKv.set(key, text);
}

async function kvDelete(store, env, key) {
  const kv = env?.GATEWAY_KV;
  if (kv && typeof kv.delete === 'function') {
    try { await kv.delete(key); } catch {}
  }
  store.memoryKv.delete(key);
}

function ensureStoreFields(store) {
  if (!store.pendingWrites) store.pendingWrites = new Map();
  if (!store.lastKvWriteAt) store.lastKvWriteAt = new Map();
  if (!store.kvMetrics) store.kvMetrics = { totalKvPuts: 0, coalescedWrites: 0 };
  return store;
}

function cancelPendingTimers(store) {
  if (!store) return;
  if (store.runtimeTimer) {
    clearTimeout(store.runtimeTimer);
    store.runtimeTimer = null;
  }
  if (store.pendingWrites instanceof Map) {
    for (const entry of store.pendingWrites.values()) {
      if (entry?.timer) clearTimeout(entry.timer);
    }
    store.pendingWrites.clear();
  }
  store.runtimeDirty = false;
}

export async function getStore(env) {
  if (!stores.has(env)) stores.set(env, null);
  const existing = stores.get(env);
  if (existing) {
    if (existing.loadPromise) await existing.loadPromise;
    return ensureStoreFields(existing);
  }
  const store = ensureStoreFields({
    state: emptyState(),
    keyOverrides: {},
    memoryKv: new Map(),
    runtimeDirty: false,
    lastRuntimeSave: 0,
    runtimeTimer: null,
    loadPromise: null
  });
  stores.set(env, store);
  store.loadPromise = (async () => {
    const saved = await kvGet(store, env, STATE_KEY);
    store.state = normalizeState(saved);
    const savedKeys = await kvGet(store, env, KEYS_KEY);
    store.keyOverrides = savedKeys && typeof savedKeys === 'object' && !Array.isArray(savedKeys) ? savedKeys : {};
    store.loadPromise = null;
  })();
  await store.loadPromise;
  return store;
}

export function resetStoreCache(env) {
  const existing = stores.get(env);
  if (existing) cancelPendingTimers(existing);
  stores.delete(env);
}

/**
 * Coalesce rapid KV writes per key so routing/runtime updates stay below
 * Cloudflare KV's 1,000 writes/day Free cap and 1 write/sec-per-key limit.
 */
export async function debouncedKvPut(env, key, value, {
  immediate = false,
  debounceMs = DEFAULT_KV_DEBOUNCE_MS,
  minIntervalMs = DEFAULT_KV_MIN_INTERVAL_MS
} = {}) {
  const store = await getStore(env);
  ensureStoreFields(store);
  const now = Date.now();
  const prevEntry = store.pendingWrites.get(key);
  const lastWrite = store.lastKvWriteAt.get(key) || 0;

  if (immediate || now - lastWrite >= minIntervalMs) {
    if (prevEntry?.timer) clearTimeout(prevEntry.timer);
    if (prevEntry) store.pendingWrites.delete(key);
    store.lastKvWriteAt.set(key, now);
    if (key === STATE_KEY) {
      store.lastRuntimeSave = now;
      store.runtimeDirty = false;
      store.runtimeTimer = null;
    }
    await kvPut(store, env, key, value);
    return { written: true, debounced: false, key };
  }

  if (prevEntry) {
    store.kvMetrics.coalescedWrites += 1;
    prevEntry.value = value;
  } else {
    const entry = { value, timer: null };
    store.pendingWrites.set(key, entry);
    if (typeof setTimeout === 'function') {
      const delay = Math.max(10, Number(debounceMs) || DEFAULT_KV_DEBOUNCE_MS);
      entry.timer = setTimeout(() => {
        const current = store.pendingWrites.get(key);
        store.pendingWrites.delete(key);
        const flushedAt = Date.now();
        store.lastKvWriteAt.set(key, flushedAt);
        if (key === STATE_KEY) {
          store.runtimeTimer = null;
          store.runtimeDirty = false;
          store.lastRuntimeSave = flushedAt;
        }
        if (current) {
          kvPut(store, env, key, current.value).catch(() => {});
        }
      }, delay);
      if (typeof entry.timer.unref === 'function') entry.timer.unref();
      if (key === STATE_KEY) store.runtimeTimer = entry.timer;
    }
  }

  if (key === STATE_KEY) store.runtimeDirty = true;
  return { written: false, debounced: true, key };
}

export async function flushDebouncedKvWrites(env, key = null) {
  const store = await getStore(env);
  ensureStoreFields(store);
  const targets = key
    ? (store.pendingWrites.has(key) ? [[key, store.pendingWrites.get(key)]] : [])
    : [...store.pendingWrites.entries()];
  let flushedCount = 0;

  for (const [k, entry] of targets) {
    if (entry?.timer) clearTimeout(entry.timer);
    store.pendingWrites.delete(k);
    const now = Date.now();
    store.lastKvWriteAt.set(k, now);
    if (k === STATE_KEY) {
      store.runtimeTimer = null;
      store.runtimeDirty = false;
      store.lastRuntimeSave = now;
    }
    await kvPut(store, env, k, entry.value);
    flushedCount += 1;
  }
  return { flushedCount };
}

export async function getKvWriteMetrics(env) {
  const store = await getStore(env);
  ensureStoreFields(store);
  return {
    pendingKeys: [...store.pendingWrites.keys()],
    totalKvPuts: store.kvMetrics.totalKvPuts,
    coalescedWrites: store.kvMetrics.coalescedWrites
  };
}

export async function saveState(env, {
  immediate = true,
  debounceMs = DEFAULT_KV_DEBOUNCE_MS,
  minIntervalMs = DEFAULT_KV_MIN_INTERVAL_MS
} = {}) {
  const store = await getStore(env);
  store.state.updatedAt = new Date().toISOString();
  await debouncedKvPut(env, STATE_KEY, store.state, { immediate, debounceMs, minIntervalMs });
  await offloadToD1(env, 'onStateSaved', store.state);
  return store.state;
}

export async function saveKeyOverrides(env) {
  const store = await getStore(env);
  if (Object.keys(store.keyOverrides).length === 0) {
    await kvDelete(store, env, KEYS_KEY);
  } else {
    await kvPut(store, env, KEYS_KEY, store.keyOverrides);
  }
  await offloadToD1(env, 'onKeysSaved', store.keyOverrides);
}

export async function clearPersistentState(env) {
  const store = await getStore(env);
  cancelPendingTimers(store);
  await kvDelete(store, env, STATE_KEY);
  await kvDelete(store, env, KEYS_KEY);
  store.state = emptyState();
  store.keyOverrides = {};
  await offloadToD1(env, 'onStateCleared');
}
