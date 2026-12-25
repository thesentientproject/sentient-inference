/**
 * Build a clean, secret-free copy of the project ready for GitHub.
 *
 *   node scripts/prepare-github.mjs [outputDir]
 *
 * Copies source + scripts + docs into the output dir, runs a hard secret scan,
 * and refuses to finish if anything that looks like a credential survives.
 * The output dir is what you `git init` and push.
 */

import { readdirSync, statSync, mkdirSync, copyFileSync, writeFileSync, rmSync, existsSync, readFileSync } from 'fs';
import { join, dirname, relative } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const OUT = process.argv[2] || join(ROOT, '..', 'ai-gateway-public');

// Anything that must never leave the machine.
const DENY_FILES = new Set([
  '.secrets.local.json',
  '.env',
  'wrangler.toml',
  'worker-bundled.js'
]);
const DENY_DIRS = new Set(['node_modules', '.deploy', '.data', 'dist', 'bundle', 'tmp', '.git']);

// Generic credential shapes that must never appear in a public repo.
const SECRET_PATTERNS = [
  { name: 'NVIDIA key', re: /nvapi-[A-Za-z0-9_-]{20,}/g },
  { name: 'Groq key', re: /gsk_[A-Za-z0-9]{20,}/g },
  { name: 'OpenAI/Anthropic-style key', re: /sk-[A-Za-z0-9_-]{24,}/g },
  { name: 'Google API key', re: /AIza[A-Za-z0-9_-]{20,}/g },
  { name: 'GitHub token', re: /gh[pousr]_[A-Za-z0-9]{20,}/g },
  { name: 'Telegram bot token', re: /\b8[0-9]{9}:AA[A-Za-z0-9_-]{30,}/g },
  { name: 'Puter JWT', re: /eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ[A-Za-z0-9_.-]{40,}/g },
  { name: 'Cloudflare global API key', re: /\b[0-9a-f]{32,64}\b/g, onlyKnownValues: true },
  { name: 'Cloudflare account ID', re: /\b[0-9a-f]{32}\b/g, onlyKnownValues: true },
  { name: 'Email address', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, onlyKnownValues: true },
  { name: 'Numeric chat ID', re: /\b\d{9,12}\b/g, onlyKnownValues: true }
];

// Account-specific values are read at runtime from your local secrets, never hardcoded here.
function loadKnownSecrets() {
  const known = new Set();
  const add = v => {
    if (typeof v === 'string' && v.length >= 8) known.add(v);
    if (Array.isArray(v)) v.forEach(add);
  };
  const secretFiles = [join(ROOT, '.secrets.local.json'), join(ROOT, '.env')];
  for (const f of secretFiles) {
    if (!existsSync(f)) continue;
    try {
      if (f.endsWith('.json')) {
        const s = JSON.parse(readFileSync(f, 'utf-8'));
        add(s.cloudflare?.accountId);
        add(s.cloudflare?.globalApiKey);
        add(s.cloudflare?.apiToken);
        add(s.gatewayToken);
        add(s.telegram?.botToken);
        add(s.telegram?.chatId);
        add(s.puter?.authToken);
        add(s.render?.sharedSecret);
        for (const [, keys] of Object.entries(s.providers || {})) add(keys);
      } else {
        for (const line of readFileSync(f, 'utf-8').split('\n')) {
          const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/);
          if (m && m[2] && !m[2].startsWith('#')) add(m[2]);
        }
      }
    } catch {}
  }
  return [...known];
}

const TEXT_EXT = new Set(['.js', '.mjs', '.json', '.md', '.txt', '.yml', '.yaml', '.toml', '.example', '.gitignore', '.env', '.html', '.css', '.svg', '.service', '.dockerignore', '.sh']);

function walk(dir, base = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (DENY_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else out.push({ abs: p, rel: relative(base, p) });
  }
  return out;
}

console.log('Preparing a secret-free copy for GitHub\n');

if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'src'), { recursive: true });
mkdirSync(join(OUT, 'scripts'), { recursive: true });

// 1. Source
for (const f of walk(join(ROOT, 'src'))) {
  mkdirSync(dirname(join(OUT, 'src', f.rel)), { recursive: true });
  copyFileSync(f.abs, join(OUT, 'src', f.rel));
}
console.log(`  src/       ${readdirSync(join(OUT, 'src')).length} files`);

// 1b. Render companion service
if (existsSync(join(ROOT, 'render'))) {
  mkdirSync(join(OUT, 'render'), { recursive: true });
  for (const f of walk(join(ROOT, 'render'))) {
    mkdirSync(dirname(join(OUT, 'render', f.rel)), { recursive: true });
    copyFileSync(f.abs, join(OUT, 'render', f.rel));
  }
  console.log(`  render/    ${readdirSync(join(OUT, 'render')).length} files`);
}

// 1c. Localhost Material 3 Command Center UI
if (existsSync(join(ROOT, 'command-center'))) {
  mkdirSync(join(OUT, 'command-center'), { recursive: true });
  for (const f of walk(join(ROOT, 'command-center'))) {
    mkdirSync(dirname(join(OUT, 'command-center', f.rel)), { recursive: true });
    copyFileSync(f.abs, join(OUT, 'command-center', f.rel));
  }
  console.log(`  command-center/ ${readdirSync(join(OUT, 'command-center')).length} files`);
}

// 1d. GitHub templates/workflows, visual assets & cross-platform deploy files
for (const dir of ['.github', 'assets', 'deploy']) {
  if (existsSync(join(ROOT, dir))) {
    mkdirSync(join(OUT, dir), { recursive: true });
    for (const f of walk(join(ROOT, dir))) {
      mkdirSync(dirname(join(OUT, dir, f.rel)), { recursive: true });
      copyFileSync(f.abs, join(OUT, dir, f.rel));
    }
    console.log(`  ${dir}/      ${readdirSync(join(OUT, dir)).length} entries`);
  }
}

// 2. Scripts (curated standalone + deploy + autopilot helpers)
const KEEP_SCRIPTS = new Set([
  'bundle.mjs',
  'command-center.mjs',
  'deploy-and-backup.mjs',
  'deploy-cf.mjs',
  'backup-to-cloudflare.mjs',
  'local-kv.mjs',
  'local-server.mjs',
  'model-autopilot.mjs',
  'nove-pipeline.mjs',
  'probe-keys.mjs',
  'setup.mjs',
  'sync-command-center.mjs',
  'test-gateway.mjs',
  'test-research-upgrades.mjs',
  'env-helper.mjs',
  'prepare-github.mjs'
]);
for (const f of walk(join(ROOT, 'scripts'))) {
  if (!KEEP_SCRIPTS.has(f.rel)) continue;
  copyFileSync(f.abs, join(OUT, 'scripts', f.rel));
}
console.log(`  scripts/   ${readdirSync(join(OUT, 'scripts')).length} files (curated)`);

// 3. Templates, Container Files, Contributing Guide, Security Policy & Render Blueprint
for (const t of ['.gitignore', '.dockerignore', '.env.example', 'Dockerfile', 'docker-compose.yml', 'render.yaml', 'wrangler.toml.example', 'CONTRIBUTING.md', 'SECURITY.md']) {
  if (existsSync(join(ROOT, t))) {
    copyFileSync(join(ROOT, t), join(OUT, t));
    console.log(`  ${t}`);
  }
}
// 4. Public README (kept as README-PUBLIC.md in the source tree so it never
//    picks up local details; published as README.md)
if (existsSync(join(ROOT, 'README-PUBLIC.md'))) {
  copyFileSync(join(ROOT, 'README-PUBLIC.md'), join(OUT, 'README.md'));
  console.log('  README.md');
}

// 4. Secret scan — generic patterns plus every literal value from your local secrets.
const KNOWN = loadKnownSecrets();
console.log(`  known secrets loaded from local config: ${KNOWN.length}`);
const files = walk(OUT);
const hits = [];
for (const f of files) {
  const ext = f.rel.includes('.') ? '.' + f.rel.split('.').pop() : '';
  if (!TEXT_EXT.has(ext)) continue;
  const text = readFileSync(f.abs, 'utf-8');
  // The scanner itself legitimately contains the generic regexes — skip it.
  const isScanner = f.rel.endsWith('prepare-github.mjs');
  for (const { name, re, onlyKnownValues } of SECRET_PATTERNS) {
    const matches = text.match(re) || [];
    if (!matches.length) continue;
    if (onlyKnownValues) {
      // Only flag a hit when the matched text IS one of your literal secret values.
      const leaked = matches.filter(m => KNOWN.includes(m));
      if (leaked.length) hits.push(`${f.rel}: ${name} (${leaked.length} literal secret value(s))`);
    } else if (!isScanner) {
      hits.push(`${f.rel}: ${name} (${matches.length} match${matches.length > 1 ? 'es' : ''})`);
    }
  }
  // Direct substring check against every known literal value.
  if (!isScanner) {
    for (const secret of KNOWN) {
      if (text.includes(secret)) {
        hits.push(`${f.rel}: literal secret value (${secret.slice(0, 6)}...${secret.slice(-4)}, ${secret.length} chars)`);
      }
    }
  }
}

if (hits.length) {
  console.error('\nSECRET SCAN FAILED — refusing to build:');
  for (const h of hits) console.error('  ' + h);
  rmSync(OUT, { recursive: true, force: true });
  process.exit(1);
}
console.log('\n  secret scan: CLEAN (0 matches for keys, tokens, account IDs, emails)');

// 6. package.json
// 6b. MIT license (kept in the source tree so the public repo ships with one)
if (existsSync(join(ROOT, 'LICENSE'))) {
  copyFileSync(join(ROOT, 'LICENSE'), join(OUT, 'LICENSE'));
  console.log('  LICENSE');
}

writeFileSync(join(OUT, 'package.json'), JSON.stringify({
  name: 'sentient-gateway',
  version: '2.1.0',
  private: true,
  type: 'module',
  description: 'Zero-pause free-tier AI inference gateway for Cloudflare Workers, Docker, Linux, macOS, Windows, Raspberry Pi & Termux — 20+ free providers, OpenAI/Anthropic/Responses/MCP compatible.',
  scripts: {
    start: 'node render/server.mjs',
    serve: 'node scripts/local-server.mjs',
    setup: 'node scripts/setup.mjs',
    render: 'node render/server.mjs',
    'command-center': 'node scripts/command-center.mjs',
    autopilot: 'node scripts/model-autopilot.mjs',
    bundle: 'node scripts/bundle.mjs',
    deploy: 'node scripts/deploy-and-backup.mjs',
    'deploy:cf': 'node scripts/deploy-cf.mjs',
    backup: 'node scripts/backup-to-cloudflare.mjs',
    prepare: 'node scripts/prepare-github.mjs',
    test: 'node scripts/test-gateway.mjs',
    'test:unit': 'node scripts/test-research-upgrades.mjs'
  },
  engines: {
    node: '>=18.0.0'
  },
  keywords: [
    'free-ai-inference',
    'cloudflare-workers-ai',
    'ai-gateway',
    'free-llm-api',
    'docker',
    'self-hosted',
    'cross-platform',
    'raspberry-pi',
    'termux',
    'android',
    'opencode',
    'claude-code',
    'openai-compatible',
    'anthropic-compatible',
    'mcp',
    'llm-router'
  ],
  license: 'MIT',
  repository: { 'type': 'git', 'url': 'git+https://github.com/thesentientproject/sentient-inference.git' },
  homepage: 'https://thesentientproject.github.io/'
}, null, 2));
console.log('  package.json');

console.log(`\nReady to push: ${OUT}`);
console.log('Next:');
console.log(`  cd ${OUT}`);
console.log('  git init && git add -A && git commit -m "The Sentient Project — free-tier router with analytics, budgets and Puter.js fallback"');
console.log('  git remote add origin https://github.com/<you>/sentient-gateway.git && git push -u origin main');