/**
 * Bundle src/*.js (gateway modules) into a single deployable Cloudflare Worker ESM file.
 * Outputs to BOTH .deploy/worker-bundled.js and $TMPDIR/bundle/worker-bundled.js.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import { resolveTmpDir } from './env-helper.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const SRC = join(ROOT, 'src');
const TMP_DIR = resolveTmpDir();
const TMP_BUNDLE_DIR = join(TMP_DIR, 'bundle');
const DEPLOY_DIR = join(ROOT, '.deploy');

const MODULES = [
  'core/log.js',
  'core/redact.js',
  'core/http.js',
  'core/egress-policy.js',
  'store/d1.js',
  'core/devices.js',
  'core/state.js',
  'core/keys.js',
  'core/providers-seed.js',
  'core/config.js',
  'core/canonical.js',
  'core/adapters.js',
  'core/compat.js',
  'core/catalog.js',
  'core/router.js',
  'core/keystore.js',
  'core/agent-tools.js',
  'core/websearch.js',
  'skills.js',
  'core/agent.js',
  'core/agent-harness.js',
  'core/agent-runtime.js',
  'core/channels.js',
  'core/update-check.js',
  'core/update-apply.js',
  'core/doctor-bot.js',
  'command-center-html.js',
  'openapi-json.js',
  'worker.js'
];

const syncArgs = process.argv.includes('--check') ? ' --check' : '';
execSync(`"${process.execPath}" "${join(__dirname, 'sync-command-center.mjs')}"${syncArgs}`, { stdio: 'inherit' });
execSync(`"${process.execPath}" "${join(__dirname, 'sync-openapi.mjs')}"${syncArgs}`, { stdio: 'inherit' });

function stripModuleSyntax(code, filename) {
  // Strip single-line and multi-line relative imports: import ... from './...' or '../...';
  let out = code.replace(/^import\s+[\s\S]*?from\s+['"]\.{1,2}\/[^'"]+['"];?\s*$/gm, '');
  // Strip leading `export ` on declarations (keep template-string contents untouched by matching start of line)
  out = out.replace(/^export\s+(?=(async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  // Strip bare re-export lists in bundled single-file scope
  out = out.replace(/^export\s+\{[^}]+\}\s*;?\s*$/gm, '');
  // Strip stray CommonJS exports: the bundle is ESM and `module` does not
  // exist in a Cloudflare Worker module scope, so one would throw at startup.
  out = out.replace(/^\s*module\.exports\s*=\s*\{[^}]*\};?\s*$/gm, '');
  if (filename === 'worker.js') {
    out = out.replace(/^export\s+default\s+/m, 'const __workerDefault = ');
    out = `${out.trimEnd()}\n\nexport default __workerDefault;\n`;
  }
  return out;
}

const parts = ['// Bundled Cloudflare Worker\n'];
for (const mod of MODULES) {
  const raw = readFileSync(join(SRC, mod), 'utf-8');
  parts.push(`// === ${mod} ===\n${stripModuleSyntax(raw, mod).trim()}\n`);
}

const bundled = parts.join('\n');

mkdirSync(DEPLOY_DIR, { recursive: true });
mkdirSync(TMP_BUNDLE_DIR, { recursive: true });

const deployOut = join(DEPLOY_DIR, 'worker-bundled.js');
const tmpOut = join(TMP_BUNDLE_DIR, 'worker-bundled.js');
writeFileSync(deployOut, bundled, 'utf-8');
writeFileSync(tmpOut, bundled, 'utf-8');

execSync(`node --check "${deployOut}"`, { stdio: 'inherit' });
console.log(`Bundled ${MODULES.length} modules -> ${deployOut} (${Buffer.byteLength(bundled)} bytes)`);
