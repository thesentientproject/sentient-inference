/**
 * Persistent state snapshot + key overlay.
 *
 * Mutable state lives under one KV key (`sentient:v1:state`). Dashboard key
 * overrides live under `sentient:v1:keys` because cloud Worker env is immutable.
 * Values never leak through API responses; callers mask before returning.
 */

export const STATE_KEY = 'sentient:v1:state';
export const KEYS_KEY = 'sentient:v1:keys';

const stores = new WeakMap();

export function emptyState() {
  return {
    version: 1,
    overrides: {
      providers: {},
      groups: {},
      routing: {},
      catalog: {}
    },
    customProviders: {},
    catalog: {},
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
      catalog: { ...(raw.overrides?.catalog || {}) }
    },
    customProviders: { ...(raw.customProviders || {}) },
    catalog: { ...(raw.catalog || {}) },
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

export async function getStore(env) {
  if (!stores.has(env)) stores.set(env, null);
  const existing = stores.get(env);
  if (existing) {
    if (existing.loadPromise) await existing.loadPromise;
    return existing;
  }
  const store = {
    state: emptyState(),
    keyOverrides: {},
    memoryKv: new Map(),
    runtimeDirty: false,
    lastRuntimeSave: 0,
    runtimeTimer: null,
    loadPromise: null
  };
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
  stores.delete(env);
}

export async function saveState(env, { immediate = true } = {}) {
  const store = await getStore(env);
  store.state.updatedAt = new Date().toISOString();
  if (immediate) {
    await kvPut(store, env, STATE_KEY, store.state);
    return store.state;
  }
  const now = Date.now();
  if (now - store.lastRuntimeSave >= 10000) {
    store.lastRuntimeSave = now;
    store.runtimeDirty = false;
    await kvPut(store, env, STATE_KEY, store.state);
  } else {
    store.runtimeDirty = true;
    if (!store.runtimeTimer && typeof setTimeout === 'function') {
      store.runtimeTimer = setTimeout(() => {
        store.runtimeTimer = null;
        store.runtimeDirty = false;
        store.lastRuntimeSave = Date.now();
        kvPut(store, env, STATE_KEY, store.state).catch(() => {});
      }, 1500);
      if (typeof store.runtimeTimer.unref === 'function') store.runtimeTimer.unref();
    }
  }
  return store.state;
}

export async function saveKeyOverrides(env) {
  const store = await getStore(env);
  if (Object.keys(store.keyOverrides).length === 0) {
    await kvDelete(store, env, KEYS_KEY);
  } else {
    await kvPut(store, env, KEYS_KEY, store.keyOverrides);
  }
}

export async function clearPersistentState(env) {
  const store = await getStore(env);
  await kvDelete(store, env, STATE_KEY);
  await kvDelete(store, env, KEYS_KEY);
  store.state = emptyState();
  store.keyOverrides = {};
}
