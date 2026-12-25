import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export function resolveTmpDir() {
  const candidates = [
    process.env.TMPDIR,
    process.env.TEMP,
    process.env.TMP,
    process.env.PREFIX ? path.join(process.env.PREFIX, 'tmp') : '',
    os.tmpdir(),
    path.join(os.homedir(), '.cache', 'sentient-gateway')
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch {}
  }
  return process.cwd();
}

function stripQuotes(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  const q = s[0];
  if (q === '"' || q === "'") {
    const closeIdx = s.indexOf(q, 1);
    if (closeIdx > 0) return s.slice(1, closeIdx);
  }
  const hashIdx = s.indexOf(' #');
  return (hashIdx >= 0 ? s.slice(0, hashIdx) : s).trim();
}

export function loadDotEnvFile(envPath = path.resolve(process.cwd(), '.env')) {
  const out = {};
  if (!fs.existsSync(envPath)) return out;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    out[match[1]] = stripQuotes(match[2]);
  }
  return out;
}

function parseKeyList(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(v => String(v).trim()).filter(Boolean);
  const str = String(raw).trim();
  if (!str) return [];
  if (str.startsWith('[')) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) return parsed.map(v => String(v).trim()).filter(Boolean);
    } catch {}
  }
  return str.split(',').map(v => v.trim()).filter(Boolean);
}

function safeChmod600(filePath) {
  if (process.platform === 'win32') return;
  try { fs.chmodSync(filePath, 0o600); } catch {}
}

function formatEnvValue(value) {
  const text = String(value ?? '').replace(/[\r\n]+/g, ' ');
  if (text === '' || /^[A-Za-z0-9_.,:@/+\-=]+$/.test(text)) return text;
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * Insert or replace env vars in a .env file while preserving comments and
 * unrelated lines/order. An empty value writes `KEY=`.
 */
export function updateDotEnvFile(envPath, updates = {}) {
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const pending = new Map();
  for (const [name, value] of Object.entries(updates)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Invalid env var name: ${name}`);
    pending.set(name, formatEnvValue(value));
  }
  const seen = new Set();
  const out = lines.map(line => {
    const match = line.match(/^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=).*$/);
    if (!match || !pending.has(match[2])) return line;
    seen.add(match[2]);
    return `${match[1]}${match[2]}${match[3]}${pending.get(match[2])}`;
  });
  for (const [name, value] of pending) {
    if (!seen.has(name)) out.push(`${name}=${value}`);
  }
  fs.mkdirSync(path.dirname(envPath), { recursive: true });
  const tmpPath = `${envPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, out.join('\n') + '\n', 'utf8');
  safeChmod600(tmpPath);
  fs.renameSync(tmpPath, envPath);
}

export function loadSecrets(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const dataDir = options.dataDir || process.env.DATA_DIR || path.join(rootDir, '.data');
  const secretsPath = path.resolve(rootDir, '.secrets.local.json');
  const dotenv = loadDotEnvFile(path.resolve(rootDir, '.env'));
  const getEnv = (key) => {
    const pVal = process.env[key];
    if (pVal !== undefined && String(pVal).trim() !== '') return String(pVal).trim();
    const dVal = dotenv[key];
    if (dVal !== undefined && String(dVal).trim() !== '') return String(dVal).trim();
    return '';
  };

  let fileSecrets = null;
  if (fs.existsSync(secretsPath)) {
    fileSecrets = JSON.parse(fs.readFileSync(secretsPath, 'utf8'));
  }

  let gatewayToken = getEnv('GATEWAY_TOKEN') || fileSecrets?.gatewayToken || '';
  if (!gatewayToken) {
    const tokenFile = path.join(dataDir, '.gateway-token');
    if (fs.existsSync(tokenFile)) {
      gatewayToken = fs.readFileSync(tokenFile, 'utf8').trim();
    }
    if (!gatewayToken) {
      gatewayToken = 'gw_' + crypto.randomBytes(24).toString('hex');
      if (fileSecrets) {
        fileSecrets.gatewayToken = gatewayToken;
        fs.writeFileSync(secretsPath, JSON.stringify(fileSecrets, null, 2));
        safeChmod600(secretsPath);
      } else {
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(tokenFile, gatewayToken + '\n');
        safeChmod600(tokenFile);
      }
    }
  }

  const fp = fileSecrets?.providers || {};
  const mergedProviders = {
    groq: parseKeyList(getEnv('GROQ_KEYS') || fp.groq),
    gemini: parseKeyList(getEnv('GEMINI_KEYS') || fp.gemini),
    gemini_alt: fp.gemini_alt || [],
    openrouter: parseKeyList(getEnv('OPENROUTER_KEYS') || fp.openrouter),
    nvidia: parseKeyList(getEnv('NVIDIA_KEYS') || fp.nvidia),
    mistral: parseKeyList(getEnv('MISTRAL_KEYS') || fp.mistral),
    github: parseKeyList(getEnv('GITHUB_KEYS') || fp.github),
    cohere: parseKeyList(getEnv('COHERE_KEYS') || fp.cohere),
    xkiro: parseKeyList(getEnv('XKIRO_KEYS') || fp.xkiro),
    freemodel: parseKeyList(getEnv('FREEMODEL_KEYS') || fp.freemodel),
    opencode: parseKeyList(getEnv('OPENCODE_KEYS') || fp.opencode),
    kilo: parseKeyList(getEnv('KILO_KEYS') || fp.kilo),
    pollinations: parseKeyList(getEnv('POLLINATIONS_KEYS') || fp.pollinations),
    anyapi: parseKeyList(getEnv('ANYAPI_KEYS') || fp.anyapi),
    puter: parseKeyList(getEnv('PUTER_TOKENS') || getEnv('PUTER_KEYS') || fp.puter)
  };

  const fcf = fileSecrets?.cloudflare || {};
  return {
    gatewayToken,
    dotenv,
    rootDir,
    gatewayUrl: getEnv('GATEWAY_URL') || fileSecrets?.gatewayUrl || '',
    providers: mergedProviders,
    hasFileSecrets: Boolean(fileSecrets),
    cloudflare: {
      accountId: getEnv('CF_ACCOUNT_ID') || fcf.accountId || '',
      email: getEnv('CF_EMAIL') || fcf.email || '',
      apiToken: getEnv('CF_API_TOKEN') || fcf.apiToken || '',
      globalApiKey: getEnv('CF_GLOBAL_API_KEY') || fcf.globalApiKey || '',
      kvNamespaceId: getEnv('CF_KV_NAMESPACE_ID') || fcf.kvNamespaceId || '',
      d1DatabaseId: getEnv('CF_D1_DATABASE_ID') || fcf.d1DatabaseId || '',
      workerName: getEnv('CF_WORKER_NAME') || fcf.workerName || 'ai-gateway'
    },
    render: {
      url: getEnv('RENDER_URL') || fileSecrets?.render?.url || '',
      sharedSecret: getEnv('RENDER_SHARED_SECRET') || fileSecrets?.render?.sharedSecret || ''
    }
  };
}

const CONFIG_ENV_NAMES = [
  'ENABLE_PAID',
  'PAID_TOKEN',
  'ALLOWED_ORIGINS',
  'CUSTOM_PROVIDERS_JSON',
  'ALLOW_INSECURE_CUSTOM',
  'PROBE_TTL_MS'
];

export function collectProviderEnvNames(rootDir, extraDotenv = null) {
  const names = new Set(CONFIG_ENV_NAMES);
  const addCustomEnvs = raw => {
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.providers) ? parsed.providers : Object.values(parsed || {}));
      for (const provider of list) {
        if (!provider || typeof provider !== 'object') continue;
        const groups = Array.isArray(provider.groups) && provider.groups.length
          ? provider.groups
          : [{ env: `${String(provider.id || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_KEYS` }];
        for (const group of groups) {
          if (group && /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(group.env || ''))) names.add(group.env);
        }
      }
    } catch {}
  };
  try {
    const seed = JSON.parse(fs.readFileSync(path.join(rootDir, 'providers.json'), 'utf8'));
    for (const provider of seed.providers || []) {
      if (provider.baseUrlEnv) names.add(provider.baseUrlEnv);
      const groups = Array.isArray(provider.groups) && provider.groups.length
        ? provider.groups
        : [{ env: `${String(provider.id || '').toUpperCase()}_KEYS` }];
      for (const group of groups) if (group?.env) names.add(group.env);
    }
  } catch {}
  addCustomEnvs(process.env.CUSTOM_PROVIDERS_JSON);
  if (extraDotenv && extraDotenv.CUSTOM_PROVIDERS_JSON) addCustomEnvs(extraDotenv.CUSTOM_PROVIDERS_JSON);
  try {
    const dotenv = loadDotEnvFile(path.join(rootDir, '.env'));
    addCustomEnvs(dotenv.CUSTOM_PROVIDERS_JSON);
  } catch {}
  return names;
}

export function buildWorkerEnv(secrets) {
  const p = secrets.providers || {};
  // Exclude legacy revoked indices only when coming directly from local secrets file without env override
  const validOpenRouter = secrets.hasFileSecrets && !process.env.OPENROUTER_KEYS
    ? (p.openrouter || []).filter((_, idx) => idx !== 5)
    : (p.openrouter || []);
  const validNvidia = secrets.hasFileSecrets && !process.env.NVIDIA_KEYS
    ? (p.nvidia || []).filter((_, idx) => idx !== 0)
    : (p.nvidia || []);
  const geminiKeys = [...(p.gemini || []), ...(p.gemini_alt || [])].filter(Boolean);

  const out = {
    GATEWAY_TOKEN: secrets.gatewayToken,
    GROQ_KEYS: JSON.stringify(p.groq || []),
    GEMINI_KEYS: JSON.stringify(geminiKeys),
    OPENROUTER_KEYS: JSON.stringify(validOpenRouter),
    NVIDIA_KEYS: JSON.stringify(validNvidia),
    MISTRAL_KEYS: JSON.stringify(p.mistral || []),
    GITHUB_KEYS: JSON.stringify(p.github || []),
    COHERE_KEYS: JSON.stringify(p.cohere || []),
    XKIRO_KEYS: JSON.stringify(p.xkiro || []),
    FREEMODEL_KEYS: JSON.stringify(p.freemodel || []),
    OPENCODE_KEYS: JSON.stringify(p.opencode || []),
    KILO_KEYS: JSON.stringify(p.kilo || []),
    POLLINATIONS_KEYS: JSON.stringify(p.pollinations || []),
    ANYAPI_KEYS: JSON.stringify(p.anyapi || []),
    ...(p.puter?.length ? { PUTER_KEYS: JSON.stringify(p.puter) } : {}),
    ...(secrets.render?.url ? { RENDER_URL: secrets.render.url } : {}),
    ...(secrets.render?.sharedSecret ? { RENDER_SHARED_SECRET: secrets.render.sharedSecret } : {})
  };
  const raw = { ...(secrets.dotenv || {}) };
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && String(value).trim() !== '') raw[key] = value;
  }
  const rootDir = secrets.rootDir || process.cwd();
  const names = collectProviderEnvNames(rootDir, secrets.dotenv || {});
  const sources = [...names];
  for (const name of names) {
    for (const key of Object.keys(raw)) {
      if (key.startsWith(`${name}_`) && /^\d+$/.test(key.slice(name.length + 1))) sources.push(key);
    }
  }
  for (const name of sources) {
    const value = raw[name];
    if (value === undefined || String(value).trim() === '') continue;
    out[name] = String(value).trim();
  }
  return out;
}
