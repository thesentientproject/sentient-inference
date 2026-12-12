#!/usr/bin/env node
/**
 * Cross-platform bootstrap & environment checker for Sentient Gateway.
 * Supports Linux, macOS, Windows, Raspberry Pi (ARM64/ARMv7), Docker, and Termux.
 *
 * Usage:
 *   node scripts/setup.mjs          # Ensure .env + GATEWAY_TOKEN + bundle check
 *   node scripts/setup.mjs --check  # Read-only verification (for CI & smoke checks)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const checkOnly = process.argv.includes('--check');

const nodeMajor = Number(process.versions.node.split('.')[0] || 0);
if (nodeMajor < 18) {
  console.error(`Node.js 18+ required (detected v${process.versions.node}).`);
  process.exit(1);
}

const isArm = process.arch === 'arm64' || process.arch === 'arm';
const platformLabel = process.platform === 'win32'
  ? 'Windows'
  : process.platform === 'darwin'
    ? `macOS (${process.arch})`
    : isArm
      ? `Linux / Raspberry Pi (${process.arch})`
      : `Linux (${process.arch})`;

console.log(`Sentient Gateway Cross-Platform Setup`);
console.log(`  Platform : ${platformLabel}`);
console.log(`  Node.js  : v${process.versions.node}`);
console.log(`  Root     : ${ROOT}`);

const envExamplePath = path.join(ROOT, '.env.example');
const envPath = path.join(ROOT, '.env');
const secretsPath = path.join(ROOT, '.secrets.local.json');

if (!checkOnly) {
  if (!fs.existsSync(envPath) && !fs.existsSync(secretsPath) && fs.existsSync(envExamplePath)) {
    let template = fs.readFileSync(envExamplePath, 'utf8');
    const token = 'gw_' + crypto.randomBytes(24).toString('hex');
    template = template.replace(/^GATEWAY_TOKEN=.*$/m, `GATEWAY_TOKEN=${token}`);
    fs.writeFileSync(envPath, template, 'utf8');
    if (process.platform !== 'win32') {
      try { fs.chmodSync(envPath, 0o600); } catch {}
    }
    console.log('  Created  : .env (with auto-generated GATEWAY_TOKEN)');
  } else if (fs.existsSync(envPath)) {
    console.log('  Env file : .env already present');
  } else if (fs.existsSync(secretsPath)) {
    console.log('  Secrets  : .secrets.local.json already present');
  }
}

console.log('\nVerifying Worker bundle & syntax...');
execSync(`node "${path.join(__dirname, 'bundle.mjs')}"`, { cwd: ROOT, stdio: 'inherit' });

const entryScripts = [
  'local-server.mjs',
  'local-kv.mjs',
  'env-helper.mjs',
  'model-autopilot.mjs',
  'deploy-and-backup.mjs',
  'deploy-cf.mjs',
  'command-center.mjs'
];
for (const s of entryScripts) {
  execSync(`node --check "${path.join(__dirname, s)}"`, { cwd: ROOT, stdio: 'inherit' });
}
console.log(`  Verified : ${entryScripts.length} platform scripts passed syntax check`);

console.log('\nNext steps for your platform:');
if (process.platform === 'win32') {
  console.log('  PowerShell (Local) : npm run serve');
  console.log('  Custom Port/LAN    : $env:HOST="0.0.0.0"; $env:PORT="8787"; npm run serve');
} else {
  console.log('  Start Local Server : npm run serve');
  console.log('  LAN / Remote Bind  : HOST=0.0.0.0 PORT=8787 npm run serve');
}
console.log('  Docker Compose     : docker compose up -d --build');
if (process.platform === 'linux') {
  console.log('  Systemd (Linux/Pi) : sudo cp deploy/systemd/sentient-gateway.service /etc/systemd/system/');
}
console.log('  Cloudflare Workers : npm run deploy');
console.log(`  Unit Tests         : npm run test:unit\n`);
