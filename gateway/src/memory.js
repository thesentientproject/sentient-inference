/**
 * Persistent memory (v2) — structured, AI-managed, per-scope, KV-backed.
 * Stores: core (permanent), semantic, episodic, open_loops, self_model.
 * Backward compatible with v1 markdown blob (memory:v1:<scope>).
 *
 * Encryption at rest (AES-256-GCM): when MEMORY_ENCRYPTION_KEY is set,
 * memory records are encrypted before KV write and decrypted on read.
 * Plaintext legacy records are auto-migrated on next write.
 */

export const MEMORY_KV_PREFIX = 'memory:v2:';
export const MEMORY_V1_PREFIX = 'memory:v1:';
export const MEMORY_MAX_CHARS = 100_000;
export const MEMORY_INJECT_MAX_CHARS = 16_000;
const MEMORY_CACHE_TTL_MS = 60_000;
const ENC_PREFIX = 'enc:v1:';

const memCache = new Map(); // scope -> { store, expiresAt }
const keyCache = new Map(); // keyMaterial -> CryptoKey

export function nowIso() { return new Date().toISOString(); }
export function clamp01(v, d = 0.5) {
  const n = Number(v);
  if (!Number.isFinite(n)) return d;
  return Math.max(0, Math.min(1, n));
}
export function newMemoryId(prefix = 'mem') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeMemoryScope(scope) {
  const s = String(scope || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_:-]{0,80}$/.test(s)) return null;
  return s;
}

export function emptyMemoryStore() {
  return { version: 2, core: [], semantic: [], episodic: [], open_loops: [], self_model: [], meta: { created_at: nowIso(), updated_at: nowIso() } };
}

function normalizeItem(m, type) {
  if (!m || typeof m !== 'object') return null;
  const content = String(m.content || '').trim();
  if (!content) return null;
  const permanent = Boolean(m.permanent) || type === 'core' && Boolean(m.permanent);
  return {
    id: String(m.id || newMemoryId(type)),
    type,
    content: content.slice(0, 300),
    created_at: m.created_at || nowIso(),
    last_seen_at: m.last_seen_at || m.created_at || nowIso(),
    last_reinforced_at: m.last_reinforced_at || m.created_at || nowIso(),
    importance: clamp01(m.importance, 0.5),
    salience: clamp01(m.salience, 0.4),
    confidence: clamp01(m.confidence, 0.7),
    reinforcements: Math.max(1, Number(m.reinforcements || 1)),
    decay_lambda: permanent ? 0 : (typeof m.decay_lambda === 'number' ? m.decay_lambda : (type === 'episodic' ? 0.03 : 0.008)),
    permanent,
    status: m.status || 'active',
    source: m.source || 'ai',
    evidence: String(m.evidence || '').slice(0, 160)
  };
}

function normalizeStore(raw) {
  const base = emptyMemoryStore();
  if (!raw || typeof raw !== 'object') return base;
  if (typeof raw.content === 'string' && !Array.isArray(raw.core)) {
    // v1 markdown blob migration
    const content = raw.content.trim();
    if (content) {
      base.semantic.push(normalizeItem({ content: content.slice(0, 300), importance: 0.7, confidence: 0.8, source: 'v1_migration', permanent: false }, 'semantic'));
      base.meta.migrated_from_v1 = true;
      base.meta.v1_updated_at = raw.updatedAt || null;
    }
    return base;
  }
  for (const type of ['core', 'semantic', 'episodic', 'open_loops', 'self_model']) {
    const arr = Array.isArray(raw[type]) ? raw[type] : [];
    base[type] = arr.map(m => normalizeItem(m, type === 'open_loops' ? 'open_loop' : type === 'self_model' ? 'self_model' : type)).filter(Boolean);
  }
  base.meta = { ...base.meta, ...(raw.meta || {}), updated_at: raw.meta?.updated_at || raw.updatedAt || base.meta.updated_at };
  return base;
}

function b64encode(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary);
}
function b64decode(str) {
  const bin = atob(String(str || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getEncKey(env) {
  const material = String(env?.MEMORY_ENCRYPTION_KEY || '').trim();
  if (!material) return null;
  if (keyCache.has(material)) return keyCache.get(material);
  // derive a 256-bit key from the secret using SHA-256
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  keyCache.set(material, key);
  return key;
}

async function encryptJson(env, obj, aad = '') {
  const key = await getEncKey(env);
  const plain = JSON.stringify(obj);
  if (!key) return { value: plain, encrypted: false };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(plain);
  const params = { name: 'AES-GCM', iv };
  if (aad) params.additionalData = new TextEncoder().encode(aad);
  const ct = await crypto.subtle.encrypt(params, key, data);
  return { value: ENC_PREFIX + b64encode(iv) + '.' + b64encode(new Uint8Array(ct)), encrypted: true };
}

async function decryptJson(env, value, aad = '') {
  if (typeof value !== 'string') return value;
  if (!value.startsWith(ENC_PREFIX)) {
    try { return JSON.parse(value); } catch { return null; }
  }
  const key = await getEncKey(env);
  if (!key) throw new Error('MEMORY_ENCRYPTION_KEY is required to decrypt memory');
  const payload = value.slice(ENC_PREFIX.length);
  const dot = payload.indexOf('.');
  if (dot < 0) throw new Error('Invalid encrypted memory format');
  const iv = b64decode(payload.slice(0, dot));
  const ct = b64decode(payload.slice(dot + 1));
  const params = { name: 'AES-GCM', iv };
  if (aad) params.additionalData = new TextEncoder().encode(aad);
  const pt = await crypto.subtle.decrypt(params, key, ct);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(pt)));
}

async function kvGetMemoryRecord(env, key, aad = '') {
  if (!env?.GATEWAY_KV) return null;
  try {
    const raw = await env.GATEWAY_KV.get(key, 'text');
    if (!raw) return null;
    return await decryptJson(env, raw, aad);
  } catch {
    // legacy plain JSON stored via put(...,'json') can be read as text too
    try {
      const obj = await env.GATEWAY_KV.get(key, 'json');
      return obj || null;
    } catch { return null; }
  }
}

export async function getEncryptedKV(env, key, aad = '') {
  return await kvGetMemoryRecord(env, key, aad);
}
export async function putEncryptedKV(env, key, obj, aad = '') {
  if (!env?.GATEWAY_KV) return;
  const enc = await encryptJson(env, obj, aad);
  await env.GATEWAY_KV.put(key, enc.value);
}

export function validateMemoryContent(content) {
  if (typeof content !== 'string') return { ok: false, error: 'content must be a string' };
  if (content.length > MEMORY_MAX_CHARS) return { ok: false, error: `content exceeds ${MEMORY_MAX_CHARS} chars` };
  return { ok: true };
}

export async function getMemoryStore(env, scope) {
  const s = normalizeMemoryScope(scope);
  if (!s) return emptyMemoryStore();
  const now = Date.now();
  const cached = memCache.get(s);
  if (cached && cached.expiresAt > now) return cached.store;
  let record = null;
  record = await kvGetMemoryRecord(env, MEMORY_KV_PREFIX + s, `memory:${s}`);
  if (!record) {
    record = await kvGetMemoryRecord(env, MEMORY_V1_PREFIX + s, `memory:${s}`);
  }
  const store = normalizeStore(record);
  // auto-migrate plaintext/legacy to encrypted on next read when key is configured
  if (record && env?.GATEWAY_KV && env?.MEMORY_ENCRYPTION_KEY) {
    try {
      const raw = await env.GATEWAY_KV.get(MEMORY_KV_PREFIX + s, 'text');
      if (raw && !raw.startsWith(ENC_PREFIX)) {
        const enc = await encryptJson(env, store, `memory:${s}`);
        await env.GATEWAY_KV.put(MEMORY_KV_PREFIX + s, enc.value);
      }
    } catch {}
  }
  memCache.set(s, { store, expiresAt: now + MEMORY_CACHE_TTL_MS });
  return store;
}

export async function setMemoryStore(env, scope, store) {
  const s = normalizeMemoryScope(scope);
  if (!s) throw new Error('Invalid memory scope');
  const normalized = normalizeStore(store);
  normalized.meta.updated_at = nowIso();
  if (env?.GATEWAY_KV) {
    const enc = await encryptJson(env, normalized, `memory:${s}`);
    await env.GATEWAY_KV.put(MEMORY_KV_PREFIX + s, enc.value);
  }
  memCache.set(s, { store: normalized, expiresAt: Date.now() + MEMORY_CACHE_TTL_MS });
  return normalized;
}

// Backward-compatible text view
export function renderMemoryText(store) {
  const s = normalizeStore(store);
  const lines = [];
  const section = (title, items) => {
    if (!items?.length) return;
    lines.push(`## ${title}`);
    for (const m of items.slice(-40)) {
      const tag = m.permanent ? ' [permanent]' : '';
      lines.push(`- (${m.id})${tag} ${m.content}`);
    }
    lines.push('');
  };
  section('Core (permanent)', s.core);
  section('Semantic (durable)', s.semantic);
  section('Open loops', (s.open_loops || []).filter(m => m.status !== 'resolved'));
  section('Self model (grown)', s.self_model);
  section('Episodic (recent)', (s.episodic || []).slice(-20));
  return lines.join('\n').trim();
}

export function renderMemoryForPrompt(store, maxChars = MEMORY_INJECT_MAX_CHARS) {
  const s = normalizeStore(store);
  const pick = (arr, n) => (arr || []).filter(m => m && m.status !== 'resolved' && m.content).slice(-n);
  const lines = [];
  lines.push('## Core (permanent)');
  for (const m of pick(s.core, 20)) lines.push(`- ${m.content}`);
  lines.push('## Self model (earned)');
  for (const m of pick(s.self_model, 10)) lines.push(`- ${m.content}`);
  lines.push('## Durable facts/preferences');
  for (const m of pick(s.semantic, 20)) lines.push(`- ${m.content}`);
  lines.push('## Open loops');
  for (const m of pick(s.open_loops, 8)) lines.push(`- ${m.content}`);
  lines.push('## Recent episodes');
  for (const m of pick(s.episodic, 10)) lines.push(`- ${m.content}`);
  let out = lines.join('\n');
  if (out.length > maxChars) out = out.slice(0, maxChars);
  return out.trim();
}

export function buildMemorySystemMessage(storeOrText, scope) {
  const text = typeof storeOrText === 'string' ? storeOrText : renderMemoryForPrompt(storeOrText);
  if (!String(text || '').trim()) return null;
  return {
    role: 'system',
    content:
      `[Companion memory: ${scope}]\n` +
      'This is persistent memory managed by the system. Core items are permanent. ' +
      'Never invent memories. Use them naturally. If memory conflicts with the user now, prefer the user and update memory.\n\n' +
      text
  };
}

export function injectMemoryMessage(messages, scope, storeOrText) {
  const msgs = Array.isArray(messages) ? messages : [];
  const msg = buildMemorySystemMessage(storeOrText, scope);
  if (!msg) return { messages: msgs, injected: false };
  const next = [...msgs];
  let idx = next.findIndex(m => m?.role !== 'system' && m?.role !== 'developer');
  if (idx === -1) idx = next.length;
  next.splice(idx, 0, msg);
  return { messages: next, injected: true };
}

// Legacy compat API used by worker/admin endpoints
export async function getMemory(env, scope) {
  const s = normalizeMemoryScope(scope);
  if (!s) return null;
  const store = await getMemoryStore(env, s);
  return { scope: s, content: renderMemoryText(store), updatedAt: store?.meta?.updated_at || null, store };
}

export async function setMemory(env, scope, content) {
  const s = normalizeMemoryScope(scope);
  if (!s) throw new Error('Invalid memory scope');
  const check = validateMemoryContent(content);
  if (!check.ok) throw new Error(check.error);
  // manual set writes into semantic note (does not wipe core/permanent)
  const store = await getMemoryStore(env, s);
  const text = String(content || '').trim();
  store.semantic = store.semantic || [];
  // Replace/insert a manual note
  const manualId = 'manual_note';
  const existing = store.semantic.find(m => m.id === manualId);
  if (existing) {
    existing.content = text.slice(0, 1000);
    existing.last_seen_at = nowIso();
    existing.permanent = false;
    existing.source = 'manual';
  } else if (text) {
    store.semantic.push({ id: manualId, type: 'semantic', content: text.slice(0, 1000), created_at: nowIso(), last_seen_at: nowIso(), last_reinforced_at: nowIso(), importance: 0.8, salience: 0.5, confidence: 1, reinforcements: 1, decay_lambda: 0.005, permanent: false, status: 'active', source: 'manual', evidence: 'admin_set' });
  }
  const saved = await setMemoryStore(env, s, store);
  return { scope: s, content: renderMemoryText(saved), updatedAt: saved.meta.updated_at };
}

export async function deleteMemory(env, scope) {
  const s = normalizeMemoryScope(scope);
  if (!s) return false;
  memCache.delete(s);
  if (env?.GATEWAY_KV) {
    try { await env.GATEWAY_KV.delete(MEMORY_KV_PREFIX + s); } catch {}
    try { await env.GATEWAY_KV.delete(MEMORY_V1_PREFIX + s); } catch {}
  }
  return true;
}

export function clearMemoryCache() { memCache.clear(); keyCache.clear(); }

