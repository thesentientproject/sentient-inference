import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const secretsPath = path.resolve(process.cwd(), '.secrets.local.json');

export function loadSecrets() {
  const secrets = JSON.parse(fs.readFileSync(secretsPath, 'utf8'));
  if (!secrets.gatewayToken) {
    secrets.gatewayToken = 'gw_' + crypto.randomBytes(24).toString('hex');
    fs.writeFileSync(secretsPath, JSON.stringify(secrets, null, 2));
    fs.chmodSync(secretsPath, 0o600);
  }
  return secrets;
}

export function buildWorkerEnv(secrets) {
  const p = secrets.providers;
  // Exclude confirmed revoked/invalid OpenRouter key #6 (index 5) and slow/dead Nvidia key #1 (index 0)
  const validOpenRouter = (p.openrouter || []).filter((_, idx) => idx !== 5);
  const validNvidia = (p.nvidia || []).filter((_, idx) => idx !== 0);
  const geminiKeys = [...(p.gemini || []), ...(p.gemini_alt || [])].filter(Boolean);

  return {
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
    ...(secrets.render?.url ? { RENDER_URL: secrets.render.url } : {}),
    ...(secrets.render?.sharedSecret ? { RENDER_SHARED_SECRET: secrets.render.sharedSecret } : {})
  };
}
