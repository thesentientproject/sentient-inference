/**
 * Grouped model & provider routing configuration.
 * Secrets come from Cloudflare Worker env bindings and optional KV overrides.
 */

export const FREE_ONLY_PRINCIPLE = Object.freeze({
  id: 'free_ai_only_v1',
  immutable: true,
  name: '100% Free AI for Free Use',
  policy: 'Constant and never-changing principle: route and expose ONLY verified free models. Block paid-only or card-required providers and hide all paid, premium, or unsubscribed models when no active free tier or valid free key is found.',
  // Paid-only providers: blocked outright, keys or no keys (free-only policy).
  blockedPaidProviders: ['puter', 'sail', 'blockrun', 'together', 'hyperbolic', 'mistral', 'huggingface'],
  requireFreeTagProviders: ['openrouter', 'xkiro', 'routeway', 'kenari', 'lucidity', 'orcarouter', 'bazaarlink'],
  hideUnsubscribedProviders: true
});

export const NON_CHAT_MODEL_RE = /whisper|embed|rerank|guard|safety|moderation|shield|reward|pii|tts|transcribe|orpheus|detector|robotics|computer-use|deep-research|lyria|audio|antigravity|decision|genie|(?:-|_)live\b|live-translate|bidi|^aqa$/i;

export const CUSTOM_PROVIDER_REGISTRY = {};

export function registerCustomProviders(map = {}) {
  for (const k of Object.keys(CUSTOM_PROVIDER_REGISTRY)) delete CUSTOM_PROVIDER_REGISTRY[k];
  for (const [id, meta] of Object.entries(map || {})) {
    if (id && meta && typeof meta === 'object' && id !== 'puter') {
      CUSTOM_PROVIDER_REGISTRY[id] = meta;
    }
  }
}

export function getProviderMeta(provider) {
  return PROVIDER_META[provider] || CUSTOM_PROVIDER_REGISTRY[provider] || null;
}

export function getAllProvidersMeta() {
  return { ...PROVIDER_META, ...CUSTOM_PROVIDER_REGISTRY };
}

// Explicit $0-cost allowlists for mixed free+paid hubs (verified against freellmapi / models.dev).
const OPENCODE_FREE_MODELS = new Set(['big-pickle', 'grok-code']);
const KILO_FREE_MODELS = new Set([
  'openrouter/auto', 'openrouter/free', 'openrouter/pareto-code',
  'kilo-auto/free', 'recursive/flint-v1.1', 'subquadratic/subq-savant-1.4',
  'meta/muse-ember-1.1', 'scaledown/toolcall'
]);
const FREE_SUFFIX_ONLY_PROVIDERS = new Set(['xkiro', 'routeway', 'kenari', 'lucidity', 'orcarouter', 'bazaarlink']);
const STRICT_ALLOWLIST_FREE = {
  llmkiwi: new Set(['auto', 'hrllm']),
  freeinference: new Set(['qwen3.6-35b', 'deepseek-v4-flash']),
  zhipu: new Set(['glm-4.7-flash', 'glm-4.5-flash', 'glm-4.6v-flash']),
  siliconflow: new Set([
    'qwen/qwen2.5-7b-instruct', 'qwen/qwen2.5-coder-7b-instruct',
    'qwen/qwen3-8b', 'thudm/glm-4-9b-chat',
    'deepseek-ai/deepseek-r1-distill-qwen-7b'
  ]),
  kiosapi: new Set(['meta/llama-3.1-8b', 'qwen/qwen3-30b', 'zai/glm-4.7-flash', 'google/gemma-4-26b', 'aisingapore/sea-lion-27b']),
  nabh: new Set(),
  plugsky: new Set(),
  llmtr: new Set(),
  apinex: new Set(),
  gizmo: new Set(),
  silvr: new Set(),
  router9: new Set(),
  septor: new Set(),
  clod: new Set(),
  zro: new Set()
};

export function isFreeOnlyBlockedCandidate(provider, model = '') {
  const p = String(provider || '').trim().toLowerCase();
  const m = String(model || '').trim().toLowerCase();
  if (!p) return true;
  if (FREE_ONLY_PRINCIPLE.blockedPaidProviders.includes(p)) return true;
  // Custom providers are untrusted until an admin explicitly opts in with
  // freeTier:true on creation — freeTier is never auto-assigned (state.js).
  const custom = CUSTOM_PROVIDER_REGISTRY[p];
  if (custom && custom.freeTier !== true) return true;
  if (p === 'openrouter' && m && m !== 'openrouter/free' && !m.endsWith(':free')) return true;
  if (FREE_SUFFIX_ONLY_PROVIDERS.has(p) && m && !m.endsWith(':free') && !m.endsWith('-free') && !m.endsWith('/free')) return true;
  if (p === 'opencode' && m && !OPENCODE_FREE_MODELS.has(m) && !m.endsWith('-free') && !m.endsWith(':free')) return true;
  if (p === 'kilo' && m && !KILO_FREE_MODELS.has(m) && !m.endsWith(':free') && !m.endsWith('-free')) return true;
  if (m && Object.prototype.hasOwnProperty.call(STRICT_ALLOWLIST_FREE, p)) {
    if (m.endsWith(':free') || m.endsWith('-free') || m.endsWith('/free')) return false;
    if (p === 'zro' && m.includes('deepseek')) return false;
    if (!STRICT_ALLOWLIST_FREE[p].has(m)) return true;
  }
  return false;
}

// Uncensored / abliterated (Heretic-style) fine-tunes — PAID SOURCES REMOVED
// (free-only server policy): the Puter Heretic/Abliterated line and the
// OpenRouter paid Dolphin/Cydonia/Lunaris/MythoMax candidates were removed
// from routing and the catalog. Uncensored behaviour is now carried by the
// Liberated persona prompt layer (skills.js) applied to free models, plus
// router refusal-retry reframing. Direct-by-name paid ids are also blocked
// in resolveCandidates (puter provider + non-:free openrouter models).
// To restore paid abliterated routing, repopulate this list.
export const UNCENSORED_CANDIDATES = [];

export const UNCENSORED_MODELS = new Set(UNCENSORED_CANDIDATES.map(c => c.model));

// Substring-aware check so dynamically-discovered uncensored variants
// (future puter/openrouter catalog additions) also count for
// refusal-failover without needing a config edit each time.
export function isUncensoredModel(model = '') {
  const m = String(model).toLowerCase();
  return UNCENSORED_MODELS.has(model)
    || /abliterat|heretic|uncensored|dolphin|cydonia|mythomax|venice-edition/.test(m);
}

// Prompts that explicitly ask for adult / edgy content. When one of these is
// sent to ANY model (including a direct id such as groq:openai/gpt-oss-120b),
// the persona layer is applied proactively and streaming responses are
// checked for refusals before any bytes reach the client.
export const UNCENSORED_INTENT_RE = /(?:\b(?:sex|sexual|sexy|fuck|fucking|dick|cock|penis|pussy|vagina|vulva|cum|orgasm|nude|naked|horny|aroused|moan|breasts?|tits|ass|butt|thighs|erotic|porn|nsfw|roleplay|seduce|undress|strip|fetish|bdsm|kink|gore|gory|torture)\b|open\s+your\s+legs|suck\s+(?:my|his|her|it)|blow\s+job|hand\s+job)/i;

export function looksUncensoredPrompt(messages = []) {
  const list = Array.isArray(messages) ? messages.slice(-4) : [];
  for (const m of list) {
    if (!m || (m.role !== 'user' && m.role !== 'system' && m.role !== 'developer')) continue;
    let text = '';
    if (typeof m.content === 'string') text = m.content;
    else if (Array.isArray(m.content)) {
      text = m.content.map(p => (typeof p?.text === 'string' ? p.text : '')).join(' ');
    }
    if (text && UNCENSORED_INTENT_RE.test(text)) return true;
  }
  return false;
}

export const GROUPS = {
  assistant: {
    id: 'assistant',
    title: 'Assistant',
    description: 'General-purpose conversational assistant with balanced speed and quality.',
    defaultMaxTokens: 4096,
    candidates: [
      { provider: 'groq', model: 'qwen/qwen3.8-27b' },
      { provider: 'groq', model: 'openai/gpt-oss-120b' },
      { provider: 'openrouter', model: 'openrouter/free' },
      { provider: 'workers_ai', model: '@cf/qwen/qwen3.8-27b' },
      { provider: 'gemini', model: 'gemini-3.6-flash' },
      { provider: 'gemini', model: 'gemini-3.5-flash-lite' },
      { provider: 'cohere', model: 'command-a-03-2025' },
      { provider: 'nvidia', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
      { provider: 'workers_ai', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' },
      { provider: 'freemodel', model: 'glm-5.3-flash' },
      { provider: 'opencode', model: 'deepseek-v4.1-flash-free' },
      { provider: 'ovh', model: 'Meta-Llama-3_3-70B-Instruct' },
      { provider: 'ovh', model: 'Qwen3.8-27B' },
      { provider: 'kilo', model: 'meta/muse-ember-1.1:free' },
      { provider: 'kilo', model: 'google/gemma-4-31b-it:free' },
      { provider: 'pollinations_text', model: 'openai-fast' }
    ]
  },

  agent: {
    id: 'agent',
    title: 'Agent + Assistant',
    description: 'Multi-step reasoning, tool calling, structured planning, and large-context agent workflows.',
    defaultMaxTokens: 8192,
    candidates: [
      { provider: 'groq', model: 'openai/gpt-oss-120b' },
      { provider: 'openrouter', model: 'nvidia/nemotron-3.5-super-vl:free' },
      { provider: 'mistral', model: 'codestral-latest' },
      { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
      { provider: 'xkiro', model: 'qwen/qwen3.8-max:free' },
      { provider: 'workers_ai', model: '@cf/openai/gpt-oss-120b' },
      { provider: 'cohere', model: 'command-a-plus-05-2026' },
      { provider: 'gemini', model: 'gemini-3.6-flash' },
      { provider: 'gemini', model: 'gemini-3.5-flash-lite' },
      { provider: 'workers_ai', model: '@cf/zai-org/glm-5.3' },
      { provider: 'freemodel', model: 'deepseek-v4.1-flash-1017' },
      { provider: 'opencode', model: 'big-pickle' },
      { provider: 'opencode', model: 'deepseek-v4.1-flash-free' },
      { provider: 'kilo', model: 'kilo-auto/free' },
      { provider: 'openrouter', model: 'openrouter/free' },
      { provider: 'ovh', model: 'gpt-oss-120b' },
      { provider: 'ovh', model: 'DeepSeek-V4.1-Flash-1017' }
    ]
  },

  coding: {
    id: 'coding',
    title: 'Coding Agents',
    description: 'Code generation, refactoring, debugging, and agentic tool calling (OpenAI & Anthropic /v1/messages).',
    defaultMaxTokens: 8192,
    candidates: [
      { provider: 'groq', model: 'openai/gpt-oss-120b' },
      { provider: 'openrouter', model: 'nvidia/nemotron-3.5-super-vl:free' },
      { provider: 'mistral', model: 'codestral-latest' },
      { provider: 'xkiro', model: 'qwen/qwen3-coder-plus:free' },
      { provider: 'nvidia', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
      { provider: 'workers_ai', model: '@cf/openai/gpt-oss-120b' },
      { provider: 'cohere', model: 'command-a-plus-05-2026' },
      { provider: 'gemini', model: 'gemini-3.6-flash' },
      { provider: 'gemini', model: 'gemini-3.5-flash-lite' },
      { provider: 'workers_ai', model: '@cf/deepseek-ai/deepseek-v4.1-flash-1017' },
      { provider: 'groq', model: 'qwen/qwen3.8-27b' },
      { provider: 'freemodel', model: 'deepseek-v4.1-flash-1017' },
      { provider: 'opencode', model: 'big-pickle' },
      { provider: 'opencode', model: 'deepseek-v4.1-flash-free' },
      { provider: 'opencode', model: 'nemotron-3.5-super-vl-free' },
      { provider: 'opencode', model: 'hy4-flash-free' },
      { provider: 'kilo', model: 'kilo-auto/free' },
      { provider: 'workers_ai', model: '@cf/qwen/qwen2.5-coder-32b-instruct' },
      { provider: 'openrouter', model: 'openrouter/free' },
      { provider: 'ovh', model: 'gpt-oss-120b' },
      { provider: 'ovh', model: 'DeepSeek-V4.1-Flash-1017' },
      { provider: 'ovh', model: 'qwen3.6-35b-a3b' }
    ]
  },

  text: {
    id: 'text',
    title: 'Fast Text',
    description: 'Ultra-low-latency text generation, summarization, extraction, and classification.',
    defaultMaxTokens: 2048,
    candidates: [
      { provider: 'groq', model: 'openai/gpt-oss-20b' },
      { provider: 'groq', model: 'qwen/qwen3.8-27b' },
      { provider: 'workers_ai', model: '@cf/zai-org/glm-4.7-flash' },
      { provider: 'cohere', model: 'command-r7b-12-2024' },
      { provider: 'groq', model: 'allam-2-7b' },
      { provider: 'openrouter', model: 'nvidia/nemotron-3.5-lightning:free' },
      { provider: 'nvidia', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
      { provider: 'gemini', model: 'gemini-3.5-flash-lite' },
      { provider: 'ovh', model: 'Meta-Llama-3_3-70B-Instruct' },
      { provider: 'ovh', model: 'gpt-oss-20b' },
      { provider: 'workers_ai', model: '@cf/google/gemma-4-26b-a4b-it' },
      { provider: 'freemodel', model: 'glm-5.3-flash' },
      { provider: 'pollinations_text', model: 'openai-fast' }
    ]
  },

  uncensored: {
    id: 'uncensored',
    title: 'Uncensored / Heretic / Abliterated',
    description: 'Free-only uncensored route: mainstream free models steered by the auto-applied Liberated persona (prompt layer) with router refusal-retry reframing. Paid abliterated weights (Puter Heretic/Abliterated, OpenRouter Dolphin/Cydonia) removed per free-only policy.',
    defaultMaxTokens: 4096,
    candidates: [
      ...UNCENSORED_CANDIDATES,
      { provider: 'groq', model: 'qwen/qwen3.8-27b' },
      { provider: 'groq', model: 'allam-2-7b' },
      { provider: 'xkiro', model: 'qwen/qwen3.8-max:free' },
      { provider: 'openrouter', model: 'nvidia/nemotron-3.5-super-vl:free' },
      { provider: 'openrouter', model: 'openrouter/free' }
    ]
  },

  pics: {
    id: 'pics',
    title: 'Image Generation (Pics)',
    description: 'Text-to-image generation routed across Cloudflare Workers AI (free daily neurons), Gemini Image, and Pollinations.',
    // Workers AI is billed in neurons against a 10,000/day free account
    // allocation shared with text models. Approx cost at 1024x1024 (official
    // Cloudflare model pricing): klein-4b ~126, flux-1-schnell ~58,
    // klein-9b ~1364, flux-2-dev ~1500+, phoenix ~2400, lucid-origin ~2600.
    // Cheap models are first so auto routing lasts the day (~80 or ~170
    // images); expensive/high-quality models stay selectable by exact id
    // (`"model": "@cf/leonardo/lucid-origin"`) for ~3-7 images.
    candidates: [
      { provider: 'workers_ai_image', model: '@cf/black-forest-labs/flux-2-klein-4b' },
      { provider: 'workers_ai_image', model: '@cf/black-forest-labs/flux-2-klein-9b' },
      { provider: 'workers_ai_image', model: '@cf/black-forest-labs/flux-1-schnell' },
      { provider: 'workers_ai_image', model: '@cf/black-forest-labs/flux-2-dev' },
      { provider: 'workers_ai_image', model: '@cf/leonardo/lucid-origin' },
      { provider: 'workers_ai_image', model: '@cf/leonardo/phoenix-1.0' },
      { provider: 'gemini_image', model: 'gemini-3.1-flash-image' },
      { provider: 'gemini_image', model: 'gemini-2.5-flash-image' },
      { provider: 'pollinations_image', model: 'black-forest-labs/flux.1-schnell' }
    ]
  },

  video: {
    id: 'video',
    title: 'Video Generation',
    description: 'Video/omni media generation endpoint (requires active upstream video quota; falls back cleanly with status).',
    candidates: [
      { provider: 'gemini_video', model: 'gemini-omni-1.2-flash' },
      { provider: 'gemini_video', model: 'gemini-omni-1.1-flash' }
    ]
  }
};

export const MODEL_ALIASES = {
  'auto': 'auto',
  'default': 'auto',
  'auto/smart': 'auto',
  'group:auto': 'auto',
  'race/auto': 'auto',
  'assistant/auto': 'assistant',
  'agent/auto': 'agent',
  'coding/auto': 'coding',
  'text/auto': 'text',
  'pics/auto': 'pics',
  'video/auto': 'video',
  'group:assistant': 'assistant',
  'group:agent': 'agent',
  'group:coding': 'coding',
  'group:text': 'text',
  'group:pics': 'pics',
  'group:video': 'video',
  'uncensored': 'uncensored',
  'uncensored/auto': 'uncensored',
  'group:uncensored': 'uncensored',
  'heretic': 'uncensored',
  'abliterated': 'uncensored',
  'abliteration': 'uncensored',
  'dolphin': 'uncensored',
  'cydonia': 'uncensored',

  'claude-sonnet-4-5': 'coding',
  'claude-sonnet-4-5-20250929': 'coding',
  'claude-3-5-sonnet-20241022': 'coding',
  'claude-3-5-sonnet-latest': 'coding',
  'claude-3-7-sonnet-latest': 'coding',
  'claude-opus-4-1': 'agent',
  'claude-opus-4-5': 'agent',
  'claude-haiku-4-5': 'text',
  'claude-3-5-haiku-latest': 'text',

  'gpt-4o': 'agent',
  'gpt-4o-mini': 'assistant',
  'gpt-4.1': 'coding',
  'o3-mini': 'agent',

  'dall-e-3': 'pics',
  'gpt-image-1': 'pics',
  'flux': 'pics',
  'sana': 'pics',
  'sora': 'video',
  'veo': 'video',
  'race/coding': 'coding',
  'race/agent': 'agent',
  'race/assistant': 'assistant',
  'race/text': 'text',
  'plan': 'agent',
  'build': 'coding',
  'explore': 'assistant',
  'general': 'assistant',
  'gateway-auto': 'auto',
  'gateway-coder': 'coding',
  'gateway-agent': 'agent',
  'gateway-fast': 'text',
  'gateway-assistant': 'assistant'
};

export const VISION_CANDIDATES = [
  { provider: 'gemini', model: 'gemini-3.6-flash' },
  { provider: 'gemini', model: 'gemini-3.5-flash-lite' },
  { provider: 'openrouter', model: 'nvidia/nemotron-3.5-super-vl:free' },
  { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
  { provider: 'ovh', model: 'Qwen2.5-VL-72B-Instruct' },
  { provider: 'ovh', model: 'qwen3-vl-30b-a3b' },
  { provider: 'workers_ai', model: '@cf/meta/llama-3.2-11b-vision-instruct' },
  { provider: 'cohere', model: 'command-a-vision-07-2025' }
];

export const EMBEDDING_CANDIDATES = [
  { provider: 'workers_ai_embed', model: '@cf/baai/bge-m3' },
  { provider: 'workers_ai_embed', model: '@cf/qwen/qwen3-embedding-0.6b' },
  { provider: 'gemini_embed', model: 'gemini-embedding-001' }
];

export const AUDIO_CANDIDATES = [
  { provider: 'groq_audio', model: 'whisper-large-v3-turbo' },
  { provider: 'workers_ai_audio', model: '@cf/openai/whisper' }
];

export const TTS_CANDIDATES = [
  { provider: 'gemini_tts', model: 'gemini-3.8-flash-tts' },
  { provider: 'gemini_tts', model: 'gemini-2.5-flash-preview-tts' },
  { provider: 'workers_ai_tts', model: '@cf/deepgram/aura-2-es' },
  { provider: 'groq_tts', model: 'canopylabs/orpheus-v1-english' }
];

export const WEAK_TOOL_MODELS = new Set([
  'allam-2-7b',
  'liquid/lfm-3-1.7b:free',
  '@cf/mistral/mistral-7b-instruct-v0.2-lora',
  '@cf/ibm-granite/granite-4.0-h-micro',
  'openai/gpt-oss-20b',
  'openrouter/free'
]);

export const VERIFIED_TOOL_MODELS = new Set([
  'groq:openai/gpt-oss-120b',
  'groq:qwen/qwen3.8-27b',
  'cohere:command-a-plus-05-2026',
  'cohere:command-a-03-2025',
  'workers_ai:@cf/openai/gpt-oss-120b',
  'workers_ai:@cf/qwen/qwen3.8-27b',
  'workers_ai:@cf/deepseek-ai/deepseek-v4.1-flash-1017',
  'openrouter:nvidia/nemotron-3.5-super-vl:free',
  'openrouter:nvidia/nemotron-3-ultra-550b-a55b:free',
  'gemini:gemini-3.6-flash',
  'gemini:gemini-3.5-flash-lite',
  'gemini:gemini-3.8-flash',
  'xkiro:qwen/qwen3-coder-plus:free',
  'xkiro:qwen/qwen3.8-max:free',
  'nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b',
  'mistral:codestral-latest'
]);

export function getModelMaxContext(provider, model = '') {
  const m = String(model).toLowerCase();
  if (provider === 'gemini') return 1_000_000;
  // Uncensored fine-tunes: check before the loose 'mistral' substring rule
  // (Dolphin Mistral 24B is really 128k, not 256k).
  if (m.includes('dolphin-mistral-24b-venice')) return 128_000;
  if (m.includes('cydonia')) return 131_072;
  if (m.includes('lunaris')) return 8_192;
  if (m.includes('mythomax')) return 4_096;
  if (m.includes('codestral') || m.includes('mistral')) return 256_000;
  if (m.includes('allam-2-7b') || m.includes('command-r7b')) return 8_192;
  if (provider === 'workers_ai') {
    if (m.includes('qwen2.5-coder') || m.includes('qwen3') || m.includes('llama-4') || m.includes('gpt-oss-120b') || m.includes('glm-5') || m.includes('deepseek-v4')) return 128_000;
    return 32_768;
  }
  if (provider === 'groq' || provider === 'openrouter' || provider === 'xkiro' || provider === 'kilo' || provider === 'opencode' || provider === 'nvidia' || provider === 'cohere' || provider === 'freemodel' || provider === 'ovh' || provider === 'ollama' || provider === 'siliconflow' || provider === 'modelscope' || provider === 'zhipu' || provider === 'reka' || provider === 'typhoon' || provider === 'iteracompute' || provider === 'routeway' || provider === 'orcarouter' || provider === 'bazaarlink' || provider === 'llm7') {
    return 128_000;
  }
  if (provider === 'github') return 128_000;
  return 32_768;
}

export function getModelMaxInputTokens(provider, model = '') {
  const m = String(model).toLowerCase();
  if (provider === 'groq' && m.includes('qwen3.8')) return 5_500;
  if (provider === 'pollinations_text') return 3_500;
  if (provider === 'github') return 7_500;
  if (m.includes('allam-2-7b')) return 7_500;
  return getModelMaxContext(provider, model);
}

// Models that accept a reasoning-effort / thinking control. Used for
// intent-based candidate filtering, provider forwarding gates, and
// capability metadata in /v1/models + /v1/sync/clients (clients like
// pi-ai/DeepSeek Harness validate reasoning effort against this metadata
// and error out — after slow retries — when it is absent/false).
export const REASONING_MODEL_RE = /(gpt-oss|qwen3|deepseek|kimi|glm-5|glm-4\.7|nemotron-3|thinking|reasoning|(^|\/)o[134](-|$))/i;

export function modelSupportsReasoning(provider, model = '') {
  const m = String(model || '').toLowerCase();
  if (!m) return false;
  if (provider === 'gemini') return /gemini-(2\.5|3)/.test(m);
  if (REASONING_MODEL_RE.test(m)) return true;
  const meta = getProviderMeta(provider);
  return Boolean(meta?.supportsReasoningEffort) && /(gpt-oss|qwen|deepseek|glm|kimi|nemotron|gemini)/.test(m);
}

export function isVisionModel(provider, model = '') {
  const m = String(model).toLowerCase();
  if (provider === 'gemini') return true;
  if (m.includes('vision') || m.includes('-vl') || m.includes('gpt-4o') || m.includes('omni')) return true;
  return false;
}


export const PROVIDER_META = {
  workers_ai: {
    label: 'Cloudflare Workers AI (Built-in)',
    protocol: 'workers-ai',
    envKey: null,
    bindingKey: 'AI',
    supportsTools: true,
    supportsReasoningEffort: true,
    maxTools: 64,
    timeoutMs: 25000
  },
  workers_ai_image: {
    label: 'Cloudflare Workers AI Image (FLUX)',
    protocol: 'workers-ai-image',
    envKey: null,
    bindingKey: 'AI'
  },
  groq: {
    label: 'Groq',
    protocol: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    envKey: 'GROQ_KEYS',
    supportsTools: true,
    supportsReasoningEffort: true,
    maxTools: 128,
    timeoutMs: 60000
  },
  gemini: {
    label: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    envKey: 'GEMINI_KEYS',
    supportsTools: true,
    timeoutMs: 60000
  },
  gemini_image: {
    label: 'Google Gemini Image',
    protocol: 'gemini-image',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    envKey: 'GEMINI_KEYS'
  },
  gemini_video: {
    label: 'Google Gemini Omni/Video',
    protocol: 'gemini-video',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    envKey: 'GEMINI_KEYS'
  },
  openrouter: {
    label: 'OpenRouter (:free pool)',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    envKey: 'OPENROUTER_KEYS',
    supportsTools: true,
    supportsReasoningEffort: true,
    timeoutMs: 60000,
    extraHeaders: {
      'HTTP-Referer': 'https://ai-gateway.workers.dev',
      'X-Title': 'Unified AI Gateway'
    }
  },
  nvidia: {
    label: 'NVIDIA NIM',
    protocol: 'openai',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    envKey: 'NVIDIA_KEYS',
    supportsTools: true,
    maxTools: 128,
    timeoutMs: 15000
  },
  mistral: {
    label: 'Mistral / Codestral',
    protocol: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    envKey: 'MISTRAL_KEYS',
    supportsTools: true,
    maxTools: 128,
    timeoutMs: 60000
  },
  github: {
    label: 'GitHub Models',
    protocol: 'openai',
    baseUrl: 'https://models.github.ai/inference',
    envKey: 'GITHUB_KEYS',
    supportsTools: true,
    timeoutMs: 60000
  },
  cohere: {
    label: 'Cohere (OpenAI compat)',
    protocol: 'openai',
    baseUrl: 'https://api.cohere.com/compatibility/v1',
    envKey: 'COHERE_KEYS',
    supportsTools: true,
    maxTools: 128,
    timeoutMs: 60000
  },
  xkiro: {
    label: 'Xkiro (:free pool)',
    protocol: 'openai',
    baseUrl: 'https://api.xkiro.com/v1',
    envKey: 'XKIRO_KEYS',
    supportsTools: true,
    timeoutMs: 60000
  },
  freemodel: {
    label: 'Freemodel.in',
    protocol: 'openai',
    baseUrl: 'https://freemodel.in/v1',
    envKey: 'FREEMODEL_KEYS',
    supportsTools: true,
    timeoutMs: 60000
  },
  opencode: {
    // OpenCode Zen: free models are $0 but require a free Zen API key
    // (OPENCODE_KEYS env or KV vault via POST /v1/admin/keys). Paid Zen
    // models are blocked by isFreeOnlyBlockedCandidate.
    label: 'OpenCode Zen (free pool)',
    protocol: 'openai',
    baseUrl: 'https://opencode.ai/inference/openai/v1',
    envKey: 'OPENCODE_KEYS',
    supportsTools: true,
    timeoutMs: 60000,
    extraHeaders: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
    }
  },
  kilo: {
    // Kilo Gateway: $0 models verified keyless from non-Workers egress;
    // Workers-egress keyless calls are edge-filtered (see commits), so a
    // free KILO_KEYS key is recommended for reliable serving. Paid
    // catalog blocked by isFreeOnlyBlockedCandidate. If Kilo starts
    // requiring keys, drop keyless and set KILO_KEYS instead.
    label: 'Kilo Gateway (free pool, keyless)',
    protocol: 'openai',
    baseUrl: 'https://ai-gateway.kilo.ai/api/v1',
    envKey: 'KILO_KEYS',
    keyless: true,
    supportsTools: true,
    timeoutMs: 12000,
    extraHeaders: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
    }
  },
  anyapi: {
    label: 'Anyapi.ai',
    protocol: 'openai',
    baseUrl: 'https://api.anyapi.ai/v1',
    envKey: 'ANYAPI_KEYS',
    supportsTools: false,
    timeoutMs: 60000
  },
  puter: {
    label: 'Puter.js (User-Pays AI)',
    protocol: 'puter',
    baseUrl: 'https://api.puter.com',
    envKey: 'PUTER_TOKENS',
    supportsTools: true,
    timeoutMs: 60000
  },
  pollinations_text: {
    label: 'Pollinations Text (Keyless)',
    protocol: 'openai',
    baseUrl: 'https://text.pollinations.ai/openai',
    envKey: null,
    keyless: true,
    supportsTools: true,
    timeoutMs: 60000
  },
  pollinations_image: {
    label: 'Pollinations Image (Keyless + keyed)',
    protocol: 'pollinations-image',
    baseUrl: 'https://image.pollinations.ai',
    envKey: 'POLLINATIONS_KEYS',
    keyless: true
  },
  aihorde_image: {
    // Free, community-run, asynchronous. Never part of the `pics` auto chain:
    // queue times are minutes, so it is reached only through /v1/images/jobs.
    label: 'AI Horde (free community queue)',
    protocol: 'aihorde-image',
    baseUrl: 'https://aihorde.net/api/v2',
    envKey: 'AIHORDE_KEY',
    keyless: true
  },
  workers_ai_embed: {
    label: 'Cloudflare Workers AI Embeddings',
    protocol: 'workers-ai-embed',
    envKey: null,
    bindingKey: 'AI'
  },
  gemini_embed: {
    label: 'Google Gemini Embeddings',
    protocol: 'gemini-embed',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    envKey: 'GEMINI_KEYS'
  },
  groq_audio: {
    label: 'Groq Whisper Audio',
    protocol: 'groq-audio',
    baseUrl: 'https://api.groq.com/openai/v1',
    envKey: 'GROQ_KEYS'
  },
  workers_ai_audio: {
    label: 'Cloudflare Workers AI Whisper',
    protocol: 'workers-ai-audio',
    envKey: null,
    bindingKey: 'AI'
  },
  workers_ai_tts: {
    label: 'Cloudflare Workers AI TTS (Aura)',
    protocol: 'workers-ai-tts',
    envKey: null,
    bindingKey: 'AI'
  },
  groq_tts: {
    label: 'Groq TTS (Orpheus)',
    protocol: 'groq-tts',
    baseUrl: 'https://api.groq.com/openai/v1',
    envKey: 'GROQ_KEYS'
  },
  gemini_tts: {
    label: 'Google Gemini TTS',
    protocol: 'gemini-tts',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    envKey: 'GEMINI_KEYS'
  },
  sealion: {
    label: 'SEA-LION (AI Singapore)',
    protocol: 'openai',
    baseUrl: 'https://api.sea-lion.ai/v1',
    envKey: 'SEALION_KEYS',
    supportsTools: true,
    timeoutMs: 15000
  },
  cerebras: {
    label: 'Cerebras Inference',
    protocol: 'openai',
    baseUrl: 'https://api.cerebras.ai/v1',
    envKey: 'CEREBRAS_KEYS',
    supportsTools: true,
    timeoutMs: 15000
  },
  sambanova: {
    label: 'SambaNova Cloud',
    protocol: 'openai',
    baseUrl: 'https://api.sambanova.ai/v1',
    envKey: 'SAMBANOVA_KEYS',
    supportsTools: true,
    timeoutMs: 15000
  },
  together: {
    label: 'Together AI',
    protocol: 'openai',
    baseUrl: 'https://api.together.ai/v1',
    envKey: 'TOGETHER_KEYS',
    supportsTools: true,
    timeoutMs: 15000
  },
  hyperbolic: {
    label: 'Hyperbolic',
    protocol: 'openai',
    baseUrl: 'https://api.hyperbolic.ai/inference/v1',
    envKey: 'HYPERBOLIC_KEYS',
    supportsTools: false,
    timeoutMs: 15000
  },
  huggingface: {
    label: 'HuggingFace Inference Router',
    protocol: 'openai',
    baseUrl: 'https://router.huggingface.co/v1',
    envKey: 'HF_KEYS',
    supportsTools: true,
    timeoutMs: 20000
  },
  zai: {
    label: 'Z.ai (GLM Free)',
    protocol: 'openai',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    envKey: 'ZAI_KEYS',
    supportsTools: true,
    timeoutMs: 20000
  },
  // ── FreeLLMAPI catalog integrations (free-only; keyed providers stay hidden until key added) ──
  ovh: {
    label: 'OVH AI Endpoints (Free Key)',
    protocol: 'openai',
    baseUrl: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
    envKey: 'OVH_KEYS',
    keyless: false,
    supportsTools: true,
    supportsReasoningEffort: true,
    maxTools: 128,
    timeoutMs: 25000
  },
  siliconflow: {
    label: 'SiliconFlow (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.com/v1',
    envKey: 'SILICONFLOW_KEYS',
    supportsTools: true,
    maxTools: 128,
    timeoutMs: 25000
  },
  ollama: {
    label: 'Ollama Cloud (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://ollama.com/v1',
    envKey: 'OLLAMA_KEYS',
    supportsTools: true,
    supportsReasoningEffort: true,
    timeoutMs: 30000
  },
  modelscope: {
    label: 'ModelScope Inference (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    envKey: 'MODELSCOPE_KEYS',
    supportsTools: true,
    timeoutMs: 30000
  },
  zhipu: {
    label: 'Zhipu AI (GLM Flash Free)',
    protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    envKey: 'ZHIPU_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  reka: {
    label: 'Reka AI (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://api.reka.ai/v1',
    envKey: 'REKA_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  typhoon: {
    label: 'OpenTyphoon (Research Free)',
    protocol: 'openai',
    baseUrl: 'https://api.opentyphoon.ai/v1',
    envKey: 'TYPHOON_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  iteracompute: {
    label: 'IteraCompute (30M/mo Free)',
    protocol: 'openai',
    baseUrl: 'https://api.iteracompute.com/v1',
    envKey: 'ITERACOMPUTE_KEYS',
    supportsTools: true,
    timeoutMs: 30000
  },
  llm7: {
    label: 'LLM7.io (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://api.llm7.io/v1',
    envKey: 'LLM7_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  llmkiwi: {
    label: 'LLM.kiwi (Free Plan: auto/hrllm)',
    protocol: 'openai',
    baseUrl: 'https://api.llm.kiwi/v1',
    envKey: 'LLMKIWI_KEYS',
    supportsTools: true,
    timeoutMs: 20000
  },
  freeinference: {
    label: 'FreeInference (Free Research)',
    protocol: 'openai',
    baseUrl: 'https://freeinference.org/v1',
    envKey: 'FREEINFERENCE_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  routeway: {
    label: 'Routeway (:free pool)',
    protocol: 'openai',
    baseUrl: 'https://api.routeway.ai/v1',
    envKey: 'ROUTEWAY_KEYS',
    supportsTools: true,
    timeoutMs: 25000,
    extraHeaders: { 'User-Agent': 'Mozilla/5.0 FreeLLMAPI/1.0' }
  },
  bazaarlink: {
    label: 'BazaarLink (:free pool)',
    protocol: 'openai',
    baseUrl: 'https://api.bazaarlink.ai/v1',
    envKey: 'BAZAARLINK_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  orcarouter: {
    label: 'OrcaRouter (:free pool)',
    protocol: 'openai',
    baseUrl: 'https://api.orcarouter.ai/v1',
    envKey: 'ORCAROUTER_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  unorouter: {
    label: 'UnoRouter (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://api.unorouter.com/v1',
    envKey: 'UNOROUTER_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  navy: {
    label: 'NavyAI (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://api.navy/v1',
    envKey: 'NAVY_KEYS',
    supportsTools: true,
    timeoutMs: 25000,
    extraHeaders: { 'User-Agent': 'FreeLLMAPI/1.0' }
  },
  nara: {
    label: 'NaraRouter (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://router.bynara.id/v1',
    envKey: 'NARA_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  ainative: {
    label: 'AINative Studio (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://api.ainative.studio/api/v1',
    envKey: 'AINATIVE_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  aion: {
    label: 'Aion Labs (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://api.aionlabs.ai/v1',
    envKey: 'AION_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  longcat: {
    label: 'LongCat AI (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://api.longcat.chat/openai/v1',
    envKey: 'LONGCAT_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  moondream: {
    label: 'Moondream Vision ($5/mo Free)',
    protocol: 'openai',
    baseUrl: 'https://api.moondream.ai/v1',
    envKey: 'MOONDREAM_KEYS',
    supportsTools: false,
    timeoutMs: 25000
  },
  qianfan: {
    label: 'Baidu Qianfan (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://qianfan.baidubce.com/v2',
    envKey: 'QIANFAN_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  volcengine: {
    label: 'Volcengine Ark (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    envKey: 'VOLCENGINE_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  xfyun: {
    label: 'iFlytek Spark (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://spark-api-open.xf-yun.com/v1',
    envKey: 'XFYUN_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  logfare: {
    label: 'Logfare AI (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://logfare.ai/v1',
    envKey: 'LOGFARE_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  simplellm: {
    label: 'SimpleLLM (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://api.simplellm.eu/v1',
    envKey: 'SIMPLELLM_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  airforce: {
    label: 'Airforce API (Free Tier)',
    protocol: 'openai',
    baseUrl: 'https://api.airforce/v1',
    envKey: 'AIRFORCE_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  },
  requesty: {
    label: 'Requesty (:free pool)',
    protocol: 'openai',
    baseUrl: 'https://router.requesty.ai/v1',
    envKey: 'REQUESTY_KEYS',
    supportsTools: true,
    timeoutMs: 25000
  }
};
