/**
 * R10 — Codebase Context / Repo-Map Outline Service.
 *
 * Accepts `{ path, content }[]`, strips accidental secrets via `scrubText`,
 * extracts symbol outlines for JS/TS, Python, Go, Rust, and Markdown, and caches
 * results by content hash in isolate memory.
 */

import { scrubText } from './guardrails.js';

const REPOMAP_CACHE = new Map();
const REPOMAP_CACHE_MAX = 400;

function repomapHash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function detectLanguage(filePath) {
  const p = String(filePath || '').toLowerCase();
  if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(p)) return 'js';
  if (/\.py$/.test(p)) return 'py';
  if (/\.go$/.test(p)) return 'go';
  if (/\.rs$/.test(p)) return 'rs';
  if (/\.(md|mdx)$/.test(p)) return 'md';
  return 'generic';
}

const LANG_MATCHERS = {
  js: [
    { kind: 'class', re: /^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)/ },
    { kind: 'interface', re: /^\s*(?:export\s+)?(?:interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)/ },
    { kind: 'function', re: /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)/ },
    { kind: 'const_fn', re: /^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/ }
  ],
  py: [
    { kind: 'class', re: /^(\s*)class\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\))?:/, nameGroup: 2 },
    { kind: 'function', re: /^(\s*)(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/, nameGroup: 2, sigGroup: 3 }
  ],
  go: [
    { kind: 'struct', re: /^\s*type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(?:struct|interface)\b/ },
    { kind: 'function', re: /^\s*func\s+(?:\([^)]+\)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/ }
  ],
  rs: [
    { kind: 'type', re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|impl)\s+([A-Za-z_][A-Za-z0-9_<>: ]*)/ },
    { kind: 'function', re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/ }
  ],
  md: [
    { kind: 'heading', re: /^(#{1,3})\s+(.+?)\s*$/, nameGroup: 2 }
  ]
};

/**
 * Extracts symbol definitions from a single file and caches by content hash.
 */
export function extractFileOutline(filePath, rawContent) {
  const path = String(filePath || 'unknown').slice(0, 300);
  const { text: clean, redacted } = scrubText(String(rawContent || ''));
  const lang = detectLanguage(path);
  const hash = `${lang}:${repomapHash(clean)}`;

  const cached = REPOMAP_CACHE.get(hash);
  if (cached) {
    return { path, language: lang, hash, lineCount: cached.lineCount, symbols: cached.symbols, redacted, cached: true };
  }

  const lines = clean.split(/\r?\n/);
  const matchers = LANG_MATCHERS[lang] || [];
  const symbols = [];
  for (let i = 0; i < lines.length && symbols.length < 150; i++) {
    const line = lines[i];
    if (line.length > 400) continue;
    for (const m of matchers) {
      const hit = line.match(m.re);
      if (!hit) continue;
      const nameIdx = m.nameGroup || 1;
      const sigIdx = m.sigGroup || (m.kind === 'function' ? 2 : 0);
      const name = String(hit[nameIdx] || '').trim().slice(0, 80);
      if (!name) break;
      const sig = sigIdx && hit[sigIdx] !== undefined ? `(${String(hit[sigIdx]).trim().slice(0, 60)})` : '';
      symbols.push({ line: i + 1, kind: m.kind, name, ...(sig ? { signature: sig } : {}) });
      break;
    }
  }

  if (REPOMAP_CACHE.size >= REPOMAP_CACHE_MAX) {
    const firstKey = REPOMAP_CACHE.keys().next().value;
    if (firstKey) REPOMAP_CACHE.delete(firstKey);
  }
  REPOMAP_CACHE.set(hash, { lineCount: lines.length, symbols });
  return { path, language: lang, hash, lineCount: lines.length, symbols, redacted, cached: false };
}

/**
 * Builds a structured + compact text repo map across up to 80 files.
 */
export function buildRepoMap(files = [], opts = {}) {
  const list = Array.isArray(files) ? files.slice(0, 80) : [];
  const maxChars = Math.min(40000, Math.max(500, Number(opts.maxChars || 12000)));
  const outlines = [];
  const textLines = [];
  let chars = 0;

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const out = extractFileOutline(item.path || item.name, item.content || '');
    outlines.push(out);
    const header = `${out.path} (${out.language}, ${out.lineCount}L)`;
    const symLines = out.symbols.map(s => `  L${s.line}: ${s.kind} ${s.name}${s.signature || ''}`);
    const block = symLines.length ? `${header}\n${symLines.join('\n')}` : `${header}\n  (no top-level symbols)`;
    if (chars + block.length + 2 <= maxChars) {
      textLines.push(block);
      chars += block.length + 2;
    }
  }

  return {
    ok: true,
    fileCount: outlines.length,
    symbolCount: outlines.reduce((acc, f) => acc + f.symbols.length, 0),
    outlines,
    repoMap: textLines.join('\n\n')
  };
}
