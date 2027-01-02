/**
 * Agent tool definitions, web retrieval, and storage runtimes for the clean
 * Sentient Inference core.
 *
 * The gateway never executes model-supplied code. Tools are bounded functions:
 * web search/fetch, confined file read/write/edit/list/move/delete, key/value
 * storage, and (local runtimes only) an allowlisted, non-shell command runner.
 *
 * Cloudflare Workers get web tools plus KV-backed virtual files and stores.
 * Local Node / Docker / InstaBox get real workspace files and optional CLI exec.
 */
import { errorResponse, jsonResponse } from './http.js';

export const AGENT_TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the public web for current or factual information. Returns titles, URLs, and snippets. Use before answering anything time-sensitive or not reliably in the model training data.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', description: 'Specific search query' },
          max_results: { type: 'integer', description: 'Number of results (1-10), default 5', minimum: 1, maximum: 10 }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'web_fetch',
      description: 'Fetch one public http/https page and return its title and readable text. Use to read a URL returned by web_search or a source the user gave.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          url: { type: 'string', description: 'Public http/https URL' },
          max_chars: { type: 'integer', description: 'Maximum characters of text to return, default 8000', minimum: 500, maximum: 30000 }
        },
        required: ['url']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'file_read',
      description: 'Read a text file inside the agent workspace. Relative paths are resolved from the workspace root.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', description: 'Workspace-relative or absolute-in-workspace path' },
          max_chars: { type: 'integer', description: 'Maximum characters to return, default 20000', minimum: 100, maximum: 200000 }
        },
        required: ['path']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'file_write',
      description: 'Create or overwrite a text file in the agent workspace, or append when append is true. Parent directories are created.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', description: 'Workspace-relative or absolute-in-workspace path' },
          content: { type: 'string', description: 'Text content to write' },
          append: { type: 'boolean', description: 'Append instead of overwrite (default false)' }
        },
        required: ['path', 'content']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'file_edit',
      description: 'Replace old_string with new_string inside a workspace file. Exactly one match by default; set replace_all to change every match.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string' },
          old_string: { type: 'string' },
          new_string: { type: 'string' },
          replace_all: { type: 'boolean', description: 'Replace every occurrence (default false)' }
        },
        required: ['path', 'old_string', 'new_string']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'file_list',
      description: 'List files and directories inside the agent workspace.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string', description: 'Workspace-relative directory, default root' },
          recursive: { type: 'boolean', description: 'Recurse into subdirectories (default false)' },
          max_entries: { type: 'integer', description: 'Maximum entries to return, default 200', minimum: 1, maximum: 1000 }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'file_move',
      description: 'Move or rename a file or directory inside the workspace.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          from: { type: 'string' },
          to: { type: 'string' }
        },
        required: ['from', 'to']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'file_delete',
      description: 'Delete a file or empty directory inside the workspace. This is irreversible.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string' },
          recursive: { type: 'boolean', description: 'Delete a non-empty directory too (default false)' }
        },
        required: ['path']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'store_get',
      description: 'Read a key/value agent note. Use for small durable facts, notes, or checkpoints that should survive requests.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          namespace: { type: 'string', description: 'Storage namespace, default agent' },
          key: { type: 'string' }
        },
        required: ['key']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'store_put',
      description: 'Write a small text value to key/value storage. Values are capped at 128 KB.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          namespace: { type: 'string', description: 'Storage namespace, default agent' },
          key: { type: 'string' },
          value: { type: 'string' }
        },
        required: ['key', 'value']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'store_delete',
      description: 'Delete a key/value agent note.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          namespace: { type: 'string', description: 'Storage namespace, default agent' },
          key: { type: 'string' }
        },
        required: ['key']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'exec',
      description: 'Run an allowlisted command in the agent workspace on local Node/Docker/InstaBox runtimes. No shell is used. Commands outside the allowlist or outside the workspace are rejected. Not available on Cloudflare Workers.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          command: { type: 'string', description: 'Command line, e.g. "ls -la" or "node --version" only if allowlisted' },
          cwd: { type: 'string', description: 'Working directory inside the workspace, default root' },
          timeout_ms: { type: 'integer', description: 'Timeout in ms, default 10000, max 30000' }
        },
        required: ['command']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'memory_search',
      description: 'Search persistent workspace memories saved across previous sessions.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', description: 'Keywords or phrase to recall' },
          limit: { type: 'integer', description: 'Max memories to return (1-20), default 5', minimum: 1, maximum: 20 }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'memory_save',
      description: 'Save a durable fact or user preference to persistent workspace memory (secrets are automatically redacted).',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', description: 'Concise factual memory (max 1500 chars)' },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional short tags for recall'
          }
        },
        required: ['text']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'memory_delete',
      description: 'Delete a persistent workspace memory entry by id.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string', description: 'Memory id returned by memory_search or memory_save' }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'spawn_subagent',
      description: 'Delegate a focused, read-only subtask to a bounded child agent (max depth 1) and receive its concise answer.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          task: { type: 'string', description: 'Clear scoped task description for the subagent' },
          model: { type: 'string', description: 'Optional model override (defaults to parent model or auto)' },
          max_steps: { type: 'integer', description: 'Max steps for subagent (capped at 3 on cloud, 8 on local)', minimum: 1, maximum: 8 }
        },
        required: ['task']
      }
    }
  }
];

export const AGENT_TOOL_NAMES = new Set(AGENT_TOOL_DEFINITIONS.map(t => t.function.name));

// Phase-1 read-only policy: everything not listed here is a mutation and is
// withheld from the model (and rejected if it asks for it by name).
export const READ_ONLY_AGENT_TOOL_NAMES = new Set([
  'web_search',
  'web_fetch',
  'file_read',
  'file_list',
  'store_get',
  'memory_search',
  'spawn_subagent'
]);

export const MUTATING_AGENT_TOOL_NAMES = new Set([
  'file_write',
  'file_edit',
  'file_move',
  'file_delete',
  'store_put',
  'store_delete',
  'exec',
  'memory_save',
  'memory_delete'
]);

export const TOOL_RISK_LEVELS = {
  web_search: 'read',
  web_fetch: 'read',
  file_read: 'read',
  file_list: 'read',
  store_get: 'read',
  memory_search: 'read',
  spawn_subagent: 'read',
  file_write: 'reversible',
  file_edit: 'reversible',
  file_move: 'reversible',
  store_put: 'reversible',
  memory_save: 'reversible',
  file_delete: 'consequential',
  store_delete: 'consequential',
  exec: 'consequential',
  memory_delete: 'consequential'
};

export function filterReadOnlyAgentTools(definitions = AGENT_TOOL_DEFINITIONS) {
  return definitions.filter(tool => READ_ONLY_AGENT_TOOL_NAMES.has(tool.function.name));
}

const DEFAULT_MAX_TOOL_OUTPUT = 12000;
const MAX_FILE_BYTES = 1024 * 1024;
const encoder = new TextEncoder();
export const byteLength = (text) => encoder.encode(String(text)).length;
const MAX_STORE_VALUE = 128 * 1024;
const SECRET_SEGMENTS = new Set(['.env', '.secrets', '.secrets.local.json']);
const SECRET_PREFIXES = ['.env.', '.secrets.'];
const SECRET_SUFFIXES = ['.pem', '.key', '.p12', '.pfx'];

export function truncateText(text, max = DEFAULT_MAX_TOOL_OUTPUT) {
  const value = typeof text === 'string' ? text : String(text ?? '');
  return value.length <= max ? value : `${value.slice(0, max)}\n\n[truncated ${value.length - max} chars]`;
}

function decodePathRepeated(value) {
  let current = String(value ?? '');
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}

function isProtectedSecretSegment(part) {
  const lower = String(part || '').toLowerCase();
  return SECRET_SEGMENTS.has(lower) ||
    SECRET_PREFIXES.some(prefix => lower.startsWith(prefix)) ||
    SECRET_SUFFIXES.some(suffix => lower.endsWith(suffix));
}

export function normalizeWorkspacePath(input, { allowAbsolute = true } = {}) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Path is required');
  const raw = input.trim();
  if (raw.includes('\0')) throw new Error('Invalid path');
  const decoded = decodePathRepeated(raw);
  if (decoded.includes('\0')) throw new Error('Invalid path');

  const checkParts = (candidate) => {
    let p = allowAbsolute && candidate.startsWith('/') ? candidate.replace(/^\/+/, '') : candidate;
    p = p.replace(/\\/g, '/');
    const parts = p.split('/').filter(Boolean);
    if (parts.includes('..')) throw new Error('Path escapes the agent workspace');
    if (parts.some(isProtectedSecretSegment)) {
      throw new Error('Access denied: protected credential or key file');
    }
    return parts;
  };

  if (decoded !== raw) {
    checkParts(decoded);
  }
  const parts = checkParts(raw);
  return parts.join('/');
}

export function parseJsonToolCall(content) {
  if (typeof content !== 'string') return null;
  let text = content.trim();
  if (!text) return null;
  if (text.startsWith('```')) {
    const match = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
    if (match) text = match[1].trim();
  }
  if (!text.startsWith('{') && !text.startsWith('[')) return null;
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  const normalize = (value) => {
    if (!value || typeof value !== 'object') return null;
    const name = value.tool || value.name || value.function?.name;
    if (!AGENT_TOOL_NAMES.has(String(name))) return null;
    let args = value.arguments ?? value.args ?? value.input ?? value.function?.arguments ?? {};
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch { return null; }
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
    return { name: String(name), args };
  };
  if (Array.isArray(data)) return data.map(normalize).filter(Boolean);
  if (data.tools) return (Array.isArray(data.tools) ? data.tools : []).map(normalize).filter(Boolean);
  const single = normalize(data);
  return single ? [single] : null;
}

const ZERO_WIDTH_CHAR_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;

export function sanitizeUntrustedText(input) {
  return String(input ?? '')
    .replace(ZERO_WIDTH_CHAR_RE, '')
    .replace(HTML_COMMENT_RE, ' ');
}

function escapeXmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function wrapUntrustedData(source, meta = {}, content = '') {
  const attrs = Object.entries(meta || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => ` ${k.replace(/[^a-zA-Z0-9_-]/g, '_')}="${escapeXmlAttr(sanitizeUntrustedText(v))}"`)
    .join('');
  const cleaned = sanitizeUntrustedText(content)
    .replace(/<(\/?)untrusted_data\b/gi, '&lt;$1untrusted_data');
  return `<untrusted_data source="${escapeXmlAttr(source)}"${attrs}>\n${cleaned}\n</untrusted_data>`;
}

function decodeEntities(input) {
  return sanitizeUntrustedText(String(input))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function stripHtml(html) {
  return sanitizeUntrustedText(String(html))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\/(?:p|div|li|tr|h[1-6]|section|article)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(ZERO_WIDTH_CHAR_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTitle(html) {
  const cleaned = sanitizeUntrustedText(String(html));
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(cleaned);
  return match ? decodeEntities(match[1]).slice(0, 300) : '';
}

const MAX_FETCH_REDIRECTS = 5;

export async function webFetch(url, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    maxChars = 8000,
    timeoutMs = 15000,
    maxBytes = 1024 * 1024,
    signal = null
  } = options;
  let parsed;
  try { parsed = new URL(String(url)); } catch { return { ok: false, error: 'Invalid URL' }; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only http/https URLs are supported' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URL points to a blocked credentialed address' };
  }
  if (!isPublicUrl(parsed)) return { ok: false, error: 'URL points to a blocked internal or private address' };

  const controller = new AbortController();
  const onOuterAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) onOuterAbort();
    else signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    let currentUrl = parsed;
    let res = null;
    for (let hop = 0; hop <= MAX_FETCH_REDIRECTS; hop++) {
      if (currentUrl.username || currentUrl.password) {
        return { ok: false, error: 'URL points to a blocked credentialed address' };
      }
      if (currentUrl.protocol !== 'https:' && currentUrl.protocol !== 'http:') {
        return { ok: false, error: 'Only http/https URLs are supported' };
      }
      if (!isPublicUrl(currentUrl)) {
        return { ok: false, error: 'URL points to a blocked internal or private address' };
      }
      res = await fetchImpl(currentUrl, {
        headers: {
          'user-agent': 'SentientInferenceAgent/1.0 (+https://github.com/thesentientproject/sentient-inference)',
          'accept': 'text/html,application/json,text/plain,*/*'
        },
        signal: controller.signal,
        redirect: 'manual'
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        try { await res.body?.cancel?.(); } catch {}
        if (!location) {
          return { ok: false, error: `HTTP ${res.status} redirect missing Location header` };
        }
        if (hop >= MAX_FETCH_REDIRECTS) {
          return { ok: false, error: `Too many redirects (max ${MAX_FETCH_REDIRECTS})` };
        }
        let nextUrl;
        try { nextUrl = new URL(location, currentUrl); } catch {
          return { ok: false, error: 'Invalid redirect Location URL' };
        }
        if (nextUrl.username || nextUrl.password) {
          return { ok: false, error: 'Redirect target points to a blocked credentialed address' };
        }
        if ((nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') || !isPublicUrl(nextUrl)) {
          return { ok: false, error: 'Redirect target points to a blocked internal or private address' };
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }
    if (!res.ok) return { ok: false, error: `HTTP ${res.status} ${res.statusText || ''}`.trim() };
    const contentType = res.headers.get('content-type') || '';
    if (/application\/pdf|application\/octet-stream/i.test(contentType)) {
      return { ok: false, error: 'Binary or PDF content is not supported by web_fetch; search for a text page instead' };
    }
    const reader = res.body?.getReader?.();
    const chunks = [];
    let total = 0;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        chunks.push(value);
        if (total >= maxBytes) { try { reader.cancel(); } catch {} break; }
      }
    } else {
      const text = await res.text();
      chunks.push(new TextEncoder().encode(text.slice(0, maxBytes)));
    }
    const rawLength = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    const merged = new Uint8Array(rawLength);
    let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
    const raw = new TextDecoder().decode(merged);
    let title = '';
    let text;
    if (/json/i.test(contentType)) {
      try { text = sanitizeUntrustedText(JSON.stringify(JSON.parse(raw), null, 2)); } catch { text = sanitizeUntrustedText(raw); }
    } else if (/html|xml/i.test(contentType)) {
      title = extractTitle(raw);
      text = stripHtml(raw);
    } else {
      text = sanitizeUntrustedText(raw);
    }
    const finalUrl = res.url || String(currentUrl);
    return {
      ok: true,
      url: finalUrl,
      finalUrl,
      status: res.status,
      contentType,
      title,
      text: truncateText(text, maxChars)
    };
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'Request timed out' : (err?.message || String(err)) };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onOuterAbort);
  }
}

function isPublicIpv4Octets(octets) {
  if (!Array.isArray(octets) || octets.length !== 4) return false;
  if (octets.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 168) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a >= 224) return false;
  return true;
}

function parseIpv6ToGroups(raw) {
  const addr = String(raw || '').toLowerCase();
  if (!addr || addr.includes('%')) return null;
  const parts = addr.split('::');
  if (parts.length > 2) return null;

  const parseSegmentList = (seg) => {
    if (!seg) return [];
    const tokens = seg.split(':');
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!tok) return null;
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tok);
        if (!ipv4) return null;
        const octets = ipv4.slice(1).map(Number);
        if (octets.some(n => n > 255)) return null;
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  if (parts.length === 1) {
    const groups = parseSegmentList(parts[0]);
    return groups && groups.length === 8 ? groups : null;
  }
  const left = parseSegmentList(parts[0]);
  const right = parseSegmentList(parts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function isPublicIpv6Groups(groups) {
  if (!Array.isArray(groups) || groups.length !== 8) return false;
  const allZeroExceptLast = groups.slice(0, 7).every(g => g === 0);
  if (allZeroExceptLast && (groups[7] === 0 || groups[7] === 1)) return false; // :: and ::1
  const g0 = groups[0];
  if ((g0 & 0xfe00) === 0xfc00) return false; // fc00::/7 ULA
  if ((g0 & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((g0 & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  if (g0 === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return false; // 100::/64 discard
  // ::ffff:0:0/96 (IPv4-mapped) or ::0:0/96 (IPv4-compatible)
  const prefix5Zero = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0;
  if (prefix5Zero && (groups[5] === 0xffff || groups[5] === 0x0000)) {
    const octets = [(groups[6] >> 8) & 0xff, groups[6] & 0xff, (groups[7] >> 8) & 0xff, groups[7] & 0xff];
    return isPublicIpv4Octets(octets);
  }
  // NAT64 local-use 64:ff9b:1::/48 and well-known 64:ff9b::/96
  if (g0 === 0x0064 && groups[1] === 0xff9b) {
    if (groups[2] === 1) return false;
    if (groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0) {
      const octets = [(groups[6] >> 8) & 0xff, groups[6] & 0xff, (groups[7] >> 8) & 0xff, groups[7] & 0xff];
      return isPublicIpv4Octets(octets);
    }
  }
  return true;
}

export function isPublicUrl(url) {
  let parsed = url;
  if (typeof url === 'string') {
    try { parsed = new URL(url); } catch { return false; }
  }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return false;
  if (parsed.username || parsed.password) return false;
  const host = String(parsed.hostname || '').toLowerCase();
  if (!host) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    ['169.254.169.254', 'metadata.google.internal', 'metadata.google.com', 'metadata', 'instance-data'].includes(host)
  ) {
    return false;
  }
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return false;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    return isPublicIpv4Octets(ipv4.slice(1).map(Number));
  }
  if (host.includes(':')) {
    // Reject unbracketed IPv6 hostnames in URLs
    if (!host.startsWith('[') || !host.endsWith(']')) return false;
    const groups = parseIpv6ToGroups(host.slice(1, -1));
    return isPublicIpv6Groups(groups);
  }
  return true;
}

export async function webSearch(query, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    maxResults = 5,
    timeoutMs = 15000
  } = options;
  const limit = Math.max(1, Math.min(10, Number(maxResults) || 5));
  const attempts = [
    `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`
  ];
  let lastError = null;
  for (const url of attempts) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      const res = await fetchImpl(url, {
        headers: {
          'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
          'accept': 'text/html,application/xhtml+xml'
        },
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) { lastError = new Error(`HTTP ${res.status}`); continue; }
      const html = await res.text();
      const results = parseDuckResults(html, limit);
      if (results.length) return { ok: true, query, results, source: 'duckduckgo' };
      lastError = new Error('No results parsed');
    } catch (err) {
      lastError = err;
    }
  }

  // Wikipedia is a dependable keyless fallback for factual queries.
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=${limit}&prop=snippet&exintro=1`;
    const res = await fetchImpl(url, { headers: { 'user-agent': 'SentientInferenceAgent/1.0' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const results = (data?.query?.search || []).map(item => ({
      title: decodeEntities(item.title || ''),
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(item.title).replace(/ /g, '_'))}`,
      snippet: decodeEntities(String(item.snippet || '').replace(/<[^>]+>/g, '')),
      source: 'wikipedia'
    }));
    if (results.length) return { ok: true, query, results, source: 'wikipedia' };
    lastError = new Error('No results');
  } catch (err) {
    lastError = err;
  }
  return { ok: false, error: `Web search failed: ${lastError?.message || 'no results'}` };
}

function parseDuckResults(html, limit) {
  const blocks = String(html).split(/<a\b[^>]*rel="nofollow"/i).slice(1);
  const results = [];
  for (const block of blocks) {
    if (results.length >= limit) break;
    const hrefMatch = /href="([^"]+)"/i.exec(block);
    if (!hrefMatch) continue;
    let href = hrefMatch[1].replace(/&amp;/g, '&');
    try {
      if (href.startsWith('//')) href = `https:${href}`;
      const parsed = new URL(href.startsWith('http') ? href : `https://lite.duckduckgo.com/${href}`);
      const target = parsed.searchParams.get('uddg') || href;
      if (!/^https?:\/\//i.test(target)) continue;
      if (/^(https?:\/\/(?:www\.)?duckduckgo\.com\/)/i.test(target)) continue;
      const title = decodeEntities((/<[^>]*>([\s\S]*?)<\/a>/i.exec(block)?.[1] || ''));
      if (!title) continue;
      const snippet = decodeEntities(block.replace(/^[\s\S]*?<\/a>/i, ' ')).slice(0, 500);
      results.push({ title: title.slice(0, 300), url: target, snippet: snippet.slice(0, 500), source: 'duckduckgo' });
    } catch { /* skip malformed links */ }
  }
  return results;
}

function kvKey(prefix, ns, key) {
  return `${prefix}store:${String(ns || 'agent').replace(/[^a-zA-Z0-9_-]/g, '_')}:${String(key).replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
}

export const MAX_WORKSPACE_BYTES = 10 * 1024 * 1024; // 10 MB per workspace virtual filesystem cap

export function createKvRuntime(kv, options = {}) {
  const prefix = options.prefix || 'agent:';
  const filePrefix = `${prefix}fs:`;
  const maxFileBytes = options.maxFileBytes || MAX_FILE_BYTES;
  const maxWorkspaceBytes = Number.isFinite(Number(options.maxWorkspaceBytes))
    ? Math.max(1, Number(options.maxWorkspaceBytes))
    : MAX_WORKSPACE_BYTES;
  const maxStoreValue = options.maxStoreValue || MAX_STORE_VALUE;

  const kvPath = (rel) => `${filePrefix}${rel}`;

  async function measureWorkspaceBytes(excludeKey = null) {
    let total = 0;
    if (typeof kv.list !== 'function') return 0;
    let cursor = undefined;
    for (let page = 0; page < 20; page++) {
      const listed = await kv.list({ prefix: filePrefix, limit: 1000, ...(cursor ? { cursor } : {}) });
      for (const item of listed?.keys || []) {
        if (excludeKey && item.name === excludeKey) continue;
        const metaSize = Number(item.metadata?.size);
        if (Number.isFinite(metaSize) && metaSize >= 0) {
          total += metaSize;
        } else {
          const val = await kv.get(item.name);
          if (val !== null) total += byteLength(String(val));
        }
      }
      if (!listed?.cursor || listed?.list_complete !== false) break;
      cursor = listed.cursor;
    }
    return total;
  }

  async function assertWorkspaceQuota(targetKey, nextBytes) {
    const otherBytes = await measureWorkspaceBytes(targetKey);
    if (otherBytes + nextBytes > maxWorkspaceBytes) {
      const err = new Error(`Workspace virtual file quota exceeded (${otherBytes + nextBytes} > ${maxWorkspaceBytes} bytes)`);
      err.code = 'workspace_quota_exceeded';
      err.status = 413;
      throw err;
    }
  }

  return {
    kind: 'kv',
    async webSearch(query, opts) { return webSearch(query, { ...opts, fetchImpl: options.fetchImpl }); },
    async webFetch(url, opts) { return webFetch(url, { ...opts, fetchImpl: options.fetchImpl }); },

    async readFile(p, maxChars = 20000) {
      const rel = normalizeWorkspacePath(p);
      const value = await kv.get(kvPath(rel));
      if (value === null) throw new Error(`File not found: ${rel}`);
      const text = String(value);
      if (byteLength(text) > maxFileBytes) throw new Error(`File too large: ${rel}`);
      return truncateText(text, maxChars);
    },

    async writeFile(p, content, append = false) {
      const rel = normalizeWorkspacePath(p);
      const text = String(content ?? '');
      if (byteLength(text) > maxFileBytes) throw new Error(`File too large (max ${maxFileBytes} bytes)`);
      const key = kvPath(rel);
      const existing = append ? await kv.get(key) : null;
      const next = append ? `${existing ?? ''}${text}` : text;
      const nextBytes = byteLength(next);
      if (nextBytes > maxFileBytes) throw new Error(`File too large (max ${maxFileBytes} bytes)`);
      await assertWorkspaceQuota(key, nextBytes);
      await kv.put(key, next, { metadata: { size: nextBytes, contentType: 'text/plain' } });
      return { path: rel, bytes: nextBytes, append };
    },

    async editFile(p, oldString, newString, replaceAll = false) {
      const rel = normalizeWorkspacePath(p);
      const current = await kv.get(kvPath(rel));
      if (current === null) throw new Error(`File not found: ${rel}`);
      const text = String(current);
      if (!text.includes(oldString)) throw new Error(`Text not found in ${rel}`);
      const next = replaceAll ? text.split(oldString).join(newString) : text.replace(oldString, newString);
      const nextBytes = byteLength(next);
      if (nextBytes > maxFileBytes) throw new Error(`File too large (max ${maxFileBytes} bytes)`);
      await assertWorkspaceQuota(kvPath(rel), nextBytes);
      await kv.put(kvPath(rel), next, { metadata: { size: nextBytes, contentType: 'text/plain' } });
      return { path: rel, replacements: replaceAll ? text.split(oldString).length - 1 : 1 };
    },

    async listDir(p = '', { recursive = false, maxEntries = 200 } = {}) {
      const base = normalizeWorkspacePath(p || '', { allowAbsolute: false }) || '';
      const prefix = filePrefix + base + (base ? '/' : '');
      const listed = await kv.list({ prefix, limit: 1000 });
      const entries = [];
      const dirs = new Set(base ? [base] : ['.']);
      for (const item of listed.keys || []) {
        const rel = item.name.slice(filePrefix.length);
        if (!rel) continue;
        if (!recursive) {
          if (rel.split('/').length > 1) continue;
          entries.push({ path: rel, type: 'file', size: item.metadata?.size });
        } else {
          const parts = rel.split('/');
          for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
          entries.push({ path: rel, type: 'file', size: item.metadata?.size });
        }
        if (entries.length + dirs.size >= maxEntries) break;
      }
      if (!base) for (const dir of dirs) entries.push({ path: dir, type: 'dir' });
      if (entries.length > maxEntries) entries.length = maxEntries;
      entries.sort((a, b) => a.path.localeCompare(b.path));
      return entries;
    },

    async movePath(from, to) {
      const src = normalizeWorkspacePath(from);
      const dest = normalizeWorkspacePath(to);
      const value = await kv.get(kvPath(src));
      if (value === null) throw new Error(`Not found: ${src}`);
      if (dest.split('/').length > src.split('/').length) {
        // Moving into a directory is not represented in KV; require explicit rename.
        throw new Error('Destination must be a file path in KV mode; use a rename path');
      }
      const valueBytes = byteLength(String(value));
      await assertWorkspaceQuota(kvPath(src), valueBytes);
      await kv.put(kvPath(dest), value, { metadata: { size: valueBytes, contentType: 'text/plain' } });
      await kv.delete(kvPath(src));
      return { from: src, to: dest };
    },

    async deletePath(p, recursive = false) {
      const rel = normalizeWorkspacePath(p);
      if (recursive) {
        const listed = await kv.list({ prefix: kvPath(rel + '/'), limit: 1000 });
        for (const item of listed.keys || []) await kv.delete(item.name);
      }
      await kv.delete(kvPath(rel));
      return { path: rel };
    },

    async storeGet(ns, key) {
      const value = await kv.get(kvKey(prefix, ns, key));
      return value === null ? null : String(value);
    },
    async storePut(ns, key, value) {
      const text = String(value ?? '');
      if (text.length > maxStoreValue) throw new Error(`Value too large (max ${maxStoreValue} chars)`);
      await kv.put(kvKey(prefix, ns, key), text, { metadata: { contentType: 'text/plain' } });
      return { namespace: ns || 'agent', key, bytes: byteLength(text) };
    },
    async storeDelete(ns, key) {
      await kv.delete(kvKey(prefix, ns, key));
      return { namespace: ns || 'agent', key, deleted: true };
    },

    async exec() {
      return { ok: false, error: 'CLI execution is not available on Cloudflare Workers. Use file_*, web_*, and store_* here, or run the gateway on local Node/Docker/InstaBox.' };
    }
  };
}

export async function createToolRuntime(env, store, options = {}) {
  if (env?.__AGENT_RUNTIME) return env.__AGENT_RUNTIME;
  if (!env?.GATEWAY_KV) throw new Error('No agent storage runtime available');
  return createKvRuntime(env.GATEWAY_KV, {
    prefix: options.prefix || env.AGENT_STORE_PREFIX || 'agent:',
    fetchImpl: options.fetchImpl,
    maxFileBytes: options.maxFileBytes,
    maxWorkspaceBytes: options.maxWorkspaceBytes || Number(env.AGENT_WORKSPACE_MAX_BYTES) || undefined
  });
}

export async function runToolCall(runtime, name, args, options = {}) {
  const maxOutput = options.maxOutput || DEFAULT_MAX_TOOL_OUTPUT;
  const limit = (value, fallback) => Number.isFinite(Number(value)) ? Math.max(1, Number(value)) : fallback;
  const wrap = options.wrapUntrusted !== false;
  try {
    switch (name) {
      case 'web_search': {
        const searchFn = typeof options.searchRunner === 'function'
          ? options.searchRunner
          : (q, opts) => runtime.webSearch(q, opts);
        const result = await searchFn(String(args.query || ''), {
          maxResults: limit(args.max_results, 5),
          timeoutMs: options.fetchTimeoutMs || 15000,
          signal: options.signal
        });
        if (!result.ok) return { ok: false, error: result.error };
        const lines = [`Web search for: ${result.query} (source: ${result.source})`];
        for (const item of result.results || []) {
          lines.push(`- ${item.title}\n  ${item.url}\n  ${item.snippet}`.trim());
        }
        const raw = truncateText(lines.join('\n'), maxOutput);
        return {
          ok: true,
          output: wrap ? wrapUntrustedData('web_search', { query: result.query, source: result.source }, raw) : raw
        };
      }
      case 'web_fetch': {
        const result = await runtime.webFetch(String(args.url || ''), {
          maxChars: limit(args.max_chars, 8000),
          timeoutMs: options.fetchTimeoutMs || 15000,
          signal: options.signal
        });
        if (!result.ok) return { ok: false, error: result.error };
        const header = [`Fetched: ${result.finalUrl || result.url}`, `Title: ${result.title || '(none)'}`, `Content-Type: ${result.contentType || 'text/plain'}`, ''];
        const raw = truncateText(header.concat(result.text).join('\n'), maxOutput);
        return {
          ok: true,
          output: wrap ? wrapUntrustedData('web_fetch', { url: result.finalUrl || result.url }, raw) : raw
        };
      }
      case 'file_read': {
        const text = await runtime.readFile(String(args.path), limit(args.max_chars, 20000));
        const raw = truncateText(text, maxOutput);
        return {
          ok: true,
          output: wrap ? wrapUntrustedData('file_read', { path: String(args.path || '') }, raw) : raw
        };
      }
      case 'file_write': {
        const result = await runtime.writeFile(String(args.path), String(args.content ?? ''), Boolean(args.append));
        return { ok: true, output: `Wrote ${result.path} (${result.bytes} bytes${result.append ? ', appended' : ''})` };
      }
      case 'file_edit': {
        const result = await runtime.editFile(String(args.path), String(args.old_string), String(args.new_string), Boolean(args.replace_all));
        return { ok: true, output: `Updated ${result.path} (${result.replacements} replacement${result.replacements === 1 ? '' : 's'})` };
      }
      case 'file_list': {
        const entries = await runtime.listDir(String(args.path || ''), {
          recursive: Boolean(args.recursive),
          maxEntries: limit(args.max_entries, 200)
        });
        if (!entries.length) return { ok: true, output: `(empty: ${args.path || 'workspace root'})` };
        const lines = entries.map(item => `${item.type === 'dir' ? 'd' : 'f'} ${item.path}${item.size !== undefined ? ` (${item.size} bytes)` : ''}`);
        return { ok: true, output: truncateText(lines.join('\n'), maxOutput) };
      }
      case 'file_move': {
        const result = await runtime.movePath(String(args.from), String(args.to));
        return { ok: true, output: `Moved ${result.from} -> ${result.to}` };
      }
      case 'file_delete': {
        const result = await runtime.deletePath(String(args.path), Boolean(args.recursive));
        return { ok: true, output: `Deleted ${result.path}` };
      }
      case 'store_get': {
        const value = await runtime.storeGet(args.namespace || 'agent', String(args.key));
        return value === null ? { ok: true, output: '(not set)' } : { ok: true, output: truncateText(value, maxOutput) };
      }
      case 'store_put': {
        const result = await runtime.storePut(args.namespace || 'agent', String(args.key), String(args.value ?? ''));
        return { ok: true, output: `Stored ${result.namespace}/${result.key} (${result.bytes} bytes)` };
      }
      case 'store_delete': {
        const result = await runtime.storeDelete(args.namespace || 'agent', String(args.key));
        return { ok: true, output: `Deleted ${result.namespace}/${result.key}` };
      }
      case 'exec': {
        const result = await runtime.exec({
          command: String(args.command || ''),
          cwd: args.cwd ? String(args.cwd) : undefined,
          timeoutMs: limit(args.timeout_ms, 10000),
          signal: options.signal
        });
        if (!result.ok) return { ok: false, error: result.error || String(result.output || 'command failed') };
        return { ok: true, output: truncateText(result.output || '', maxOutput) };
      }
      case 'memory_search':
      case 'memory_save':
      case 'memory_delete':
      case 'spawn_subagent':
        return { ok: false, error: `Tool "${name}" requires the unified agent runtime (/v1/agent)` };
      default:
        return { ok: false, error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    return {
      ok: false,
      error: err?.message || String(err),
      ...(err?.code ? { code: err.code } : {}),
      ...(err?.status ? { status: err.status } : {})
    };
  }
}

export function newToolCallId() {
  return `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeNativeCall(call) {
  const name = call?.function?.name || call?.name;
  let raw = call?.function?.arguments ?? call?.arguments ?? {};
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { raw = {}; }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
  return { id: call?.id || newToolCallId(), name: String(name || ''), args: raw };
}

export function agentRuntimePolicy(env = {}) {
  return {
    maxSteps: Math.max(1, Math.min(32, Number(env.AGENT_MAX_STEPS) || 8)),
    maxToolCalls: Math.max(1, Math.min(100, Number(env.AGENT_MAX_TOOL_CALLS) || 12)),
    maxToolOutputChars: Math.max(500, Math.min(50000, Number(env.AGENT_TOOL_OUTPUT_CHARS) || DEFAULT_MAX_TOOL_OUTPUT)),
    fetchTimeoutMs: Math.max(1000, Math.min(120000, Number(env.AGENT_FETCH_TIMEOUT_MS) || 15000)),
    execEnabled: env.AGENT_EXEC_ENABLED === undefined ? true : String(env.AGENT_EXEC_ENABLED) === '1',
    execAllowlist: String(env.AGENT_EXEC_ALLOWLIST || 'pwd,ls,cat,head,tail,wc,grep,jq,echo').split(',').map(s => s.trim()).filter(Boolean),
    execTimeoutMs: Math.max(1000, Math.min(30000, Number(env.AGENT_EXEC_TIMEOUT_MS) || 10000)),
    execMaxOutputChars: Math.max(1000, Math.min(100000, Number(env.AGENT_EXEC_MAX_OUTPUT_CHARS) || 20000)),
    stepDelayMs: Math.max(0, Math.min(300000, Number(env.AGENT_STEP_DELAY_MS) || 0))
  };
}

/**
 * Validate tool arguments against JSON Schema + workspace path / SSRF / exec invariants.
 * Used for both initial validation and `edited_args` revalidation on /v1/agent/approve.
 */
export function validateToolArgs(toolName, args, schemaOverride = null) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, code: 'invalid_edited_args', error: 'Tool arguments must be a JSON object' };
  }
  const def = AGENT_TOOL_DEFINITIONS.find(t => t.function.name === toolName);
  const schema = schemaOverride || def?.function?.parameters || null;
  if (!def && !schema) {
    return { ok: false, code: 'unknown_tool', error: `Unknown tool: ${toolName}` };
  }

  if (schema && schema.type === 'object') {
    const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const req of required) {
      if (args[req] === undefined || args[req] === null) {
        return { ok: false, code: 'invalid_edited_args', error: `Missing required argument: ${req}` };
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(args)) {
        if (!Object.prototype.hasOwnProperty.call(props, key)) {
          return { ok: false, code: 'invalid_edited_args', error: `Unexpected argument: ${key}` };
        }
      }
    }
    for (const [key, val] of Object.entries(args)) {
      if (val === undefined) continue;
      const spec = props[key];
      if (!spec || typeof spec !== 'object') continue;
      if (spec.type === 'string' && typeof val !== 'string') {
        return { ok: false, code: 'invalid_edited_args', error: `Argument ${key} must be a string` };
      }
      if (spec.type === 'boolean' && typeof val !== 'boolean') {
        return { ok: false, code: 'invalid_edited_args', error: `Argument ${key} must be a boolean` };
      }
      if (spec.type === 'integer') {
        if (typeof val !== 'number' || !Number.isInteger(val)) {
          return { ok: false, code: 'invalid_edited_args', error: `Argument ${key} must be an integer` };
        }
        if (spec.minimum !== undefined && val < spec.minimum) {
          return { ok: false, code: 'invalid_edited_args', error: `Argument ${key} must be >= ${spec.minimum}` };
        }
        if (spec.maximum !== undefined && val > spec.maximum) {
          return { ok: false, code: 'invalid_edited_args', error: `Argument ${key} must be <= ${spec.maximum}` };
        }
      }
      if (spec.type === 'number') {
        if (typeof val !== 'number' || !Number.isFinite(val)) {
          return { ok: false, code: 'invalid_edited_args', error: `Argument ${key} must be a number` };
        }
        if (spec.minimum !== undefined && val < spec.minimum) {
          return { ok: false, code: 'invalid_edited_args', error: `Argument ${key} must be >= ${spec.minimum}` };
        }
        if (spec.maximum !== undefined && val > spec.maximum) {
          return { ok: false, code: 'invalid_edited_args', error: `Argument ${key} must be <= ${spec.maximum}` };
        }
      }
    }
  }

  try {
    if (toolName === 'file_read' || toolName === 'file_write' || toolName === 'file_edit' || toolName === 'file_delete') {
      normalizeWorkspacePath(args.path);
    } else if (toolName === 'file_list' && args.path) {
      normalizeWorkspacePath(args.path, { allowAbsolute: false });
    } else if (toolName === 'file_move') {
      normalizeWorkspacePath(args.from);
      normalizeWorkspacePath(args.to);
    } else if (toolName === 'web_fetch') {
      let parsed;
      try { parsed = new URL(String(args.url || '')); } catch {
        return { ok: false, code: 'invalid_edited_args', error: 'Invalid URL' };
      }
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !isPublicUrl(parsed)) {
        return { ok: false, code: 'ssrf_blocked', error: 'URL points to a blocked internal, private, or credentialed address' };
      }
    } else if (toolName === 'exec') {
      if (typeof args.command !== 'string' || !args.command.trim()) {
        return { ok: false, code: 'invalid_edited_args', error: 'exec command must be a non-empty string' };
      }
      if (args.cwd !== undefined && args.cwd !== '') {
        normalizeWorkspacePath(String(args.cwd));
      }
      if (/(?:^|[\s/\\])\.\.(?:$|[\s/\\])/.test(args.command)) {
        return { ok: false, code: 'path_traversal', error: 'Path traversal (..) is blocked in exec arguments' };
      }
    }
  } catch (err) {
    return { ok: false, code: 'path_traversal', error: err?.message || 'Path validation failed' };
  }

  return { ok: true };
}