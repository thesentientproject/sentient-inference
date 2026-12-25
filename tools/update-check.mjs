#!/usr/bin/env node
/**
 * Standalone update checker/CLI (zero dependencies).
 *
 *   node tools/update-check.mjs --repo owner/companion --platform android \
 *     --arch arm64 --current 1.0.0 [--json] [--download] [--write path]
 *
 * Exits 0 when there is no update or the download verifies, 1 on errors or a
 * checksum mismatch, 2 when the manifest has no asset for the platform/arch.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {
  checkForUpdate,
  verifySha256
} from '../gateway/src/core/update-check.js';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) out[key] = argv[++i];
    else out[key] = true;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const json = Boolean(args.json);
const repo = String(args.repo || process.env.UPDATE_REPO || '');
const current = String(args.current || process.env.GATEWAY_VERSION || '');
const platform = String(args.platform || process.env.UPDATE_PLATFORM || 'android');
const arch = String(args.arch || process.env.UPDATE_ARCH || 'arm64');
const apiBase = String(args['api-base'] || process.env.UPDATE_API_BASE || 'https://api.github.com');
const token = String(args.token || process.env.UPDATE_TOKEN || '');
const download = Boolean(args.download);
const writePath = args.write ? String(args.write) : null;

function fail(message, code = 1) {
  if (json) {
    console.error(JSON.stringify({ ok: false, error: message }, null, 2));
  } else {
    console.error(`update-check: ${message}`);
  }
  process.exit(code);
}

if (!repo) fail('missing --repo (or UPDATE_REPO)', 2);
if (!current) fail('missing --current (or GATEWAY_VERSION)', 2);

let status;
try {
  status = await checkForUpdate({
    repo,
    currentVersion: current,
    platform,
    arch,
    token,
    apiBase,
    fetchImpl: globalThis.fetch
  });
} catch (err) {
  fail(err.message);
}

if (!status.updateAvailable) {
  const line = `Up to date (${status.latestVersion}).`;
  if (json) console.log(JSON.stringify({ ...status, updateAvailable: false, reason: status.reason }, null, 2));
  else console.log(line);
  process.exit(0);
}

if (status.reason === 'no_platform_asset') {
  fail(`no ${platform}/${arch} asset in ${status.latestVersion}`, 2);
}

if (json) {
  console.log(JSON.stringify({
    currentVersion: status.currentVersion,
    latestVersion: status.latestVersion,
    updateAvailable: true,
    required: Boolean(status.required),
    reason: status.reason,
    platform: status.platform,
    arch: status.arch,
    url: status.url,
    sha256: status.sha256,
    notes: status.notes,
    releasedAt: status.releasedAt
  }, null, 2));
} else {
  console.log(`Update available: ${status.latestVersion} (current ${status.currentVersion})`);
  if (status.required) console.log(`Required minimum: ${status.manifest?.minVersion || 'n/a'}`);
  if (status.notes) console.log(`\n${status.notes}`);
  console.log(`\nURL: ${status.url}`);
  console.log(`SHA-256: ${status.sha256}`);
}

if (download) {
  const response = await fetch(status.url, { redirect: 'follow' });
  if (!response.ok) fail(`download failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = crypto.createHash('sha256').update(bytes).digest('hex');
  if (!verifySha256(actual, status.sha256)) {
    fail(`checksum mismatch: expected ${status.sha256}, got ${actual}`);
  }
  if (writePath) await fs.writeFile(writePath, bytes);
  if (!json) console.log(`\nVerified ${bytes.length} bytes (SHA-256 ${actual}).${writePath ? ` Written to ${writePath}.` : ''}`);
}

process.exit(0);