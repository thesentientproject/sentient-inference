/**
 * File-backed Cloudflare Workers KV shim for standalone Node.js, Docker,
 * Linux, macOS, Windows, and Raspberry Pi deployments.
 */
import fs from 'node:fs';
import path from 'node:path';

export function createLocalKV(dataDir) {
  const resolvedDir = path.resolve(dataDir);
  const storePath = path.join(resolvedDir, 'gateway-kv.json');
  const map = new Map();
  let writeTimer = null;

  if (fs.existsSync(storePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      const now = Date.now();
      for (const [k, entry] of Object.entries(parsed || {})) {
        if (entry && (!entry.expiresAt || entry.expiresAt > now)) {
          map.set(k, entry);
        }
      }
    } catch {}
  }

  function flushSync() {
    if (writeTimer) {
      clearTimeout(writeTimer);
      writeTimer = null;
    }
    fs.mkdirSync(resolvedDir, { recursive: true });
    const now = Date.now();
    const obj = {};
    for (const [k, v] of map.entries()) {
      if (!v.expiresAt || v.expiresAt > now) obj[k] = v;
    }
    const tmpPath = `${storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(obj), 'utf8');
    fs.renameSync(tmpPath, storePath);
  }

  function scheduleFlush() {
    if (writeTimer) return;
    writeTimer = setTimeout(() => {
      writeTimer = null;
      try { flushSync(); } catch {}
    }, 250);
    if (typeof writeTimer.unref === 'function') writeTimer.unref();
  }

  function getLiveEntry(key) {
    const entry = map.get(String(key));
    if (!entry) return null;
    if (entry.expiresAt && entry.expiresAt <= Date.now()) {
      map.delete(String(key));
      scheduleFlush();
      return null;
    }
    return entry;
  }

  return {
    async get(key, typeOrOpts) {
      const entry = getLiveEntry(key);
      if (!entry) return null;
      const type = typeof typeOrOpts === 'string' ? typeOrOpts : (typeOrOpts?.type || 'text');
      const val = String(entry.value ?? '');
      if (type === 'json') {
        try { return JSON.parse(val); } catch { return null; }
      }
      if (type === 'arrayBuffer') {
        const buf = Buffer.from(val, 'utf8');
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      }
      if (type === 'stream') {
        const bytes = new TextEncoder().encode(val);
        return new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          }
        });
      }
      return val;
    },

    async put(key, value, opts = {}) {
      let expiresAt = null;
      if (opts && typeof opts.expiration === 'number') {
        expiresAt = opts.expiration * 1000;
      } else if (opts && typeof opts.expirationTtl === 'number') {
        expiresAt = Date.now() + opts.expirationTtl * 1000;
      }
      const strVal = typeof value === 'string'
        ? value
        : value instanceof ArrayBuffer
          ? Buffer.from(value).toString('utf8')
          : ArrayBuffer.isView(value)
            ? Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('utf8')
            : JSON.stringify(value);
      map.set(String(key), {
        value: strVal,
        expiresAt,
        metadata: opts?.metadata || null
      });
      scheduleFlush();
    },

    async delete(key) {
      if (map.delete(String(key))) scheduleFlush();
    },

    async list(opts = {}) {
      const prefix = String(opts?.prefix || '');
      const limit = Math.max(1, Number(opts?.limit || 1000));
      const now = Date.now();
      const keys = [];
      for (const [k, entry] of map.entries()) {
        if (entry.expiresAt && entry.expiresAt <= now) continue;
        if (prefix && !k.startsWith(prefix)) continue;
        keys.push({
          name: k,
          ...(entry.expiresAt ? { expiration: Math.floor(entry.expiresAt / 1000) } : {}),
          ...(entry.metadata ? { metadata: entry.metadata } : {})
        });
        if (keys.length >= limit) break;
      }
      return { keys, list_complete: true, cursor: '' };
    },

    flushSync
  };
}
