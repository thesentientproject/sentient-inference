/**
 * Bundle src/*.js (17 gateway modules) into a single deployable Cloudflare Worker ESM file.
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
  'core/auth.js',
  'store/d1.js',
  'config.js',
  'horde.js',
  'guardrails.js',
  'alerts.js',
  'anthropic.js',
  'providers.js',
  'quota.js',
  'state.js',
  'maintenance.js',
  'sync.js',
  'skills.js',
  'structured.js',
  'output.js',
  'websearch.js',
  'jobs.js',
  'repomap.js',
  'agent.js',
  'research.js',
  'mcp.js',
  'router.js',
  'dashboard.js',
  'command-center-html.js',
  'semcache.js',
  'memory.js',
  'memory_manager.js',
  'worker.js'
];

const syncArgs = process.argv.includes('--check') ? ' --check' : '';
execSync(`"${process.execPath}" "${join(__dirname, 'sync-command-center.mjs')}"${syncArgs}`, { stdio: 'inherit' });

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
