#!/usr/bin/env node
/**
 * Swift Model Switcher & Quota Autopilot (Track 3 CLI + Auto-Daemon)
 * Runs automatically via Cloudflare Cron (every 10 min) AND locally
 * via Termux background daemon (`--ensure` hooked into ~/.zshrc / ~/.bashrc).
 *
 * Usage:
 *   node scripts/model-autopilot.mjs --ensure               # Ensure 10-min background daemon is running
 *   node scripts/model-autopilot.mjs --canary --sync-opencode
 *   node scripts/model-autopilot.mjs --watch 600 --canary --sync-opencode
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadDotEnvFile } from './env-helper.mjs';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const PROJECT_DIR = path.resolve(path.dirname(SCRIPT_PATH), '..');
const TMP_DIR = process.env.TMPDIR || os.tmpdir();
const PID_FILE = path.join(TMP_DIR, 'gateway-autopilot.pid');
const LOG_FILE = path.join(TMP_DIR, 'gateway-autopilot.log');

function resolveDefaultOpencodeConfig() {
  if (process.env.OPENCODE_CONFIG) return path.resolve(process.env.OPENCODE_CONFIG);
  const bridgeCfg = path.join(os.homedir(), '.antigem_bridge', 'opencode', 'opencode.json');
  if (fs.existsSync(bridgeCfg)) return bridgeCfg;
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const winCfg = path.join(appData, 'opencode', 'opencode.json');
    if (fs.existsSync(winCfg)) return winCfg;
  }
  const xdgBase = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgBase, 'opencode', 'opencode.json');
}

function parseArgs(argv) {
  const dotenv = loadDotEnvFile(path.join(PROJECT_DIR, '.env'));
  const defaultLocalUrl = `http://127.0.0.1:${process.env.PORT || dotenv.PORT || 8787}`;
  const opts = {
    group: 'coding',
    tools: true,
    vision: false,
    canary: false,
    syncOpencode: false,
    usePinned: false,
    ensure: false,
    status: false,
    quiet: false,
    watchSec: 0,
    configPath: resolveDefaultOpencodeConfig(),
    baseUrl: (process.env.GATEWAY_URL || dotenv.GATEWAY_URL || defaultLocalUrl).replace(/\/+$/, ''),
    token: process.env.GATEWAY_TOKEN || dotenv.GATEWAY_TOKEN || ''
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--group' && argv[i + 1]) opts.group = argv[++i];
    else if (a === '--no-tools') opts.tools = false;
    else if (a === '--vision') opts.vision = true;
    else if (a === '--canary') opts.canary = true;
    else if (a === '--sync-opencode') opts.syncOpencode = true;
    else if (a === '--use-pinned') opts.usePinned = true;
    else if (a === '--ensure' || a === '--daemon') opts.ensure = true;
    else if (a === '--status') opts.status = true;
    else if (a === '--quiet') opts.quiet = true;
    else if (a === '--config' && argv[i + 1]) opts.configPath = path.resolve(argv[++i]);
    else if (a === '--url' && argv[i + 1]) opts.baseUrl = argv[++i].replace(/\/+$/, '');
    else if (a === '--token' && argv[i + 1]) opts.token = argv[++i];
    else if (a === '--watch') {
      const next = argv[i + 1];
      opts.watchSec = (next && /^\d+$/.test(next)) ? Number(argv[++i]) : 600;
    }
  }
  const secretsFile = path.join(PROJECT_DIR, '.secrets.local.json');
  if (fs.existsSync(secretsFile)) {
    try {
      const s = JSON.parse(fs.readFileSync(secretsFile, 'utf8'));
      if (!opts.token && s.gatewayToken) opts.token = s.gatewayToken;
      if (s.gatewayUrl && opts.baseUrl === defaultLocalUrl) {
        opts.baseUrl = String(s.gatewayUrl).replace(/\/+$/, '');
      }
    } catch {}
  }
  return opts;
}

function getRunningPid() {
  try {
    if (!fs.existsSync(PID_FILE)) return null;
    const pid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
    if (!Number.isInteger(pid) || pid <= 1) return null;
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

function ensureDaemonRunning(opts) {
  const existing = getRunningPid();
  if (existing) {
    if (!opts.quiet) console.log(`Autopilot daemon already running (pid=${existing}, log=${LOG_FILE})`);
    return existing;
  }
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const outFd = fs.openSync(LOG_FILE, 'a');
  const watchSec = opts.watchSec > 0 ? opts.watchSec : 600;
  const args = [
    SCRIPT_PATH,
    '--watch', String(watchSec),
    '--canary',
    '--sync-opencode',
    '--config', opts.configPath
  ];
  const child = spawn(process.execPath, args, {
    cwd: PROJECT_DIR,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', outFd, outFd],
    env: { ...process.env }
  });
  child.unref();
  fs.writeFileSync(PID_FILE, `${child.pid}\n`);
  fs.closeSync(outFd);
  if (!opts.quiet) console.log(`Started autopilot daemon (pid=${child.pid}, interval=${watchSec}s, log=${LOG_FILE})`);
  return child.pid;
}

async function gwFetch(opts, relPath, init = {}) {
  const hdrs = {
    'Content-Type': 'application/json',
    ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    ...(init.headers || {})
  };
  const res = await fetch(`${opts.baseUrl}${relPath}`, { ...init, headers: hdrs });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { ok: res.ok, status: res.status, json, text };
}

function syncOpencodeConfig(opts, recommendData) {
  const cfgPath = opts.configPath;
  if (!fs.existsSync(cfgPath)) {
    return { cfgPath, model: 'skipped', action: 'config_not_found' };
  }
  let rawText = '';
  let existing = {};
  try {
    rawText = fs.readFileSync(cfgPath, 'utf8');
    existing = JSON.parse(rawText);
  } catch (err) {
    return { cfgPath, model: 'error', action: `parse_failed: ${err.message}` };
  }

  const next = structuredClone(existing);
  const parkedSet = new Set((recommendData?.parked || []).map(p => `cloudflare/${p.id}`));
  let action = 'synced_models';

  // Only mutate top-level `model` if the config already explicitly defines one
  if (typeof next.model === 'string' && next.model.startsWith('cloudflare/')) {
    if (opts.usePinned && recommendData?.recommended?.id && (parkedSet.has(next.model) || next.model === 'cloudflare/auto')) {
      next.model = `cloudflare/${recommendData.recommended.id}`;
      action = `switched -> ${next.model}`;
    } else if (parkedSet.has(next.model) && recommendData?.recommended?.id) {
      next.model = `cloudflare/${recommendData.recommended.id}`;
      action = `hot-swapped exhausted -> ${next.model}`;
    }
  }

  // OpenCode v2 uses plural `providers.cloudflare`
  if (next.providers?.cloudflare) {
    next.providers.cloudflare.compatibility = {
      ...(next.providers.cloudflare.compatibility || {}),
      maxTokensField: 'max_tokens'
    };
    if (next.providers.cloudflare.models && typeof next.providers.cloudflare.models === 'object') {
      const virtualDef = {
        capabilities: { input: ['text', 'image'], output: ['text'], tools: true },
        compatibility: { maxTokensField: 'max_tokens', reasoningField: 'reasoning_content' },
        limit: { context: 128000, output: 16384 }
      };
      next.providers.cloudflare.models['gateway-coder'] = next.providers.cloudflare.models['gateway-coder'] || virtualDef;
      next.providers.cloudflare.models['gateway-agent'] = next.providers.cloudflare.models['gateway-agent'] || virtualDef;
      next.providers.cloudflare.models['gateway-fast'] = next.providers.cloudflare.models['gateway-fast'] || {
        capabilities: { input: ['text'], output: ['text'], tools: true },
        compatibility: { maxTokensField: 'max_tokens' },
        limit: { context: 128000, output: 8192 }
      };
      if (next.providers.cloudflare.models.auto) {
        next.providers.cloudflare.models.auto.compatibility = {
          ...(next.providers.cloudflare.models.auto.compatibility || {}),
          maxTokensField: 'max_tokens'
        };
      }
    }
  }

  const serialized = JSON.stringify(next, null, 2) + '\n';
  if (serialized !== rawText) {
    const bakPath = `${cfgPath}.bak`;
    if (!fs.existsSync(bakPath)) fs.copyFileSync(cfgPath, bakPath);
    fs.writeFileSync(cfgPath, serialized);
  } else {
    action = 'up_to_date';
  }
  return { cfgPath, model: next.model || 'cloudflare/auto', action };
}

async function runOnce(opts) {
  const ts = new Date().toISOString();
  if (opts.canary) {
    const can = await gwFetch(opts, '/v1/admin/quota/canary', {
      method: 'POST',
      body: JSON.stringify({ maxProbes: 4 })
    });
    if (can.ok && can.json) {
      console.log(`[${ts}] Canary: probed=${can.json.probed} healed=${can.json.healed} activeCooldowns=${can.json.activeCooldowns}`);
    } else {
      console.warn(`[${ts}] Canary warning: status=${can.status}`);
    }
  }

  const q = `/v1/quota/recommend?group=${encodeURIComponent(opts.group)}&tools=${opts.tools ? 1 : 0}&vision=${opts.vision ? 1 : 0}`;
  const rec = await gwFetch(opts, q);
  if (!rec.ok || !rec.json?.ok) {
    console.error(`[${ts}] Failed to query ${q}: HTTP ${rec.status} ${rec.text.slice(0, 160)}`);
    return false;
  }

  const d = rec.json;
  console.log(`[${ts}] Runway=${d.runway?.mode?.toUpperCase()} avgHeadroom=${d.runway?.avgHeadroom} healthy=${d.healthyCount} parked=${d.parkedCount}`);
  if (d.recommended) {
    console.log(`  Best [${d.group}]: ${d.recommended.id} (headroom=${d.recommended.headroom}, keys=${d.recommended.availableKeys}, ctx=${d.recommended.contextLength})`);
  } else {
    console.log('  Warning: No non-parked healthy candidate found!');
  }
  if (Array.isArray(d.backups) && d.backups.length) {
    console.log(`  Backups: ${d.backups.map(b => `${b.id} (${b.headroom})`).join(', ')}`);
  }
  if (Array.isArray(d.parked) && d.parked.length) {
    console.log(`  Parked:  ${d.parked.slice(0, 5).map(p => `${p.id} [${p.reason}]`).join(', ')}`);
  }

  if (opts.syncOpencode) {
    const syncRes = syncOpencodeConfig(opts, d);
    console.log(`  OpenCode (${syncRes.cfgPath}): ${syncRes.action} (active=${syncRes.model})`);
  }
  return true;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.status) {
    const pid = getRunningPid();
    console.log(pid ? `Autopilot daemon running (pid=${pid}, log=${LOG_FILE})` : 'Autopilot daemon not running');
    return;
  }
  if (opts.ensure) {
    ensureDaemonRunning(opts);
    return;
  }
  if (opts.watchSec > 0) {
    fs.mkdirSync(TMP_DIR, { recursive: true });
    fs.writeFileSync(PID_FILE, `${process.pid}\n`);
  }
  await runOnce(opts);
  if (opts.watchSec > 0) {
    console.log(`Watching gateway every ${opts.watchSec}s (Ctrl+C to stop)...`);
    setInterval(() => {
      runOnce(opts).catch(err => console.error('Autopilot cycle error:', err.message));
    }, Math.max(10, opts.watchSec) * 1000);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
