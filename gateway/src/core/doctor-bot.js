/**
 * Doctor bot: /doctor, /update, /update approve <id>, /update ignore.
 * Verifies releases through update-check.js, stores a short-lived single-use
 * approval, and applies only when an updater is injected (self-hosted backend).
 * Chat commands are admin-gated via UPDATE_ADMIN_CHATS (peer/sender IDs).
 */
import { checkForUpdate } from './update-check.js';
import { createKvAdapter, getUpdater } from './update-apply.js';

const APPROVAL_TTL_MS = 15 * 60 * 1000;

export function parseDoctorCommand(text) {
  const raw = String(text || '').trim();
  if (!raw.startsWith('/')) return null;
  const parts = raw.slice(1).split(/\s+/);
  const command = (parts.shift() || '').toLowerCase();
  const arg = parts.join(' ').trim();
  if (command === 'doctor') return { command: 'doctor' };
  if (command === 'update') {
    const approve = arg.match(/^approve\s+(\S+)$/i);
    if (approve) return { command: 'update_approve', id: approve[1] };
    if (/^ignore$/i.test(arg)) return { command: 'update_ignore' };
    return { command: 'update' };
  }
  return null;
}

function newId() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function adminKey(channel, peer, sender) {
  return `${channel}:${peer?.id}:${sender?.id}`;
}

function isAdmin(env, channel, peer, sender) {
  const admins = String(env.UPDATE_ADMIN_CHATS || '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
  const candidates = [peer?.id, sender?.id, sender?.username].filter(value => value !== undefined && value !== null).map(String);
  return admins.some(value => candidates.includes(value));
}

async function readApproval(store, key) {
  const raw = await store?.get(key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

async function writeApproval(store, key, value) {
  if (store) await store.put(key, value);
}

async function deleteApproval(store, key) {
  await store?.delete(key);
}

function formatDoctor(status) {
  if (!status.updateAvailable) return `Doctor: up to date (${status.latestVersion}).`;
  return `Doctor: update available ${status.latestVersion} (${status.reason}).\n${status.notes || ''}\nSHA-256: ${status.sha256}\nURL: ${status.url}`.trim();
}

function statusFor(env) {
  return {
    repo: env.UPDATE_REPO,
    currentVersion: env.GATEWAY_VERSION || '0.0.0',
    platform: env.UPDATE_PLATFORM || 'android',
    arch: env.UPDATE_ARCH || 'arm64',
    token: env.UPDATE_TOKEN
  };
}

export async function handleDoctorMessage({
  text,
  channel,
  peer,
  sender,
  env,
  store,
  kv = null,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  checkImpl = checkForUpdate,
  updater = null,
  cache = null
} = {}) {
  const stateStore = createKvAdapter(kv || store?.memoryKv);
  updater = updater ?? getUpdater();
  const command = parseDoctorCommand(text);
  if (!command) return null;
  if (!isAdmin(env, channel, peer, sender)) return { reply: 'Not authorized.' };
  if (!stateStore) return { reply: 'Approval storage is not configured.' };

  const repo = String(env.UPDATE_REPO || '');
  if (!repo) return { reply: 'Update checking is not configured (set UPDATE_REPO).' };

  if (command.command === 'doctor') {
    try {
      const status = await checkImpl({ ...statusFor(env), fetchImpl, now, cache });
      return { reply: formatDoctor(status), status };
    } catch (err) {
      return { reply: `Doctor check failed: ${err.message}` };
    }
  }

  if (command.command === 'update') {
    try {
      const status = await checkImpl({ ...statusFor(env), fetchImpl, now, cache });
      if (!status.updateAvailable) return { reply: `Up to date (${status.latestVersion}).` };
      const id = newId();
      const approval = {
        id,
        repo,
        tag: status.manifest?.tag,
        version: status.latestVersion,
        platform: status.platform,
        arch: status.arch,
        url: status.url,
        sha256: status.sha256,
        notes: status.notes,
        createdAt: now,
        expiresAt: now + APPROVAL_TTL_MS,
        adminKey: adminKey(channel, peer, sender),
        consumed: false
      };
      await writeApproval(stateStore, `doctor:approval:${id}`, approval);
      const lines = [
        `Update available: ${status.latestVersion}`,
        status.notes,
        `SHA-256: ${status.sha256}`,
        `URL: ${status.url}`
      ];
      if (updater) lines.push(`Reply /update approve ${id} to apply on this backend, or /update ignore ${id}.`);
      else lines.push('Apply is not enabled on this deployment; download/use the release above.');
      return { reply: lines.filter(Boolean).join('\n'), approvalId: id, status };
    } catch (err) {
      return { reply: `Update check failed: ${err.message}` };
    }
  }

  if (command.command === 'update_approve') {
    const key = `doctor:approval:${command.id}`;
    const approval = await readApproval(stateStore, key);
    if (!approval) return { reply: 'Approval not found.' };
    if (approval.consumed) return { reply: 'Approval already used.' };
    if (approval.expiresAt < now) {
      await deleteApproval(stateStore, key);
      return { reply: 'Approval expired.' };
    }
    if (approval.adminKey !== adminKey(channel, peer, sender)) return { reply: 'Approval is not for this admin/chat.' };
    if (!updater) return { reply: 'Apply is not enabled on this deployment.' };
    try {
      const result = await updater.apply({ approval, admin: { channel, peer, sender } });
      await writeApproval(stateStore, key, { ...approval, consumed: true, appliedAt: now, result });
      return {
        reply: result?.ok ? `Applied ${approval.version}.\n${result.message || ''}`.trim() : `Apply failed: ${result?.message || 'unknown error'}`,
        result
      };
    } catch (err) {
      await writeApproval(stateStore, key, { ...approval, consumed: true, appliedAt: now, error: err.message });
      return { reply: `Apply failed: ${err.message}` };
    }
  }

  if (command.command === 'update_ignore') return { reply: 'Ignoring. No apply was started.' };
  return null;
}