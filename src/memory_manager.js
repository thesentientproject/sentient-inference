/**
 * Autonomous memory manager (v2).
 * AI decides what to remember, where to store it, and what becomes permanent.
 * Deterministic guardrails enforce safety: permanent items never auto-pruned,
 * no invented memories, dedupe/size caps, decay for non-permanent.
 */
import { routeChatCompletion } from './router.js';
import {
  getMemoryStore,
  setMemoryStore,
  normalizeMemoryScope,
  emptyMemoryStore,
  newMemoryId,
  nowIso,
  clamp01,
  getEncryptedKV,
  putEncryptedKV
} from './memory.js';

const SCOPE_INDEX_KEY = 'memory_scopes:v1';

async function noteMemoryScope(env, scope) {
  if (!env?.GATEWAY_KV || !scope) return;
  try {
    const raw = await getEncryptedKV(env, SCOPE_INDEX_KEY, 'memory_scopes');
    const arr = Array.isArray(raw) ? raw : [];
    if (!arr.includes(scope)) {
      arr.push(scope);
      const trimmed = arr.slice(-200);
      await putEncryptedKV(env, SCOPE_INDEX_KEY, trimmed, 'memory_scopes');
    } else if (env?.MEMORY_ENCRYPTION_KEY) {
      // migrate plaintext index to encrypted opportunistically
      const existing = await env.GATEWAY_KV.get(SCOPE_INDEX_KEY, 'text');
      if (existing && !String(existing).startsWith('enc:v1:')) {
        await putEncryptedKV(env, SCOPE_INDEX_KEY, arr, 'memory_scopes');
      }
    }
  } catch {}
}

export async function listMemoryScopes(env) {
  if (!env?.GATEWAY_KV) return [];
  try {
    const raw = await getEncryptedKV(env, SCOPE_INDEX_KEY, 'memory_scopes');
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

const MAX_CORE = 60;
const MAX_SEMANTIC = 120;
const MAX_EPISODIC = 120;
const MAX_OPEN_LOOPS = 40;
const MAX_SELF_MODEL = 40;
const MAX_CONTENT = 280;

function cleanText(v, max = MAX_CONTENT) {
  return String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function norm(s) {
  return cleanText(s, 500).toLowerCase().replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function similar(a, b) {
  const aa = new Set(norm(a).split(' ').filter(w => w.length > 2));
  const bb = new Set(norm(b).split(' ').filter(w => w.length > 2));
  if (!aa.size || !bb.size) return 0;
  let inter = 0;
  for (const w of aa) if (bb.has(w)) inter++;
  return inter / Math.max(aa.size, bb.size);
}

function findDupe(list, content) {
  return list.find(item => item?.status !== 'deleted' && similar(item.content, content) >= 0.86);
}

function capList(list, max, { allowPermanent = true } = {}) {
  if (list.length <= max) return list;
  const permanent = list.filter(m => allowPermanent && m.permanent);
  const rest = list.filter(m => !(allowPermanent && m.permanent));
  rest.sort((a, b) => scoreMemory(b) - scoreMemory(a));
  return [...permanent, ...rest].slice(0, max);
}

function scoreMemory(m) {
  const imp = clamp01(m.importance ?? 0.5);
  const sal = clamp01(m.salience ?? 0.4);
  const conf = clamp01(m.confidence ?? 0.7);
  const reinf = Math.min(1, Math.log1p(Number(m.reinforcements || 0)) / Math.log(10));
  const days = Math.max(0, (Date.now() - Date.parse(m.last_seen_at || m.created_at || nowIso())) / 86400000);
  const recency = Math.exp(-days / 30);
  return 0.35 * imp + 0.2 * sal + 0.2 * reinf + 0.15 * recency + 0.1 * conf;
}

function retention(m) {
  if (m.permanent || m.type === 'core') return 1;
  const days = Math.max(0, (Date.now() - Date.parse(m.last_seen_at || m.created_at || nowIso())) / 86400000);
  const lambda = typeof m.decay_lambda === 'number' ? m.decay_lambda : (m.type === 'episodic' ? 0.03 : 0.008);
  return scoreMemory(m) * Math.exp(-lambda * days);
}

function shouldPromote(m) {
  return !m.permanent && Number(m.reinforcements || 0) >= 3 && clamp01(m.importance ?? 0) >= 0.82 && clamp01(m.confidence ?? 0) >= 0.8;
}

function sanitizeAction(a) {
  const op = String(a?.op || '').toLowerCase();
  if (!['add', 'update', 'resolve', 'delete', 'none'].includes(op)) return null;
  const type = ['core', 'semantic', 'episodic', 'open_loop', 'self_model'].includes(String(a?.type || '').toLowerCase())
    ? String(a.type).toLowerCase() : null;
  return {
    op,
    type,
    id: cleanText(a?.id, 80) || null,
    content: cleanText(a?.content, MAX_CONTENT),
    importance: clamp01(a?.importance, 0.5),
    salience: clamp01(a?.salience, 0.4),
    confidence: clamp01(a?.confidence, 0.7),
    permanent: Boolean(a?.permanent),
    reason: cleanText(a?.reason, 120)
  };
}

function applyActions(store, actions, { userAskedForget = false, explicitAlwaysRemember = false } = {}) {
  const now = nowIso();
  const changed = [];
  for (const raw of actions.slice(0, 12)) {
    const a = sanitizeAction(raw);
    if (!a || a.op === 'none') continue;

    if (a.op === 'resolve') {
      for (const listName of ['open_loops', 'semantic', 'episodic']) {
        const item = (store[listName] || []).find(m => m.id === a.id);
        if (item && !item.permanent) {
          item.status = 'resolved';
          item.last_seen_at = now;
          item.last_reinforced_at = now;
          changed.push(`resolved:${item.id}`);
        }
      }
      continue;
    }

    if (a.op === 'delete') {
      // only delete when explicit forget intent detected by guardrail caller
      if (!userAskedForget) continue;
      for (const listName of ['core', 'semantic', 'episodic', 'open_loops', 'self_model']) {
        const idx = (store[listName] || []).findIndex(m => m.id === a.id);
        if (idx >= 0) {
          const [removed] = store[listName].splice(idx, 1);
          changed.push(`deleted:${removed.id}`);
        }
      }
      continue;
    }

    if ((a.op === 'add' || a.op === 'update') && !a.content) continue;
    const type = a.type || 'episodic';
    const listName = type === 'core' ? 'core'
      : type === 'semantic' ? 'semantic'
      : type === 'open_loop' ? 'open_loops'
      : type === 'self_model' ? 'self_model'
      : 'episodic';
    const list = store[listName] || (store[listName] = []);

    if (a.op === 'update' && a.id) {
      const item = list.find(m => m.id === a.id);
      if (item) {
        if (item.permanent && !explicitAlwaysRemember && !userAskedForget) {
          // permanent core is stable; allow reinforcement/wording refresh but keep permanent
          item.last_seen_at = now;
          item.reinforcements = Number(item.reinforcements || 0) + 1;
        } else {
          item.content = a.content || item.content;
          item.last_seen_at = now;
          item.last_reinforced_at = now;
          item.reinforcements = Number(item.reinforcements || 0) + 1;
          item.importance = Math.max(clamp01(item.importance, 0.5), a.importance);
          item.confidence = Math.max(clamp01(item.confidence, 0.7), a.confidence);
        }
        changed.push(`updated:${item.id}`);
        continue;
      }
    }

    if (a.op === 'add' || (a.op === 'update' && !a.id)) {
      const dupe = findDupe(list, a.content);
      if (dupe) {
        dupe.last_seen_at = now;
        dupe.last_reinforced_at = now;
        dupe.reinforcements = Number(dupe.reinforcements || 0) + 1;
        dupe.importance = Math.max(clamp01(dupe.importance, 0.5), a.importance);
        dupe.salience = Math.max(clamp01(dupe.salience, 0.4), a.salience);
        dupe.confidence = Math.max(clamp01(dupe.confidence, 0.7), a.confidence);
        if ((a.permanent || explicitAlwaysRemember) && (type === 'core' || type === 'semantic' || type === 'open_loop' || type === 'self_model')) {
          dupe.permanent = true;
          dupe.decay_lambda = 0;
        }
        // promotion
        if (shouldPromote(dupe) && type !== 'episodic') {
          dupe.permanent = true;
          dupe.decay_lambda = 0;
          if (type !== 'core') {
            store.core = store.core || [];
            if (!findDupe(store.core, dupe.content)) {
              store.core.push({ ...dupe, id: newMemoryId('core'), type: 'core', permanent: true, decay_lambda: 0, created_at: dupe.created_at || now, last_seen_at: now });
            }
          }
        }
        changed.push(`reinforced:${dupe.id}`);
        continue;
      }

      const permanent = Boolean(a.permanent || explicitAlwaysRemember || type === 'core' && a.importance >= 0.9);
      const item = {
        id: newMemoryId(type),
        type,
        content: a.content,
        created_at: now,
        last_seen_at: now,
        last_reinforced_at: now,
        importance: a.importance,
        salience: a.salience,
        confidence: a.confidence,
        reinforcements: 1,
        decay_lambda: permanent ? 0 : (type === 'episodic' ? 0.03 : 0.008),
        permanent,
        status: 'active',
        source: 'ai',
        evidence: a.reason || ''
      };
      // guardrail: only meaningful things become permanent
      if (item.permanent && item.importance < 0.75 && !explicitAlwaysRemember) {
        item.permanent = false;
        item.decay_lambda = type === 'episodic' ? 0.03 : 0.008;
      }
      list.push(item);
      changed.push(`added:${item.id}`);
    }
  }

  // consolidation/decay pass
  store.episodic = (store.episodic || []).filter(m => m.permanent || retention(m) >= 0.12 || (Date.now() - Date.parse(m.created_at || now)) < 3 * 86400000);
  store.semantic = (store.semantic || []).filter(m => m.permanent || retention(m) >= 0.08);
  store.open_loops = (store.open_loops || []).filter(m => m.permanent || m.status === 'active' || retention(m) >= 0.10);
  store.self_model = (store.self_model || []).filter(m => m.permanent || retention(m) >= 0.10);

  // promote reinforced semantic/self_model to core
  for (const listName of ['semantic', 'self_model', 'open_loops']) {
    for (const m of (store[listName] || [])) {
      if (shouldPromote(m)) {
        m.permanent = true;
        m.decay_lambda = 0;
        if (!findDupe(store.core || [], m.content)) {
          store.core = store.core || [];
          store.core.push({ ...m, id: newMemoryId('core'), type: 'core', permanent: true, decay_lambda: 0, last_seen_at: now });
          changed.push(`promoted:${m.id}`);
        }
      }
    }
  }

  store.core = capList(store.core || [], MAX_CORE, { allowPermanent: true });
  store.semantic = capList(store.semantic || [], MAX_SEMANTIC, { allowPermanent: true });
  store.episodic = capList(store.episodic || [], MAX_EPISODIC, { allowPermanent: true });
  store.open_loops = capList(store.open_loops || [], MAX_OPEN_LOOPS, { allowPermanent: true });
  store.self_model = capList(store.self_model || [], MAX_SELF_MODEL, { allowPermanent: true });
  store.meta = store.meta || {};
  store.meta.updated_at = now;
  store.meta.last_change_count = changed.length;
  store.meta.last_user_chat_at = now;
  store.meta.last_assistant_chat_at = now;
  return { store, changed };
}

function detectExplicitAlwaysRemember(text) {
  return /\b(always remember|never forget|remember this forever|permanent memory|yaad rakhna hamesha|hamesha yaad)\b/i.test(String(text || ''));
}
function detectForgetIntent(text) {
  return /\b(forget this|delete this memory|don't remember|do not remember|bhool jao|yaad mat rakho)\b/i.test(String(text || ''));
}

function buildManagerPrompt(scope, store, userText, assistantText) {
  const compact = {
    core: (store.core || []).slice(-20).map(m => ({ id: m.id, content: m.content, permanent: true })),
    semantic: (store.semantic || []).slice(-20).map(m => ({ id: m.id, content: m.content, reinforcements: m.reinforcements || 1 })),
    open_loops: (store.open_loops || []).filter(m => m.status !== 'resolved').slice(-10).map(m => ({ id: m.id, content: m.content })),
    self_model: (store.self_model || []).slice(-10).map(m => ({ id: m.id, content: m.content }))
  };
  return [
    {
      role: 'system',
      content: `You are a memory manager for a personal AI companion. Decide what to store. Return ONLY JSON.
No fixed role/persona is assigned; the agent grows from memory.
Stores:
- core: permanent/lifetime (explicit "always remember", stable identity facts, long-term goals, safety boundaries, key commitments, repeatedly reinforced important patterns). permanent=true.
- semantic: durable but revisable preferences/facts/patterns.
- episodic: specific event/moment summary from this turn.
- open_loop: unfinished follow-up/commitment.
- self_model: learned behavior/style traits from evidence (e.g. "be direct when user is stressed").
Rules:
- Never invent memories; only use evidence from the conversation.
- Prefer no-op over low-signal storage.
- If user explicitly asks to always remember / never forget, store in core with permanent=true and importance>=0.9.
- If user asks to forget/delete a memory, emit delete with id when known.
- Use update when an existing memory is superseded; resolve when loop is done.
- Keep content short, factual, third-person.
- Max 4 actions.
JSON schema: {"actions":[{"op":"add|update|resolve|delete|none","type":"core|semantic|episodic|open_loop|self_model","id":"","content":"","importance":0-1,"salience":0-1,"confidence":0-1,"permanent":true|false,"reason":""}]}`
    },
    {
      role: 'user',
      content: `SCOPE: ${scope}\nCURRENT_MEMORY: ${JSON.stringify(compact)}\nUSER_MESSAGE: ${cleanText(userText, 1200)}\nASSISTANT_REPLY: ${cleanText(assistantText, 1200)}\nReturn JSON only.`
    }
  ];
}

export async function autoManageMemory({ env, ctx, scope, userText, assistantText }) {
  const s = normalizeMemoryScope(scope);
  if (!s) return { ok: false, error: 'Invalid scope' };
  const store = await getMemoryStore(env, s);
  const explicitAlwaysRemember = detectExplicitAlwaysRemember(userText);
  const userAskedForget = detectForgetIntent(userText);

  const messages = buildManagerPrompt(s, store, userText, assistantText);
  let actions = [];
  try {
    const result = await routeChatCompletion({
      env,
      ctx,
      payload: {
        model: 'auto',
        messages,
        temperature: 0.1,
        max_tokens: 500,
        response_format: { type: 'json_object' }
      },
      forcedGroup: 'fast',
      sessionKey: `mem:${s}`
    });
    if (result?.ok) {
      const content = result.json?.choices?.[0]?.message?.content || '{}';
      const parsed = JSON.parse(content);
      actions = Array.isArray(parsed?.actions) ? parsed.actions : [];
    }
  } catch {
    actions = [];
  }

  // Fallback heuristic when model gives nothing: store explicit-always-remember as core.
  if (!actions.length && explicitAlwaysRemember) {
    actions = [{ op: 'add', type: 'core', content: cleanText(userText, 220), importance: 0.95, salience: 0.9, confidence: 0.99, permanent: true, reason: 'explicit always remember' }];
  } else if (!actions.length) {
    // lightweight episodic breadcrumb for continuity (non-permanent)
    actions = [{ op: 'add', type: 'episodic', content: `User: ${cleanText(userText, 120)} | Assistant: ${cleanText(assistantText, 120)}`, importance: 0.35, salience: 0.3, confidence: 0.7, permanent: false, reason: 'turn summary' }];
  }

  const applied = applyActions(store, actions, { userAskedForget, explicitAlwaysRemember });
  await setMemoryStore(env, s, applied.store);
  await noteMemoryScope(env, s);
  return { ok: true, scope: s, changed: applied.changed, actions: actions.length };
}

export async function consolidateMemoryScope({ env, scope }) {
  const s = normalizeMemoryScope(scope);
  if (!s) return { ok: false, error: 'Invalid scope' };
  const store = await getMemoryStore(env, s);
  // deterministic consolidation only (no model call): decay/prune/promote handled in applyActions
  const applied = applyActions(store, [], {});
  await setMemoryStore(env, s, applied.store);
  return { ok: true, scope: s, changed: applied.changed };
}
