/**
 * Shared secret redaction for logs, traces, approval previews, and persisted snapshots.
 * Zero runtime dependencies; Cloudflare Workers + Node compatible; safe for flat bundle.
 */

const SECRET_TOKEN_RE = /\b(?:sk-(?:ant-|proj-|live-|svcacct-)?|AIza|gsk_|xai-|ghp_|github_pat_|xox[baprs]-|gw_tok_|snt_dev_)[A-Za-z0-9_.-]{6,}/g;
const BEARER_HEADER_RE = /(["']?Authorization["']?\s*:\s*["']?Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi;
const STANDALONE_BEARER_RE = /\b(Bearer\s+)(?=[A-Za-z0-9._~+/=-]*[0-9_./+=-])[A-Za-z0-9._~+/=-]{8,}/gi;
const API_KEY_HEADER_RE = /(["']?(?:x-api-key|x-goog-api-key)["']?\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{6,}/gi;
const URL_USERPASS_RE = /((?:https?|wss?):\/\/[^/\s:@"'`]+:)[^@\s/"'`]+(@)/gi;
const URL_USERONLY_RE = /((?:https?|wss?):\/\/)[^/\s:@"'`]+(@)/gi;

const SECRET_ENV_NAME_RE = /(?:^|_)(?:KEYS?|TOKEN|SECRET|PASSWORD|KEK)$/i;
const NON_SECRET_ENV_NAMES = new Set([
  'MAX_TOKENS',
  'AGENT_MAX_TOKENS',
  'AGENT_MAX_TOOL_OUTPUT_CHARS',
  'GATEWAY_VERSION',
  'LOCAL_MODE',
  'PUBLIC_BASE_URL'
]);

function splitSecretValues(raw) {
  if (raw === undefined || raw === null) return [];
  if (Array.isArray(raw)) return raw.map(v => String(v).trim()).filter(Boolean);
  if (typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map(v => String(v).trim()).filter(Boolean);
    } catch {}
  }
  return trimmed.split(',').map(v => v.trim()).filter(Boolean);
}

/**
 * Collect active runtime secrets from env and store.keyOverrides.
 * Filters out tiny/trivial values (< 6 chars) and sorts longest-first.
 */
export function collectRuntimeSecrets(env = null, store = null) {
  const secrets = new Set();
  const add = (val) => {
    for (const item of splitSecretValues(val)) {
      if (item.length >= 6 && item !== '[REDACTED]') {
        secrets.add(item);
      }
    }
  };

  if (env && typeof env === 'object') {
    for (const [key, value] of Object.entries(env)) {
      if (NON_SECRET_ENV_NAMES.has(key)) continue;
      if (!SECRET_ENV_NAME_RE.test(key)) continue;
      if (typeof value === 'string' || Array.isArray(value)) {
        add(value);
      }
    }
  }

  if (store?.keyOverrides && typeof store.keyOverrides === 'object') {
    for (const value of Object.values(store.keyOverrides)) {
      add(value);
    }
  }

  return [...secrets].sort((a, b) => b.length - a.length);
}

function resolveExtraSecrets(extra) {
  if (!extra) return [];
  if (Array.isArray(extra)) {
    return extra
      .filter(v => typeof v === 'string' && v.length >= 6 && v !== '[REDACTED]')
      .sort((a, b) => b.length - a.length);
  }
  if (typeof extra === 'object') {
    if ('env' in extra || 'store' in extra || 'extraSecrets' in extra) {
      const combined = new Set(collectRuntimeSecrets(extra.env, extra.store));
      if (Array.isArray(extra.extraSecrets)) {
        for (const s of extra.extraSecrets) {
          if (typeof s === 'string' && s.length >= 6 && s !== '[REDACTED]') combined.add(s);
        }
      }
      return [...combined].sort((a, b) => b.length - a.length);
    }
    return collectRuntimeSecrets(extra, null);
  }
  return [];
}

/**
 * Deterministic secret redaction for persisted snapshots, approval previews,
 * tool events, error attempts, and D1/console logs.
 * Preserves valid JSON by matching only token characters after prefixes.
 */
export function redactSecrets(input, extra = null) {
  if (input === null || input === undefined) return '';
  let text = String(input);
  text = text.replace(SECRET_TOKEN_RE, '[REDACTED]');
  text = text.replace(BEARER_HEADER_RE, '$1[REDACTED]');
  text = text.replace(STANDALONE_BEARER_RE, '$1[REDACTED]');
  text = text.replace(API_KEY_HEADER_RE, '$1[REDACTED]');
  text = text.replace(URL_USERPASS_RE, '$1[REDACTED]$2');
  text = text.replace(URL_USERONLY_RE, '$1[REDACTED]$2');

  const runtimeSecrets = resolveExtraSecrets(extra);
  for (const secret of runtimeSecrets) {
    if (text.includes(secret)) {
      text = text.split(secret).join('[REDACTED]');
    }
  }
  return text;
}

/**
 * Recursively redact strings inside a JSON-compatible value without mutating input.
 */
export function redactObject(value, extra = null) {
  const secrets = resolveExtraSecrets(extra);
  const walk = (node) => {
    if (node === null || node === undefined) return node;
    if (typeof node === 'string') return redactSecrets(node, secrets);
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        out[k] = walk(v);
      }
      return out;
    }
    return node;
  };
  return walk(value);
}
