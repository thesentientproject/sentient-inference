/**
 * Node.js adapters for createUpdater: download/verify, backup, replace/restore,
 * restart and health check. This module is intentionally not bundled into the
 * Cloudflare Worker; wire it into the local Node runtime (or run it from your
 * own service supervisor) when in-process apply is enabled.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { createUpdater, registerUpdater } from '../src/core/update-apply.js';
import { verifySha256 } from '../src/core/update-check.js';

const execAsync = promisify(exec);

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

export function createNodeUpdater(options = {}) {
  const target = options.target || process.env.UPDATE_TARGET;
  if (!target) throw new Error('UPDATE_TARGET (or options.target) is required for apply updates');
  const backupDir = options.backupDir || process.env.UPDATE_BACKUP_DIR || path.resolve(path.dirname(path.resolve(target)), 'backups');
  const restartCmd = options.restartCmd ?? process.env.UPDATE_RESTART_CMD ?? '';
  const healthUrl = options.healthUrl || process.env.UPDATE_HEALTH_URL || 'http://127.0.0.1:8787/health';
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const incomingDir = path.join(backupDir, 'incoming');
  const kv = options.kv || null;
  const now = options.now || (() => Date.now());
  const logger = options.logger || null;

  async function download({ url, sha256 }) {
    const response = await fetchImpl(url, { redirect: 'follow' });
    if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const actual = crypto.createHash('sha256').update(bytes).digest('hex');
    if (!verifySha256(actual, sha256)) throw new Error('checksum mismatch');
    await fs.mkdir(incomingDir, { recursive: true });
    const file = path.join(incomingDir, `artifact-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
    await fs.writeFile(file, bytes);
    return { path: file, sha256: actual, size: bytes.length };
  }

  async function backup({ version, id }) {
    await fs.mkdir(backupDir, { recursive: true });
    const dest = path.join(backupDir, `backup-${id}`);
    const stat = await fs.stat(target);
    if (stat.isDirectory()) await fs.cp(target, dest, { recursive: true });
    else await fs.copyFile(target, dest);
    return { path: dest };
  }

  async function extractArchive(archive, dest) {
    await fs.mkdir(dest, { recursive: true });
    if (/\.(tar\.gz|tgz)$/i.test(archive)) await execAsync(`tar -xzf ${shellQuote(archive)} -C ${shellQuote(dest)}`);
    else if (/\.zip$/i.test(archive)) await execAsync(`unzip -q ${shellQuote(archive)} -d ${shellQuote(dest)}`);
    else throw new Error(`unsupported archive: ${archive}`);
    return dest;
  }

  async function swap(from, to, id) {
    const aside = `${to}.prev-${id}`;
    await fs.rm(aside, { recursive: true, force: true });
    await fs.rename(to, aside);
    try {
      await fs.cp(from, to, { recursive: true, force: true });
    } catch (err) {
      await fs.rename(aside, to).catch(() => {});
      throw err;
    }
    await fs.rm(aside, { recursive: true, force: true });
  }

  async function replace({ staging, version, id }) {
    const stat = await fs.stat(target);
    const archive = /\.(tar\.gz|tgz|zip)$/i.test(staging);
    if (stat.isDirectory() && !archive) throw new Error('target is a directory; artifact must be an archive');
    if (!stat.isDirectory() && archive) throw new Error('target is a file; artifact must not be an archive');
    const source = archive ? await extractArchive(staging, path.join(backupDir, `staging-${id}`)) : staging;
    await swap(source, target, id);
  }

  async function restore({ backup, version, id }) {
    await swap(backup, target, id);
  }

  async function restart({ version, id }) {
    if (!restartCmd) throw new Error('UPDATE_RESTART_CMD is not configured');
    await execAsync(restartCmd, { shell: true });
  }

  async function checkHealth({ url, version, id }) {
    try {
      const response = await fetchImpl(url, { redirect: 'follow' });
      if (!response.ok) return false;
      const text = await response.text();
      try {
        const body = JSON.parse(text);
        return body?.ok !== false && body?.healthy !== false;
      } catch {
        return true;
      }
    } catch {
      return false;
    }
  }

  return createUpdater({
    kv,
    download,
    backup,
    replace,
    restore,
    restart,
    checkHealth,
    healthUrl,
    expectedAdminToken: options.adminToken ?? process.env.UPDATE_ADMIN_TOKEN ?? '',
    now,
    logger
  });
}

export function registerNodeUpdater(options = {}) {
  const updater = createNodeUpdater(options);
  registerUpdater(updater);
  return updater;
}