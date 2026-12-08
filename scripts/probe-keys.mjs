import fs from 'node:fs';
import path from 'node:path';

const secretsPath = path.resolve(process.cwd(), '.secrets.local.json');
const secrets = JSON.parse(fs.readFileSync(secretsPath, 'utf8'));

function mask(key) {
  if (!key || key.length < 10) return '***';
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, ok: res.ok, text: text.slice(0, 400), json };
  } catch (err) {
    return { status: 0, ok: false, error: err.name === 'AbortError' ? 'TIMEOUT' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function probeCloudflare() {
  const { accountId, apiToken } = secrets.cloudflare;
  const headers = { Authorization: `Bearer ${apiToken}` };
  const verify = await fetchWithTimeout('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers });
  const sub = await fetchWithTimeout(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/subdomain`, { headers });
  const scripts = await fetchWithTimeout(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts`, { headers });
  const kv = await fetchWithTimeout(`https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces`, { headers });
  return {
    tokenVerify: { status: verify.status, ok: verify.ok, result: verify.json?.result || verify.json?.errors },
    subdomain: { status: sub.status, ok: sub.ok, result: sub.json?.result || sub.json?.errors },
    scriptsCount: scripts.ok ? (scripts.json?.result?.length ?? 0) : scripts.status,
    kvCount: kv.ok ? (kv.json?.result?.length ?? 0) : kv.status,
    kvError: kv.ok ? null : kv.json?.errors || kv.text
  };
}

const PROBES = [
  {
    name: 'groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    modelsUrl: 'https://api.groq.com/openai/v1/models',
    model: 'llama-3.1-8b-instant',
    type: 'openai'
  },
  {
    name: 'cerebras',
    url: 'https://api.cerebras.ai/v1/chat/completions',
    modelsUrl: 'https://api.cerebras.ai/v1/models',
    model: 'llama3.1-8b',
    type: 'openai'
  },
  {
    name: 'gemini',
    type: 'gemini'
  },
  {
    name: 'mistral',
    url: 'https://api.mistral.ai/v1/chat/completions',
    modelsUrl: 'https://api.mistral.ai/v1/models',
    model: 'mistral-small-latest',
    type: 'openai'
  },
  {
    name: 'github',
    url: 'https://models.github.ai/inference/chat/completions',
    altUrl: 'https://models.inference.ai.azure.com/chat/completions',
    modelsUrl: 'https://models.github.ai/catalog/models',
    model: 'openai/gpt-4o-mini',
    altModel: 'gpt-4o-mini',
    type: 'github'
  },
  {
    name: 'openrouter',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    modelsUrl: 'https://openrouter.ai/api/v1/models',
    model: 'openrouter/free',
    type: 'openai'
  },
  {
    name: 'together',
    url: 'https://api.together.xyz/v1/chat/completions',
    modelsUrl: 'https://api.together.xyz/v1/models',
    model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free',
    type: 'openai'
  },
  {
    name: 'hyperbolic',
    url: 'https://api.hyperbolic.xyz/v1/chat/completions',
    modelsUrl: 'https://api.hyperbolic.xyz/v1/models',
    model: 'Qwen/Qwen2.5-72B-Instruct',
    type: 'openai'
  },
  {
    name: 'sambanova',
    url: 'https://api.sambanova.ai/v1/chat/completions',
    modelsUrl: 'https://api.sambanova.ai/v1/models',
    model: 'Meta-Llama-3.1-8B-Instruct',
    type: 'openai'
  },
  {
    name: 'nvidia',
    url: 'https://integrate.api.nvidia.com/v1/chat/completions',
    modelsUrl: 'https://integrate.api.nvidia.com/v1/models',
    model: 'meta/llama-3.1-8b-instruct',
    type: 'openai'
  },
  {
    name: 'cohere',
    url: 'https://api.cohere.com/compatibility/v1/chat/completions',
    modelsUrl: 'https://api.cohere.com/v1/models',
    model: 'command-r7b-12-2024',
    type: 'openai'
  },
  {
    name: 'huggingface',
    url: 'https://router.huggingface.co/v1/chat/completions',
    modelsUrl: 'https://router.huggingface.co/v1/models',
    model: 'Qwen/Qwen2.5-7B-Instruct',
    type: 'openai'
  },
  {
    name: 'longcat',
    url: 'https://api.longcat.chat/openai/v1/chat/completions',
    modelsUrl: 'https://api.longcat.chat/openai/v1/models',
    model: 'LongCat-Flash-Chat',
    type: 'openai'
  },
  {
    name: 'moonshot',
    url: 'https://api.moonshot.ai/v1/chat/completions',
    modelsUrl: 'https://api.moonshot.ai/v1/models',
    model: 'moonshot-v1-8k',
    type: 'openai'
  },
  {
    name: 'zai',
    url: 'https://api.z.ai/api/paas/v4/chat/completions',
    modelsUrl: 'https://api.z.ai/api/paas/v4/models',
    model: 'glm-4.5-flash',
    type: 'openai'
  },
  {
    name: 'aihubmix',
    url: 'https://aihubmix.com/v1/chat/completions',
    modelsUrl: 'https://aihubmix.com/v1/models',
    model: 'gpt-4o-mini',
    type: 'openai'
  },
  {
    name: 'minimax',
    url: 'https://api.minimax.io/v1/chat/completions',
    modelsUrl: 'https://api.minimax.io/v1/models',
    model: 'MiniMax-Text-01',
    type: 'openai'
  },
  {
    name: 'deepseek',
    url: 'https://api.deepseek.com/v1/chat/completions',
    modelsUrl: 'https://api.deepseek.com/v1/models',
    model: 'deepseek-chat',
    type: 'openai'
  },
  {
    name: 'sealion',
    url: 'https://api.sea-lion.ai/v1/chat/completions',
    modelsUrl: 'https://api.sea-lion.ai/v1/models',
    model: 'aisingapore/Gemma-SEA-LION-v4-27B-IT',
    type: 'openai'
  },
  {
    name: 'reka',
    url: 'https://api.reka.ai/v1/chat/completions',
    modelsUrl: 'https://api.reka.ai/v1/models',
    model: 'reka-flash',
    type: 'openai'
  },
  {
    name: 'xkiro',
    url: 'https://api.xkiro.com/v1/chat/completions',
    modelsUrl: 'https://api.xkiro.com/v1/models',
    model: 'gpt-4o-mini',
    type: 'openai'
  },
  {
    name: 'orcarouter',
    url: 'https://api.orcarouter.ai/v1/chat/completions',
    modelsUrl: 'https://api.orcarouter.ai/v1/models',
    model: 'auto',
    type: 'openai'
  },
  {
    name: 'anyapi',
    url: 'https://api.anyapi.ai/v1/chat/completions',
    modelsUrl: 'https://api.anyapi.ai/v1/models',
    model: 'gpt-4o-mini',
    type: 'openai'
  },
  {
    name: 'aionlabs',
    url: 'https://api.aionlabs.ai/v1/chat/completions',
    modelsUrl: 'https://api.aionlabs.ai/v1/models',
    model: 'aion-1.0-mini',
    type: 'openai'
  },
  {
    name: 'freemodel',
    url: 'https://freemodel.in/v1/chat/completions',
    modelsUrl: 'https://freemodel.in/v1/models',
    model: 'auto',
    type: 'openai'
  }
];

async function probeOpenAIKey(spec, key) {
  const headers = {
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json'
  };
  let models = [];
  let modelsStatus = null;
  if (spec.modelsUrl) {
    const mRes = await fetchWithTimeout(spec.modelsUrl, { headers: { Authorization: `Bearer ${key}` } }, 10000);
    modelsStatus = mRes.status;
    if (mRes.ok && Array.isArray(mRes.json?.data)) {
      models = mRes.json.data.map(m => m.id).slice(0, 30);
    } else if (mRes.ok && Array.isArray(mRes.json)) {
      models = mRes.json.map(m => m.id || m.name).slice(0, 30);
    }
  }
  const testModel = (models.length > 0 && !models.includes(spec.model))
    ? (models.find(id => /free|flash|mini|8b|7b|small|chat|auto/i.test(id)) || models[0])
    : spec.model;

  const cRes = await fetchWithTimeout(spec.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: testModel,
      messages: [{ role: 'user', content: 'Reply with OK' }],
      max_tokens: 5,
      temperature: 0
    })
  }, 15000);

  return {
    key: mask(key),
    modelsStatus,
    modelsSample: models.slice(0, 10),
    modelsTotal: models.length,
    chatModel: testModel,
    chatStatus: cRes.status,
    chatOk: cRes.ok,
    chatReply: cRes.ok ? (cRes.json?.choices?.[0]?.message?.content || '').slice(0, 60) : undefined,
    error: cRes.ok ? undefined : (cRes.error || cRes.json?.error?.message || cRes.text)
  };
}

async function probeGemini(key) {
  const mRes = await fetchWithTimeout(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`, {}, 10000);
  const models = mRes.ok && Array.isArray(mRes.json?.models)
    ? mRes.json.models.map(m => m.name.replace('models/', ''))
    : [];
  const chatModel = models.find(m => m.includes('gemini-3.5-flash-lite')) || models.find(m => m.includes('gemini-3.6-flash')) || 'gemini-3.5-flash-lite';
  const cRes = await fetchWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models/${chatModel}:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with OK' }] }],
        generationConfig: { maxOutputTokens: 5 }
      })
    },
    15000
  );
  return {
    key: mask(key),
    modelsStatus: mRes.status,
    modelsTotal: models.length,
    imageModels: models.filter(m => /imagen|image/i.test(m)).slice(0, 10),
    videoModels: models.filter(m => /veo/i.test(m)).slice(0, 10),
    chatModel,
    chatStatus: cRes.status,
    chatOk: cRes.ok,
    chatReply: cRes.ok ? (cRes.json?.candidates?.[0]?.content?.parts?.[0]?.text || '').slice(0, 60) : undefined,
    error: cRes.ok ? undefined : (cRes.error || cRes.json?.error?.message || cRes.text)
  };
}

async function probeGithub(spec, key) {
  const res1 = await probeOpenAIKey(spec, key);
  if (res1.chatOk) return res1;
  const altSpec = { ...spec, url: spec.altUrl, model: spec.altModel, modelsUrl: null };
  const res2 = await probeOpenAIKey(altSpec, key);
  return { primary: res1, azureFallback: res2, chatOk: res2.chatOk };
}

async function main() {
  console.log('=== Probing Cloudflare ===');
  const cf = await probeCloudflare();
  console.log(JSON.stringify(cf, null, 2));

  const report = { cloudflare: cf, providers: {} };

  for (const spec of PROBES) {
    const keys = secrets.providers[spec.name] || [];
    if (!keys.length) continue;
    const results = [];
    for (const key of keys) {
      let r;
      if (spec.type === 'gemini') r = await probeGemini(key);
      else if (spec.type === 'github') r = await probeGithub(spec, key);
      else r = await probeOpenAIKey(spec, key);
      results.push(r);
    }
    report.providers[spec.name] = results;
    const workingCount = results.filter(r => r.chatOk).length;
    console.log(`[${spec.name}] ${workingCount}/${results.length} working | sample status: ${results.map(r => r.chatStatus || r.primary?.chatStatus).join(',')}`);
  }

  fs.writeFileSync(path.resolve(process.cwd(), 'probe-report.json'), JSON.stringify(report, null, 2));
  console.log('Saved probe-report.json');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
