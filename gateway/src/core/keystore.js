/**
 * Key / secret persistence across local Node and Cloudflare Workers.
 *
 * Local mode injects `env.__writeEnv(name, value)` (writes gateway/.env and
 * updates the live env object). Cloud mode stores an override under
 * `sentient:v1:keys` in KV. Values are never returned unmasked.
 */
import { parseKeyList, saveKeyOverrides } from './state.js';
import { maskSecret } from './keys.js';

export function isLocalMode(env) {
  return env?.LOCAL_MODE === '1' || typeof env?.__writeEnv === 'function';
}

function sanitizeEnvName(name) {
  const value = String(name || '').trim();
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value) ? value : null;
}

function cleanSecrets(keys) {
  const list = Array.isArray(keys) ? keys : parseKeyList(keys);
  const out = [];
  for (const raw of list) {
    const value = String(raw ?? '').trim();
    if (!value) continue;
    if (/[\r\n\0]/.test(value)) throw new Error('Secret values must be single-line');
    out.push(value);
  }
  return out;
}

export async function saveEnvSecret(env, store, envName, value) {
  const name = sanitizeEnvName(envName);
  if (!name) throw new Error('Invalid env var name');
  const text = String(value ?? '').replace(/[\r\n\0]/g, '').trim();
  if (typeof env?.__writeEnv === 'function') {
    await env.__writeEnv(name, text);
    delete store.keyOverrides[name];
    await saveKeyOverrides(env);
    return { mode: 'local', env: name };
  }
  if (text) store.keyOverrides[name] = text;
  else delete store.keyOverrides[name];
  await saveKeyOverrides(env);
  return { mode: 'cloudflare', env: name };
}

export async function clearEnvSecret(env, store, envName) {
  const name = sanitizeEnvName(envName);
  if (!name) throw new Error('Invalid env var name');
  if (typeof env?.__writeEnv === 'function') {
    await env.__writeEnv(name, '');
    delete store.keyOverrides[name];
    await saveKeyOverrides(env);
    return { mode: 'local', env: name };
  }
  delete store.keyOverrides[name];
  await saveKeyOverrides(env);
  return { mode: 'cloudflare', env: name };
}

export async function saveGroupKeys(env, store, { envName, keys }) {
  const list = cleanSecrets(keys);
  const saved = await saveEnvSecret(env, store, envName, list.join(','));
  return {
    ...saved,
    count: list.length,
    masked: list.map(maskSecret)
  };
}

export async function clearGroupKeys(env, store, { envName }) {
  const cleared = await clearEnvSecret(env, store, envName);
  return { ...cleared, count: 0, masked: [] };
}
