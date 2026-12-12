/**
 * Verified near-duplicate cache index.
 *
 * The gateway's "semantic cache" historically hashed the exact normalized
 * prompt, so it only ever served byte-identical rephrasings-that-aren't.
 * This index adds true near-duplicate reuse on top of that exact layer,
 * with the safety model the recent literature demands:
 *
 * - Synchronous gray-zone abstention (Synchronous Verified Semantic
 *   Caching, arXiv:2611.40702): similarity in the gray zone is NOT served;
 *   the request falls through to a real model call. Only very high
 *   containment+Jaccard pairs (added filler words, punctuation/word-order
 *   noise on a substantive question) are reused.
 * - Single-turn only (Multi-Turn Semantic Caching, arXiv:2611.01077):
 *   embedding/token similarity of conversational history predicts reuse
 *   acceptance poorly (AUC 0.62-0.74), so multi-turn payloads never enter.
 * - LFU eviction (arXiv:2608.20280): at tight capacity least-frequently-used
 *   entries are dropped first; insert-on-miss only.
 * - Deterministic requests only (temperature <= 0.3), mirroring GPTCache
 *   (github.com/zilliztech/GPTCache) deployment practice.
 *
 * Pure logic, no imports: the worker owns storage (Cache API) and passes
 * cache keys in/out. Entries expire with the underlying 300s cache TTL.
 */

const CACHE_STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in',
  'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'were',
  'what', 'when', 'where', 'which', 'who', 'will', 'with', 'you', 'your',
  'please', 'thanks', 'thank', 'just', 'like', 'make', 'need', 'want', 'tell', 'me'
]);

export const NEAR_DUP_ENTRY_TTL_MS = 300_000;
const MIN_CONTENT_TOKENS = 6;
const MAX_USER_CHARS = 2000;
const MIN_USER_CHARS = 20;

function contentTextOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(p => (typeof p === 'string' ? p : p?.text || '')).join(' ');
  }
  return '';
}

export function cacheContentTokens(text) {
  const toks = String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9_.\-]{1,}/g) || [];
  return toks.filter(t => t.length > 2 && !CACHE_STOP_WORDS.has(t));
}

function normalizedText(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Returns a signature when the payload is eligible for near-duplicate reuse,
// else null. Eligibility is deliberately narrow: one user turn, optional
// system prompt, no tool traffic, substantive prompt length, low temperature.
export function buildCacheSignature({ messages, model, temperature, responseFormat } = {}) {
  const temp = temperature === undefined || temperature === null ? 0.7 : Number(temperature);
  if (!Number.isFinite(temp) || temp > 0.3) return null;
  if (!Array.isArray(messages) || !messages.length || messages.length > 3) return null;

  let userText = '';
  let userCount = 0;
  const systemParts = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') return null;
    if (m.role === 'tool' || m.role === 'function' || Array.isArray(m.tool_calls)) return null;
    if (m.role === 'user') {
      userCount++;
      userText = contentTextOf(m.content);
    } else if (m.role === 'system' || m.role === 'developer') {
      systemParts.push(normalizedText(contentTextOf(m.content)));
    } else {
      return null;
    }
  }
  if (userCount !== 1) return null;
  const trimmed = userText.trim();
  if (trimmed.length < MIN_USER_CHARS || trimmed.length > MAX_USER_CHARS) return null;

  const tokens = new Set(cacheContentTokens(trimmed));
  if (tokens.size < MIN_CONTENT_TOKENS) return null;

  return {
    modelSig: String(model || 'auto').toLowerCase(),
    systemSig: systemParts.join('|'),
    rfSig: responseFormat ? JSON.stringify(responseFormat) : '',
    tokens,
    tokenCount: tokens.size,
    at: Date.now()
  };
}

function tokenSimilarities(a, b) {
  let inter = 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const t of small) if (big.has(t)) inter++;
  const union = a.size + b.size - inter;
  return {
    jaccard: union ? inter / union : 0,
    containment: small.size ? inter / small.size : 0
  };
}

export function createNearDupIndex({
  capacity = 200,
  serveJaccard = 0.8,
  serveContainment = 0.9,
  abstainJaccard = 0.6,
  abstainContainment = 0.75,
  ttlMs = NEAR_DUP_ENTRY_TTL_MS
} = {}) {
  const cap = Math.max(10, Math.floor(Number(capacity) || 200));
  const entries = new Map(); // cacheKey -> { cacheKey, sig, hits, at }
  const stats = { served: 0, abstains: 0, misses: 0, inserts: 0, evictions: 0 };

  const pruneExpired = (now) => {
    for (const [k, e] of entries) {
      if (now - e.at > ttlMs) entries.delete(k);
    }
  };

  const evictLfu = () => {
    while (entries.size > cap) {
      let victimKey = null;
      let victim = null;
      for (const [k, e] of entries) {
        if (!victim || e.hits < victim.hits || (e.hits === victim.hits && e.at < victim.at)) {
          victim = e;
          victimKey = k;
        }
      }
      if (!victimKey) break;
      entries.delete(victimKey);
      stats.evictions++;
    }
  };

  return {
    add(sig, cacheKey) {
      if (!sig || !cacheKey || !(sig.tokens instanceof Set)) return false;
      const now = Date.now();
      const existing = entries.get(cacheKey);
      if (existing) {
        existing.sig = sig;
        existing.at = now;
        return true;
      }
      entries.set(cacheKey, { cacheKey, sig, hits: 0, at: now });
      stats.inserts++;
      pruneExpired(now);
      evictLfu();
      return true;
    },

    // decision: 'serve' (reuse allowed), 'abstain' (gray zone — regenerate),
    // or 'miss'. Abstentions are counted so operators can see how often the
    // gray-zone guard fires instead of silently serving.
    lookup(sig) {
      if (!sig || !(sig.tokens instanceof Set)) { stats.misses++; return { decision: 'miss' }; }
      pruneExpired(Date.now());
      let best = null;
      for (const e of entries.values()) {
        if (e.sig.modelSig !== sig.modelSig || e.sig.systemSig !== sig.systemSig || e.sig.rfSig !== sig.rfSig) continue;
        const sim = tokenSimilarities(sig.tokens, e.sig.tokens);
        if (!best || sim.jaccard > best.jaccard || (sim.jaccard === best.jaccard && sim.containment > best.containment)) {
          best = { entry: e, ...sim };
        }
      }
      if (!best) { stats.misses++; return { decision: 'miss' }; }
      if (best.jaccard >= serveJaccard && best.containment >= serveContainment) {
        best.entry.hits++;
        stats.served++;
        return { decision: 'serve', cacheKey: best.entry.cacheKey, similarity: best.jaccard, containment: best.containment };
      }
      if (best.jaccard >= abstainJaccard || best.containment >= abstainContainment) {
        stats.abstains++;
        return { decision: 'abstain', cacheKey: best.entry.cacheKey, similarity: best.jaccard, containment: best.containment };
      }
      stats.misses++;
      return { decision: 'miss', similarity: best.jaccard, containment: best.containment };
    },

    stats() {
      pruneExpired(Date.now());
      return { ...stats, entries: entries.size, capacity: cap, ttlMs };
    },

    // Serializable snapshot for KV persistence across isolates.
    snapshot() {
      pruneExpired(Date.now());
      const obj = {};
      for (const [k, e] of entries) {
        obj[k] = {
          modelSig: e.sig.modelSig,
          systemSig: e.sig.systemSig,
          rfSig: e.sig.rfSig,
          tokens: [...e.sig.tokens],
          hits: e.hits,
          at: e.at
        };
      }
      return obj;
    },

    restore(obj) {
      if (!obj || typeof obj !== 'object') return 0;
      const now = Date.now();
      let n = 0;
      for (const [k, v] of Object.entries(obj)) {
        if (!v || !Array.isArray(v.tokens) || !v.tokens.length) continue;
        if (Number(v.at) && now - Number(v.at) > ttlMs) continue;
        entries.set(k, {
          cacheKey: k,
          sig: {
            modelSig: String(v.modelSig || ''),
            systemSig: String(v.systemSig || ''),
            rfSig: String(v.rfSig || ''),
            tokens: new Set(v.tokens.map(String)),
            tokenCount: v.tokens.length,
            at: Number(v.at) || now
          },
          hits: Number(v.hits) || 0,
          at: Number(v.at) || now
        });
        n++;
      }
      if (n) evictLfu();
      return n;
    },

    clear() {
      const n = entries.size;
      entries.clear();
      return n;
    }
  };
}

// Isolate-local singleton used by the worker handler.
export const nearDupIndex = createNearDupIndex();
