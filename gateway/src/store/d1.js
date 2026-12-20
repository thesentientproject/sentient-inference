/**
 * Clean D1 repository helpers (Phase 2 foundation).
 * Migrates high-write mutable state off KV (1k writes/day cap) onto `env.SOUL_DB`.
 * No module-level mutable request state.
 */
import { logError } from '../core/log.js';

export function hasD1(env) {
  return Boolean(env?.SOUL_DB && typeof env.SOUL_DB.prepare === 'function');
}

export async function insertGatewayLog(env, item) {
  if (!hasD1(env) || !item) return false;
  try {
    await env.SOUL_DB.prepare(
      `INSERT OR REPLACE INTO gw_logs
       (id, ts, level, source, grp, provider, model, status, latency_ms, message, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      String(item.id),
      String(item.ts || new Date().toISOString()),
      String(item.level || 'info'),
      String(item.source || 'edge'),
      item.group ?? null,
      item.provider ?? null,
      item.model ?? null,
      item.status ?? null,
      item.latencyMs ?? null,
      String(item.message || '').slice(0, 240),
      item.detail ? String(item.detail).slice(0, 400) : null
    ).run();
    return true;
  } catch (err) {
    logError('d1', 'insert_log_failed', err);
    return false;
  }
}

export async function queryRecentLogs(env, { level = null, source = null, limit = 50 } = {}) {
  if (!hasD1(env)) return [];
  const clauses = [];
  const args = [];
  if (level && level !== 'all') { clauses.push('level = ?'); args.push(level); }
  if (source && source !== 'all') { clauses.push('source = ?'); args.push(source); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const capped = Math.max(1, Math.min(200, Number(limit) || 50));
  const res = await env.SOUL_DB.prepare(
    `SELECT id, ts, level, source, grp AS "group", provider, model, status, latency_ms AS latencyMs, message, detail
     FROM gw_logs ${where} ORDER BY ts DESC LIMIT ?`
  ).bind(...args, capped).all();
  return res?.results || [];
}

/**
 * Atomic per-token RPM counter in D1 (consistent across all Cloudflare isolates).
 */
export async function checkD1RateLimit(env, bucketKey, limitPerMin = 60, nowMs = Date.now()) {
  if (!hasD1(env) || limitPerMin <= 0) return { ok: true, remaining: limitPerMin };
  const windowStart = Math.floor(nowMs / 60_000) * 60_000;
  try {
    await env.SOUL_DB.prepare(
      `INSERT INTO gw_rate_buckets (bucket_key, window_start, count)
       VALUES (?, ?, 1)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END,
         window_start = excluded.window_start`
    ).bind(bucketKey, windowStart).run();
    const row = await env.SOUL_DB.prepare(
      'SELECT count FROM gw_rate_buckets WHERE bucket_key = ?'
    ).bind(bucketKey).first();
    const count = Number(row?.count || 1);
    return { ok: count <= limitPerMin, count, remaining: Math.max(0, limitPerMin - count) };
  } catch (err) {
    logError('d1', 'rate_limit_failed', err, { bucketKey });
    return { ok: true, degraded: true };
  }
}

/**
 * Retain only the newest `keepCount` logs in D1 to keep storage tidy.
 */
export async function pruneOldLogs(env, keepCount = 2000) {
  if (!hasD1(env)) return 0;
  try {
    const res = await env.SOUL_DB.prepare(
      `DELETE FROM gw_logs WHERE id NOT IN (
         SELECT id FROM gw_logs ORDER BY ts DESC LIMIT ?
       )`
    ).bind(Math.max(100, Number(keepCount) || 2000)).run();
    return Number(res?.meta?.changes || 0);
  } catch (err) {
    logError('d1', 'prune_logs_failed', err);
    return 0;
  }
}
