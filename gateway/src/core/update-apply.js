/**
 * In-process update application: approval, lock, checksum verification, backup,
 * replace, restart, health check, rollback and audit. Every side effect is an
 * injectable adapter so the same engine runs in Node and can be tested without
 * touching a live install. The Cloudflare Worker never registers an updater.
 */

import { verifySha256 } from './update-check.js';

export class UpdateApplyError extends Error {
  constructor(message, code = 'update_failed') {
    super(message);
    this.name = 'UpdateApplyError';
    this.code = code;
  }
}

let registeredUpdater = null;

export function registerUpdater(updater) {
  registeredUpdater = updater;
  return updater;
}

export function getUpdater() {
  return registeredUpdater;
}

/** Normalizes a Cloudflare KV or a Map-like store into string get/put/delete. */
export function createKvAdapter(source) {
  if (!source) return null;
  return {
    async get(key) {
      const raw = await source.get(key);
      if (raw == null) return null;
      return typeof raw === 'string' ? raw : JSON.stringify(raw);
    },
    async put(key, value) {
      const serialized = typeof value === 'string' ? value : JSON.stringify(value);
      if (source.put) return source.put(key, serialized);
      if (source.set) return source.set(key, serialized);
      throw new Error('state store has no put/set');
    },
    async delete(key) {
      if (source.delete) return source.delete(key);
      if (source.remove) return source.remove(key);
    }
  };
}

function newUpdateId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export function createUpdater({
  kv = null,
  download = null,
  backup = null,
  replace = null,
  restore = null,
  restart = null,
  checkHealth = null,
  healthUrl = '',
  expectedAdminToken = '',
  now = Date.now,
  lockTtlMs = 15 * 60 * 1000,
  rollbackOnFailure = true,
  logger = null
} = {}) {
  const store = createKvAdapter(kv);
  const configured = Boolean(download && backup && replace && restore && restart && checkHealth);
  let applying = false;

  function log(event, payload) {
    const entry = { event, at: new Date(now()).toISOString(), ...payload };
    if (logger) {
      try { logger.info(JSON.stringify(entry)); } catch {}
    }
    return entry;
  }

  async function readLock() {
    if (!store) return null;
    const raw = await store.get('doctor:update:lock');
    if (!raw) return null;
    try {
      const entry = JSON.parse(raw);
      return entry && Number(entry.expiresAt) > now() ? entry : null;
    } catch {
      return null;
    }
  }

  async function writeLock(id) {
    if (!store) return;
    await store.put('doctor:update:lock', JSON.stringify({ id, expiresAt: now() + lockTtlMs, startedAt: now() }));
  }

  async function clearLock(id) {
    if (!store) return;
    const raw = await store.get('doctor:update:lock');
    if (!raw) return;
    try {
      if (JSON.parse(raw).id === id) await store.delete('doctor:update:lock');
    } catch {}
  }

  async function audit(event, payload) {
    const entry = { event, at: new Date(now()).toISOString(), ...payload };
    if (store) {
      try { await store.put(`doctor:audit:${entry.at}:${newUpdateId()}`, JSON.stringify(entry)); } catch {}
    }
    log(event, payload);
    return entry;
  }

  function dryRun(approval = {}) {
    return {
      ok: true,
      dryRun: true,
      version: approval.version || '',
      url: approval.url || '',
      sha256: approval.sha256 || '',
      configured,
      steps: configured
        ? ['download and verify SHA-256', 'backup current target', 'replace', 'restart', 'health check', 'rollback on failure']
        : ['configure download/backup/replace/restore/restart/health adapters']
    };
  }

  async function apply({ approval, adminToken: token } = {}) {
    if (applying) throw new UpdateApplyError('another update is in progress', 'update_in_progress');
    applying = true;
    const id = newUpdateId();
    let lockHeld = false;
    let replaced = false;
    let backupPath = '';

    try {
      if (expectedAdminToken && token !== expectedAdminToken) {
        throw new UpdateApplyError('admin token mismatch', 'admin_denied');
      }
      if (!configured) throw new UpdateApplyError('update apply is not configured on this deployment', 'not_configured');
      if (!store) throw new UpdateApplyError('state store is not configured', 'no_store');
      if (!approval?.url || !approval?.sha256) throw new UpdateApplyError('approval is missing url or sha256', 'invalid_approval');

      if (await readLock()) throw new UpdateApplyError('another update is in progress', 'update_in_progress');
      await writeLock(id);
      lockHeld = true;

      await audit('update:start', { id, version: approval.version, url: approval.url, platform: approval.platform, arch: approval.arch });
      const downloaded = await download({
        url: approval.url,
        sha256: approval.sha256,
        platform: approval.platform,
        version: approval.version
      });
      if (!verifySha256(downloaded?.sha256, approval.sha256)) {
        throw new UpdateApplyError('checksum mismatch after download', 'checksum_mismatch');
      }
      await audit('update:download', { id, bytes: downloaded.size ?? null });

      backupPath = (await backup({ version: approval.version, id }))?.path || '';
      await audit('update:backup', { id, path: backupPath });

      await replace({ staging: downloaded.path, version: approval.version, id });
      replaced = true;
      await audit('update:replace', { id, version: approval.version });

      await restart({ version: approval.version, id });
      await audit('update:restart', { id, version: approval.version });

      const healthy = await checkHealth({ url: healthUrl, version: approval.version, id });
      if (!healthy) throw new UpdateApplyError('health check failed after update', 'health_check_failed');

      await audit('update:applied', { id, version: approval.version });
      return { ok: true, version: approval.version, rolledBack: false, backup: backupPath, message: `updated to ${approval.version}` };
    } catch (err) {
      if (err instanceof UpdateApplyError && ['admin_denied', 'not_configured', 'no_store', 'invalid_approval', 'update_in_progress'].includes(err.code)) throw err;
      const message = err?.message || String(err);
      if (replaced && rollbackOnFailure && backupPath) {
        try {
          await restore({ backup: backupPath, version: approval.version, id });
          await restart({ version: approval.version, id });
          const healthy = await checkHealth({ url: healthUrl, version: approval.version, id });
          await audit('update:rolled_back', { id, version: approval.version, healthy: Boolean(healthy), error: message });
          return {
            ok: false,
            version: approval.version,
            rolledBack: true,
            backup: backupPath,
            message: `update failed: ${message}; rolled back${healthy ? '' : ' (rollback health check also failing)'}`
          };
        } catch (rollbackErr) {
          await audit('update:rollback_failed', { id, version: approval.version, error: rollbackErr?.message || String(rollbackErr) });
          return {
            ok: false,
            version: approval.version,
            rolledBack: false,
            backup: backupPath,
            message: `update failed: ${message}; rollback failed: ${rollbackErr?.message || rollbackErr}`
          };
        }
      }
      await audit('update:failed', { id, version: approval.version, error: message });
      return { ok: false, version: approval.version, rolledBack: false, backup: backupPath, message: `update failed: ${message}` };
    } finally {
      applying = false;
      if (lockHeld) await clearLock(id);
    }
  }

  return { dryRun, apply, configured, get locked() { return applying; } };
}