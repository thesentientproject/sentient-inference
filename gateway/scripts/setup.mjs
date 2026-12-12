#!/usr/bin/env node
/**
 * Cross-platform bootstrap & verification helper for Sentient Gateway.
 * Supports Linux, macOS, Windows, Raspberry Pi (ARM64/ARMv7), Docker, and Termux.
 *
 * Usage:
 *   node scripts/setup.mjs                  # Ensure .env + GATEWAY_TOKEN + verify bundle
 *   node scripts/setup.mjs --check          # Read-only bundle & script syntax check
 *   node scripts/setup.mjs --smoke          # Live local-server HTTP boot & auth check
 *   node scripts/setup.mjs --scan           # Verify public repo secret scan passes
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveTmpDir } from './env-helper.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const checkOnly = process.argv.includes('--check');
const runSmoke = process.argv.includes('--smoke');
const runScan = process.argv.includes('--scan');

const nodeMajor = Number(process.versions.node.split('.')[0] || 0);
if (nodeMajor < 18) {
  console.error(`Node.js 18+ required (detected v${process.versions.node}).`);
  process.exit(1);
}

const isArm = process.arch === 'arm64' || process.arch === 'arm';
const isTermux = process.platform === 'android' || Boolean(process.env.TERMUX_VERSION) || String(process.env.PREFIX || '').includes('termux');
const platformLabel = isTermux
  ? `Android / Termux (${process.arch})`
  : process.platform === 'win32'
    ? `Windows (${process.arch})`
    : process.platform === 'darwin'
      ? `macOS (${process.arch})`
      : isArm
        ? `Linux / Raspberry Pi (${process.arch})`
        : `Linux (${process.arch})`;

console.log('Sentient Gateway Cross-Platform Setup');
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
execSync(`"${process.execPath}" "${path.join(__dirname, 'bundle.mjs')}"`, { cwd: ROOT, stdio: 'inherit' });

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
  execSync(`"${process.execPath}" --check "${path.join(__dirname, s)}"`, { cwd: ROOT, stdio: 'inherit' });
}
console.log(`  Verified : ${entryScripts.length} platform scripts passed syntax check`);

async function verifyLocalServerSmoke() {
  const port = 18791;
  const testToken = 'setup_smoke_token_98765';
  const dataDir = fs.mkdtempSync(path.join(resolveTmpDir(), 'sg-smoke-'));
  const srv = spawn(
    process.execPath,
    [path.join(__dirname, 'local-server.mjs'), '--port', String(port), '--host', '127.0.0.1', '--data-dir', dataDir, '--no-cron'],
    {
      cwd: ROOT,
      env: { ...process.env, GATEWAY_TOKEN: testToken },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );

  let stdout = '';
  let stderr = '';
  srv.stderr.on('data', d => { stderr += d.toString(); });

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Server boot timeout. stderr=${stderr}`)), 15000);
      srv.stdout.on('data', d => {
        stdout += d.toString();
        if (stdout.includes('listening on')) {
          clearTimeout(timer);
          resolve();
        }
      });
      srv.on('exit', code => {
        clearTimeout(timer);
        reject(new Error(`Server exited early (${code}): ${stderr}`));
      });
    });

    const health = await fetch(`http://127.0.0.1:${port}/`);
    const unauth = await fetch(`http://127.0.0.1:${port}/v1/models`);
    const auth = await fetch(`http://127.0.0.1:${port}/v1/models`, {
      headers: { Authorization: `Bearer ${testToken}` }
    });
    const studio = await fetch(`http://127.0.0.1:${port}/app`);
    if (health.status !== 200 || unauth.status !== 401 || auth.status !== 200 || studio.status !== 200) {
      throw new Error(`Unexpected smoke statuses: /=${health.status}, unauth=${unauth.status}, auth=${auth.status}, /app=${studio.status}`);
    }
    console.log(`  Smoke OK : HTTP health, bearer auth & /app verified on ${process.platform}/${process.arch}`);
  } finally {
    try { srv.kill('SIGTERM'); } catch {}
    await new Promise(resolve => {
      srv.once('exit', resolve);
      setTimeout(resolve, 2500);
    });
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
}

if (runSmoke) {
  await verifyLocalServerSmoke();
}

if (runScan) {
  const scanDir = fs.mkdtempSync(path.join(resolveTmpDir(), 'sg-scan-'));
  try {
    execSync(`"${process.execPath}" "${path.join(__dirname, 'prepare-github.mjs')}" "${scanDir}"`, { cwd: ROOT, stdio: 'inherit' });
  } finally {
    fs.rmSync(scanDir, { recursive: true, force: true });
  }
}

console.log('\nNext steps for your platform:');
if (isTermux) {
  console.log('  Start Local Server : npm run serve');
  console.log('  Auto-Sync Daemon   : npm run autopilot -- --ensure');
  console.log('  Termux:Boot Script : mkdir -p ~/.termux/boot && cp deploy/termux/start-sentient-gateway.sh ~/.termux/boot/');
  console.log('  Cloudflare Deploy  : npm run deploy:cf   (pure Node fetch — no wrangler binary required)');
} else if (process.platform === 'win32') {
  console.log('  PowerShell (Local) : npm run serve');
  console.log('  Custom Port/LAN    : $env:HOST="0.0.0.0"; $env:PORT="8787"; npm run serve');
  console.log('  Docker Compose     : docker compose up -d --build');
  console.log('  Cloudflare Workers : npm run deploy');
} else {
  console.log('  Start Local Server : npm run serve');
  console.log('  LAN / Remote Bind  : HOST=0.0.0.0 PORT=8787 npm run serve');
  console.log('  Docker Compose     : docker compose up -d --build');
  if (process.platform === 'linux') {
    console.log('  Systemd (Linux/Pi) : sudo cp deploy/systemd/sentient-gateway.service /etc/systemd/system/');
  }
  console.log('  Cloudflare Workers : npm run deploy');
}
console.log('  Unit Tests         : npm run test:unit\n');
