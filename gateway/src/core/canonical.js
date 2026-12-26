/**
 * Canonical Intermediate Representation (CanonicalMessage IR) and deterministic
 * protocol translation helpers across OpenAI, Anthropic, and Google Gemini.
 *
 * Runtime constraints:
 * - Zero external dependencies.
 * - Pure Web-standard ESM (Cloudflare Workers + Node >=18 compatible).
 * - Safe for flat concatenation by scripts/bundle.mjs (no colliding top-level names).
 */

export const CANONICAL_PROTOCOL_FAMILIES = new Set(['openai', 'anthropic', 'gemini']);
export const SKIP_THOUGHT_SIGNATURE_VALIDATOR = 'skip_thought_signature_validator';
export const MAX_TOOL_CALL_ID_LENGTH = 40;
export const MAX_TOOL_NAME_LENGTH = 64;
export const ANTHROPIC_MAX_STRICT_TOOLS = 256;

const CANONICAL_CALL_ID_RE = /^call_[a-f0-9]{8}$/;
const VALID_TOOL_NAME_RE = /^[a-zA-Z0-9_.:-]+$/;
const ANTHROPIC_NATIVE_TOOL_ID_RE = /^(?:toolu|srvtoolu)_[a-zA-Z0-9_-]+$/;
const GEMINI_3_PLUS_RE = /(?:^|\/)gemini-(?:[3-9]|\d{2,})(?:[._-]|$)/i;

/**
 * Compute a deterministic 8-char lowercase hex hash (FNV-1a 32-bit).
 * Pure JS so it runs identically in Cloudflare Workers and Node without node:crypto.
 */
export function hashToolId8(input) {
  const str = String(input ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Normalize any tool-call ID deterministically into `call_<hash8>` (13 chars <= 40).
 * Already-normalized `call_<hash8>` IDs are preserved idempotently.
 */
export function normalizeToolCallId(rawId, fallbackSeed = '') {
  const raw = typeof rawId === 'string' ? rawId.trim() : '';
  if (raw && CANONICAL_CALL_ID_RE.test(raw)) return raw;
  const seed = raw || String(fallbackSeed || 'tool_call');
  return `call_${hashToolId8(seed)}`;
}

/**
 * Bidirectional deterministic lookup map between provider-native tool-call IDs
 * and canonical `call_<hash8>` IDs. Handles rare 32-bit hash collisions cleanly.
 */
export function createToolCallIdMap() {
  const originalToCanonical = new Map();
  const canonicalToOriginal = new Map();

  function toCanonical(rawId, fallbackSeed = '') {
    const raw = typeof rawId === 'string' ? rawId.trim() : '';
    const lookupKey = raw || `__anon_${String(fallbackSeed || originalToCanonical.size)}`;
    if (originalToCanonical.has(lookupKey)) {
      return originalToCanonical.get(lookupKey);
    }

    let candidate = normalizeToolCallId(raw, lookupKey);
    let collision = 0;
    while (canonicalToOriginal.has(candidate) && canonicalToOriginal.get(candidate) !== lookupKey) {
      collision += 1;
      candidate = `call_${hashToolId8(`${lookupKey}#${collision}`)}`;
    }

    originalToCanonical.set(lookupKey, candidate);
    canonicalToOriginal.set(candidate, raw || candidate);
    return candidate;
  }

  function toOriginal(canonicalId) {
    return canonicalToOriginal.get(String(canonicalId || '')) ?? null;
  }

  return {
    toCanonical,
    toOriginal,
    hasCanonical: (id) => canonicalToOriginal.has(String(id || '')),
    hasOriginal: (id) => originalToCanonical.has(String(id || '')),
    entries: () => [...canonicalToOriginal.entries()],
    get size() {
      return canonicalToOriginal.size;
    }
  };
}

/**
 * Validate tool function name against OpenAI's strict <=64 char and safe identifier rules.
 */
export function validateToolName(name) {
  if (typeof name !== 'string' || !name.length) {
    return { ok: false, name: '', error: 'Tool name must be a non-empty string' };
  }
  if (name.length > MAX_TOOL_NAME_LENGTH) {
    return {
      ok: false,
      name,
      error: `Tool name "${name.slice(0, 24)}..." exceeds ${MAX_TOOL_NAME_LENGTH} characters (${name.length})`
    };
  }
  if (!VALID_TOOL_NAME_RE.test(name)) {
    return {
      ok: false,
      name,
      error: `Tool name "${name}" contains unsupported characters (allowed: [a-zA-Z0-9_.:-])`
    };
  }
  return { ok: true, name };
}

/**
 * Assert tool name validity, throwing an Error with `.code = 'invalid_tool_name'`.
 */
export function assertValidToolName(name) {
  const res = validateToolName(name);
  if (!res.ok) {
    const err = new Error(res.error);
    err.code = 'invalid_tool_name';
    err.status = 400;
    throw err;
  }
  return res.name;
}

/**
 * Detect whether a Gemini model identifier targets Gemini 3+ (requires thoughtSignature on tool loops).
 */
export function isGemini3PlusModel(modelId) {
  return GEMINI_3_PLUS_RE.test(String(modelId || ''));
}

export function canonicalTextOf(content) {
  if (content === null || content === undefined) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(part => {
      if (typeof part === 'string') return part;
      if (part?.type === 'text') return part.text || '';
      if (part?.type === 'input_text') return part.text || '';
      if (part?.type === 'output_text') return part.text || '';
      return '';
    }).join('');
  }
  return String(content);
}

function parseInlineDataUrl(url) {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(String(url || ''));
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function safeJsonObjectParse(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function canonicalMessageParts(msg) {
  if (!msg || typeof msg !== 'object') return [];
  if (Array.isArray(msg.parts)) return msg.parts;
  if (Array.isArray(msg.content)) return msg.content;
  if (typeof msg.content === 'string') return msg.content ? [{ type: 'text', text: msg.content }] : [];
  return [];
}

/**
 * Construct a CanonicalMessage `{ role, parts }`.
 */
export function createCanonicalMessage(role, parts = []) {
  return {
    role,
    parts: Array.isArray(parts) ? parts : []
  };
}

function normalizeImagePartFromOpenAI(part) {
  const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
  if (!url) return null;
  const inline = parseInlineDataUrl(url);
  if (inline) {
    return { type: 'image', mimeType: inline.mimeType, data: inline.data, url };
  }
  return { type: 'image', url };
}

/**
 * Convert OpenAI Chat Completions `messages[]` (or CanonicalMessage[]) into CanonicalMessage[].
 */
export function openAIToCanonicalMessages(messages = [], options = {}) {
  const idMap = options.idMap || createToolCallIdMap();
  const toolNameByCallId = new Map();
  const out = [];

  for (let msgIdx = 0; msgIdx < (messages || []).length; msgIdx++) {
    const msg = messages[msgIdx];
    if (!msg || typeof msg !== 'object') continue;

    // Accept already-canonical messages directly (supporting both `parts` and `content[]`).
    if (Array.isArray(msg.parts) || (Array.isArray(msg.content) && msg.content.some(p =>
      p?.type === 'reasoning' || p?.type === 'tool_call' || p?.type === 'tool_result'
    ))) {
      const rawParts = canonicalMessageParts(msg);
      const parts = [];
      for (let pIdx = 0; pIdx < rawParts.length; pIdx++) {
        const p = rawParts[pIdx];
        if (!p || typeof p !== 'object') continue;
        if (p.type === 'tool_call') {
          const callId = idMap.toCanonical(p.callId || p.id, `${msgIdx}:${pIdx}:${p.name || 'tool'}`);
          const name = p.name || 'tool';
          toolNameByCallId.set(callId, name);
          parts.push({
            type: 'tool_call',
            callId,
            originalId: p.originalId || p.callId || p.id || callId,
            name,
            argsJson: typeof p.argsJson === 'string' ? p.argsJson : JSON.stringify(p.args ?? {}),
            ...(p.thoughtSignature ? { thoughtSignature: p.thoughtSignature } : {}),
            ...(p.originProvider ? { originProvider: p.originProvider } : {})
          });
        } else if (p.type === 'tool_result') {
          const callId = idMap.toCanonical(p.callId || p.tool_call_id, `${msgIdx}:${pIdx}`);
          const name = p.name || toolNameByCallId.get(callId) || 'tool';
          parts.push({
            type: 'tool_result',
            callId,
            originalId: p.originalId || p.callId || p.tool_call_id || callId,
            name,
            content: typeof p.content === 'string' ? p.content : canonicalTextOf(p.content),
            isError: Boolean(p.isError ?? p.is_error)
          });
        } else if (p.type === 'reasoning') {
          parts.push({
            type: 'reasoning',
            text: p.text || '',
            originProvider: p.originProvider || options.originProvider || 'openai',
            ...(p.signature ? { signature: p.signature } : {}),
            ...(p.redacted ? { redacted: true } : {}),
            ...(p.data ? { data: p.data } : {}),
            ...(p.fieldKey ? { fieldKey: p.fieldKey } : {})
          });
        } else if (p.type === 'text') {
          parts.push({ type: 'text', text: p.text || '' });
        } else if (p.type === 'image') {
          parts.push({ ...p });
        }
      }
      out.push(createCanonicalMessage(msg.role || 'user', parts));
      continue;
    }

    if (msg.role === 'system' || msg.role === 'developer') {
      const text = canonicalTextOf(msg.content);
      out.push(createCanonicalMessage(msg.role, text ? [{ type: 'text', text }] : []));
      continue;
    }

    if (msg.role === 'tool') {
      const callId = idMap.toCanonical(msg.tool_call_id, `${msgIdx}:tool_result`);
      const name = msg.name || toolNameByCallId.get(callId) || 'tool';
      out.push(createCanonicalMessage('tool', [{
        type: 'tool_result',
        callId,
        originalId: msg.tool_call_id || callId,
        name,
        content: canonicalTextOf(msg.content),
        isError: Boolean(msg.is_error || msg.isError)
      }]));
      continue;
    }

    if (msg.role === 'assistant') {
      // If upstream-preserving metadata was attached for same-family round-trip, recover verbatim order.
      if (Array.isArray(msg._canonical_blocks) && msg._canonical_blocks.length) {
        const recoveredParts = [];
        for (let bIdx = 0; bIdx < msg._canonical_blocks.length; bIdx++) {
          const b = msg._canonical_blocks[bIdx];
          if (!b) continue;
          if (b.type === 'tool_call') {
            const callId = idMap.toCanonical(b.callId || b.originalId, `${msgIdx}:${bIdx}:${b.name || 'tool'}`);
            const name = b.name || 'tool';
            toolNameByCallId.set(callId, name);
            recoveredParts.push({
              ...b,
              callId,
              originalId: b.originalId || b.callId || callId
            });
          } else {
            recoveredParts.push({ ...b });
          }
        }
        out.push(createCanonicalMessage('assistant', recoveredParts));
        continue;
      }

      const parts = [];
      if (Array.isArray(msg.thinking_blocks)) {
        for (const tb of msg.thinking_blocks) {
          if (!tb) continue;
          if (tb.type === 'redacted_thinking' && tb.data) {
            parts.push({ type: 'reasoning', text: '', originProvider: 'anthropic', redacted: true, data: tb.data });
          } else if (tb.type === 'thinking') {
            parts.push({
              type: 'reasoning',
              text: tb.thinking || '',
              originProvider: 'anthropic',
              ...(tb.signature ? { signature: tb.signature } : {})
            });
          }
        }
      } else if (typeof msg.reasoning_content === 'string' && msg.reasoning_content) {
        parts.push({
          type: 'reasoning',
          text: msg.reasoning_content,
          originProvider: msg._originProvider || options.originProvider || 'openai',
          fieldKey: 'reasoning_content',
          ...(msg.extra_content?.google?.thought_signature ? { signature: msg.extra_content.google.thought_signature } : {})
        });
      } else if (typeof msg.reasoning === 'string' && msg.reasoning) {
        parts.push({
          type: 'reasoning',
          text: msg.reasoning,
          originProvider: msg._originProvider || options.originProvider || 'openai',
          fieldKey: 'reasoning'
        });
      }

      const text = canonicalTextOf(msg.content);
      if (text) parts.push({ type: 'text', text });

      for (let cIdx = 0; cIdx < (msg.tool_calls || []).length; cIdx++) {
        const call = msg.tool_calls[cIdx];
        if (!call) continue;
        const name = call.function?.name || call.name || 'tool';
        const rawId = call.id || '';
        const callId = idMap.toCanonical(rawId, `${msgIdx}:${cIdx}:${name}`);
        toolNameByCallId.set(callId, name);
        const thoughtSignature =
          call.extra_content?.google?.thought_signature ||
          call.thoughtSignature ||
          call.thought_signature ||
          undefined;
        const originProvider = thoughtSignature
          ? 'gemini'
          : (call._originProvider || msg._originProvider || options.originProvider || undefined);
        parts.push({
          type: 'tool_call',
          callId,
          originalId: rawId || callId,
          name,
          argsJson: typeof call.function?.arguments === 'string'
            ? call.function.arguments
            : JSON.stringify(call.function?.arguments ?? call.args ?? {}),
          ...(thoughtSignature ? { thoughtSignature } : {}),
          ...(originProvider ? { originProvider } : {})
        });
      }

      out.push(createCanonicalMessage('assistant', parts));
      continue;
    }

    // user role
    const userParts = [];
    if (typeof msg.content === 'string') {
      if (msg.content) userParts.push({ type: 'text', text: msg.content });
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (typeof part === 'string') {
          userParts.push({ type: 'text', text: part });
        } else if (part?.type === 'text' || part?.type === 'input_text') {
          userParts.push({ type: 'text', text: part.text || '' });
        } else if (part?.type === 'image_url') {
          const img = normalizeImagePartFromOpenAI(part);
          if (img) userParts.push(img);
        }
      }
    }
    out.push(createCanonicalMessage('user', userParts));
  }

  return out;
}

/**
 * Convert Anthropic Messages API `messages[]` + `system` into CanonicalMessage[].
 * Preserves `thinking` (with `signature`) and `redacted_thinking` blocks verbatim in order.
 */
export function anthropicToCanonicalMessages(messages = [], system = null, options = {}) {
  const idMap = options.idMap || createToolCallIdMap();
  const toolNameByCallId = new Map();
  const out = [];

  const systemText = canonicalTextOf(system);
  if (systemText) {
    out.push(createCanonicalMessage('system', [{ type: 'text', text: systemText }]));
  }

  for (let msgIdx = 0; msgIdx < (messages || []).length; msgIdx++) {
    const msg = messages[msgIdx];
    if (!msg) continue;
    const role = msg.role === 'assistant' ? 'assistant' : 'user';

    if (typeof msg.content === 'string') {
      out.push(createCanonicalMessage(role, msg.content ? [{ type: 'text', text: msg.content }] : []));
      continue;
    }

    const blocks = Array.isArray(msg.content) ? msg.content : [];
    if (role === 'assistant') {
      const parts = [];
      for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
        const block = blocks[bIdx];
        if (!block) continue;
        if (block.type === 'thinking') {
          parts.push({
            type: 'reasoning',
            text: block.thinking || '',
            originProvider: 'anthropic',
            ...(block.signature ? { signature: block.signature } : {})
          });
        } else if (block.type === 'redacted_thinking') {
          parts.push({
            type: 'reasoning',
            text: '',
            originProvider: 'anthropic',
            redacted: true,
            data: block.data || ''
          });
        } else if (block.type === 'text') {
          parts.push({ type: 'text', text: block.text || '' });
        } else if (block.type === 'tool_use') {
          const name = block.name || 'tool';
          const rawId = block.id || '';
          const callId = idMap.toCanonical(rawId, `${msgIdx}:${bIdx}:${name}`);
          toolNameByCallId.set(callId, name);
          parts.push({
            type: 'tool_call',
            callId,
            originalId: rawId || callId,
            name,
            argsJson: JSON.stringify(block.input ?? {}),
            originProvider: 'anthropic'
          });
        }
      }
      out.push(createCanonicalMessage('assistant', parts));
      continue;
    }

    // User turn: tool_result blocks become canonical `tool` messages before any user text/image.
    const toolParts = [];
    const userParts = [];
    for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
      const block = blocks[bIdx];
      if (!block) continue;
      if (block.type === 'tool_result') {
        const rawId = block.tool_use_id || '';
        const callId = idMap.toCanonical(rawId, `${msgIdx}:${bIdx}:tool_result`);
        const name = toolNameByCallId.get(callId) || 'tool';
        toolParts.push({
          type: 'tool_result',
          callId,
          originalId: rawId || callId,
          name,
          content: canonicalTextOf(block.content),
          isError: Boolean(block.is_error)
        });
      } else if (block.type === 'text') {
        userParts.push({ type: 'text', text: block.text || '' });
      } else if (block.type === 'image') {
        const source = block.source || {};
        if (source.type === 'base64') {
          const mediaType = source.media_type || 'image/png';
          userParts.push({
            type: 'image',
            mimeType: mediaType,
            data: source.data || '',
            url: `data:${mediaType};base64,${source.data || ''}`
          });
        } else if (source.type === 'url' && source.url) {
          userParts.push({ type: 'image', url: source.url });
        }
      }
    }
    if (toolParts.length) out.push(createCanonicalMessage('tool', toolParts));
    if (userParts.length || !toolParts.length) out.push(createCanonicalMessage('user', userParts));
  }

  return out;
}

/**
 * Convert Gemini `contents[]` + `systemInstruction` into CanonicalMessage[].
 * Preserves `Part.thoughtSignature` verbatim on `reasoning` and `tool_call` parts.
 */
export function geminiToCanonicalMessages(contents = [], systemInstruction = null, options = {}) {
  const idMap = options.idMap || createToolCallIdMap();
  const out = [];

  if (systemInstruction) {
    const sysParts = Array.isArray(systemInstruction.parts) ? systemInstruction.parts : [];
    const sysText = sysParts.map(p => p?.text || '').filter(Boolean).join('\n\n');
    if (sysText) out.push(createCanonicalMessage('system', [{ type: 'text', text: sysText }]));
  }

  const pendingCallIdsByName = new Map();

  for (let cIdx = 0; cIdx < (contents || []).length; cIdx++) {
    const item = contents[cIdx];
    if (!item) continue;
    const rawParts = Array.isArray(item.parts) ? item.parts : [];

    if (item.role === 'model') {
      const parts = [];
      for (let pIdx = 0; pIdx < rawParts.length; pIdx++) {
        const p = rawParts[pIdx];
        if (!p) continue;
        if (p.thought) {
          parts.push({
            type: 'reasoning',
            text: p.text || '',
            originProvider: 'gemini',
            ...(p.thoughtSignature ? { signature: p.thoughtSignature } : {})
          });
        } else if (p.functionCall) {
          const fc = p.functionCall;
          const name = fc.name || 'tool';
          const rawId = fc.id || `gem_${cIdx}_${pIdx}_${name}`;
          const callId = idMap.toCanonical(rawId);
          const queue = pendingCallIdsByName.get(name) || [];
          queue.push({ callId, originalId: fc.id || callId });
          pendingCallIdsByName.set(name, queue);
          parts.push({
            type: 'tool_call',
            callId,
            originalId: fc.id || callId,
            name,
            argsJson: JSON.stringify(fc.args ?? {}),
            originProvider: 'gemini',
            ...(p.thoughtSignature ? { thoughtSignature: p.thoughtSignature } : {})
          });
        } else if (p.text !== undefined) {
          if (p.thoughtSignature) {
            parts.push({
              type: 'reasoning',
              text: '',
              originProvider: 'gemini',
              signature: p.thoughtSignature
            });
          }
          if (p.text) parts.push({ type: 'text', text: p.text });
        }
      }
      out.push(createCanonicalMessage('assistant', parts));
      continue;
    }

    // user role (may contain functionResponse parts and/or user text/media)
    const toolParts = [];
    const userParts = [];
    for (let pIdx = 0; pIdx < rawParts.length; pIdx++) {
      const p = rawParts[pIdx];
      if (!p) continue;
      if (p.functionResponse) {
        const fr = p.functionResponse;
        const name = fr.name || 'tool';
        let callId;
        let originalId = fr.id;
        if (fr.id) {
          callId = idMap.toCanonical(fr.id);
        } else {
          const queue = pendingCallIdsByName.get(name);
          const matched = queue && queue.length ? queue.shift() : null;
          callId = matched ? matched.callId : idMap.toCanonical(`gem_resp_${cIdx}_${pIdx}_${name}`);
          originalId = matched ? matched.originalId : callId;
        }
        const respVal = fr.response?.result !== undefined
          ? fr.response.result
          : (fr.response !== undefined ? fr.response : '');
        const content = typeof respVal === 'string' ? respVal : JSON.stringify(respVal);
        toolParts.push({
          type: 'tool_result',
          callId,
          originalId: originalId || callId,
          name,
          content,
          isError: Boolean(fr.response?.isError || fr.response?.error)
        });
      } else if (p.text !== undefined) {
        userParts.push({ type: 'text', text: p.text });
      } else if (p.inlineData) {
        const mimeType = p.inlineData.mimeType || 'image/png';
        const data = p.inlineData.data || '';
        userParts.push({
          type: 'image',
          mimeType,
          data,
          url: `data:${mimeType};base64,${data}`
        });
      } else if (p.fileData?.fileUri) {
        userParts.push({ type: 'image', url: p.fileData.fileUri });
      }
    }
    if (toolParts.length) out.push(createCanonicalMessage('tool', toolParts));
    if (userParts.length || !toolParts.length) out.push(createCanonicalMessage('user', userParts));
  }

  return out;
}

/**
 * Translate CanonicalMessage[] -> OpenAI Chat Completions `messages[]`.
 * Strips all foreign provider signatures (`thoughtSignature`, Anthropic `thinking` signatures, etc.).
 * Enforces deterministic `call_<hash8>` (<=40 char) tool call IDs.
 */
export function canonicalToOpenAIMessages(canonicalMessages = [], options = {}) {
  const idMap = options.idMap || createToolCallIdMap();
  const preserveSameFamily = options.preserveSameFamily === true;
  const preserveAnthropicMetadata = options.preserveAnthropicMetadata === true;
  const preserveGeminiMetadata = options.preserveGeminiMetadata === true;
  const out = [];

  for (let idx = 0; idx < (canonicalMessages || []).length; idx++) {
    const msg = canonicalMessages[idx];
    if (!msg) continue;
    const parts = canonicalMessageParts(msg);

    if (msg.role === 'system' || msg.role === 'developer') {
      out.push({
        role: msg.role,
        content: parts.filter(p => p?.type === 'text').map(p => p.text || '').join('')
      });
      continue;
    }

    if (msg.role === 'tool') {
      for (let pIdx = 0; pIdx < parts.length; pIdx++) {
        const p = parts[pIdx];
        if (p?.type !== 'tool_result') continue;
        const callId = idMap.toCanonical(p.callId || p.originalId, `${idx}:${pIdx}`);
        out.push({
          role: 'tool',
          tool_call_id: callId,
          content: typeof p.content === 'string' ? p.content : canonicalTextOf(p.content)
        });
      }
      continue;
    }

    if (msg.role === 'assistant') {
      let text = '';
      const toolCalls = [];
      const anthropicBlocks = [];
      const openaiReasoning = [];

      for (let pIdx = 0; pIdx < parts.length; pIdx++) {
        const p = parts[pIdx];
        if (!p) continue;
        if (p.type === 'text') {
          text += p.text || '';
        } else if (p.type === 'reasoning') {
          if (preserveSameFamily && p.originProvider === 'openai' && p.fieldKey) {
            openaiReasoning.push(p);
          } else if (preserveAnthropicMetadata && p.originProvider === 'anthropic') {
            if (p.redacted && p.data) {
              anthropicBlocks.push({ type: 'redacted_thinking', data: p.data });
            } else if (p.signature) {
              anthropicBlocks.push({ type: 'thinking', thinking: p.text || '', signature: p.signature });
            }
          }
          // Foreign thinking signatures are stripped cleanly here.
        } else if (p.type === 'tool_call') {
          const callId = idMap.toCanonical(p.callId || p.originalId, `${idx}:${pIdx}:${p.name || 'tool'}`);
          const tc = {
            id: callId,
            type: 'function',
            function: {
              name: p.name || 'tool',
              arguments: typeof p.argsJson === 'string' ? p.argsJson : JSON.stringify(p.args ?? {})
            }
          };
          if (preserveGeminiMetadata && p.originProvider === 'gemini' && p.thoughtSignature) {
            tc.extra_content = { google: { thought_signature: p.thoughtSignature } };
          }
          toolCalls.push(tc);
        }
      }

      const oaiMsg = {
        role: 'assistant',
        content: text || (toolCalls.length ? null : '')
      };
      if (toolCalls.length) oaiMsg.tool_calls = toolCalls;
      for (const r of openaiReasoning) {
        if (r.fieldKey === 'reasoning_content' && r.text) oaiMsg.reasoning_content = r.text;
        else if (r.fieldKey === 'reasoning' && r.text) oaiMsg.reasoning = r.text;
      }
      if (preserveAnthropicMetadata && anthropicBlocks.length) {
        oaiMsg.thinking_blocks = anthropicBlocks;
      }
      out.push(oaiMsg);
      continue;
    }

    // user role
    const userContent = [];
    for (const p of parts) {
      if (!p) continue;
      if (p.type === 'text') {
        userContent.push({ type: 'text', text: p.text || '' });
      } else if (p.type === 'image') {
        const url = p.url || (p.data ? `data:${p.mimeType || 'image/png'};base64,${p.data}` : '');
        if (url) userContent.push({ type: 'image_url', image_url: url });
      }
    }
    if (userContent.some(p => p.type !== 'text') || userContent.length > 1) {
      out.push({ role: 'user', content: userContent });
    } else if (userContent.length === 1) {
      out.push({ role: 'user', content: userContent[0].text });
    } else {
      out.push({ role: 'user', content: '' });
    }
  }

  return out;
}

function normalizeBlocksForAnthropicMerge(content) {
  if (Array.isArray(content)) return content;
  if (content === undefined || content === null || content === '') return [];
  return [{ type: 'text', text: String(content) }];
}

function reorderAnthropicUserBlocks(blocks) {
  // Anthropic requires ALL tool_result blocks to precede ANY text/image blocks in a user message.
  const toolResults = [];
  const other = [];
  for (const b of blocks) {
    if (!b) continue;
    if (b.type === 'tool_result') toolResults.push(b);
    else other.push(b);
  }
  return [...toolResults, ...other];
}

/**
 * Translate CanonicalMessage[] -> `{ system, messages }` for Anthropic Messages API.
 * - Same-family Anthropic `thinking` + `signature` and `redacted_thinking` blocks are preserved verbatim in order.
 * - Foreign reasoning/signatures (Gemini `thoughtSignature`, OpenAI reasoning) are stripped completely.
 * - Adjacent `tool` messages and `user` messages are merged with ALL `tool_result` blocks placed before any `text`.
 */
export function canonicalToAnthropicMessages(canonicalMessages = [], options = {}) {
  const idMap = options.idMap || createToolCallIdMap();
  const systemParts = [];
  const rawMessages = [];

  // Pre-build tool ID resolution so tool_use and tool_result share identical IDs.
  const resolveAnthropicToolId = (part, fallbackSeed) => {
    if (part?.originProvider === 'anthropic' && ANTHROPIC_NATIVE_TOOL_ID_RE.test(part.originalId || '')) {
      return part.originalId;
    }
    return idMap.toCanonical(part?.callId || part?.originalId, fallbackSeed);
  };

  const resolvedIdByCanonical = new Map();
  for (let idx = 0; idx < (canonicalMessages || []).length; idx++) {
    const msg = canonicalMessages[idx];
    if (!msg || msg.role !== 'assistant') continue;
    const parts = canonicalMessageParts(msg);
    for (let pIdx = 0; pIdx < parts.length; pIdx++) {
      const p = parts[pIdx];
      if (p?.type !== 'tool_call') continue;
      const canonId = idMap.toCanonical(p.callId || p.originalId, `${idx}:${pIdx}:${p.name || 'tool'}`);
      resolvedIdByCanonical.set(canonId, resolveAnthropicToolId(p, `${idx}:${pIdx}`));
    }
  }

  for (let idx = 0; idx < (canonicalMessages || []).length; idx++) {
    const msg = canonicalMessages[idx];
    if (!msg) continue;
    const parts = canonicalMessageParts(msg);

    if (msg.role === 'system' || msg.role === 'developer') {
      const text = parts.filter(p => p?.type === 'text').map(p => p.text || '').join('');
      if (text) systemParts.push(text);
      continue;
    }

    if (msg.role === 'tool') {
      const blocks = [];
      for (let pIdx = 0; pIdx < parts.length; pIdx++) {
        const p = parts[pIdx];
        if (p?.type !== 'tool_result') continue;
        const canonId = idMap.toCanonical(p.callId || p.originalId, `${idx}:${pIdx}`);
        const toolUseId = resolvedIdByCanonical.get(canonId) || canonId;
        const block = {
          type: 'tool_result',
          tool_use_id: toolUseId,
          content: typeof p.content === 'string' ? p.content : canonicalTextOf(p.content)
        };
        if (p.isError) block.is_error = true;
        blocks.push(block);
      }
      if (blocks.length) rawMessages.push({ role: 'user', content: blocks });
      continue;
    }

    if (msg.role === 'assistant') {
      const blocks = [];
      for (let pIdx = 0; pIdx < parts.length; pIdx++) {
        const p = parts[pIdx];
        if (!p) continue;
        if (p.type === 'reasoning') {
          // Only replay verbatim Anthropic thinking/redacted_thinking blocks; strip all foreign reasoning.
          if (p.originProvider === 'anthropic') {
            if (p.redacted && p.data) {
              blocks.push({ type: 'redacted_thinking', data: p.data });
            } else if (p.signature) {
              blocks.push({ type: 'thinking', thinking: p.text || '', signature: p.signature });
            }
          }
        } else if (p.type === 'text') {
          if (p.text) blocks.push({ type: 'text', text: p.text });
        } else if (p.type === 'tool_call') {
          const canonId = idMap.toCanonical(p.callId || p.originalId, `${idx}:${pIdx}:${p.name || 'tool'}`);
          const toolId = resolvedIdByCanonical.get(canonId) || canonId;
          blocks.push({
            type: 'tool_use',
            id: toolId,
            name: p.name || 'tool',
            input: safeJsonObjectParse(p.argsJson)
          });
        }
      }
      rawMessages.push({ role: 'assistant', content: blocks.length ? blocks : '' });
      continue;
    }

    // user role
    const blocks = [];
    for (const p of parts) {
      if (!p) continue;
      if (p.type === 'text') {
        blocks.push({ type: 'text', text: p.text || '' });
      } else if (p.type === 'image') {
        if (p.data && p.mimeType) {
          blocks.push({ type: 'image', source: { type: 'base64', media_type: p.mimeType, data: p.data } });
        } else if (p.url) {
          const inline = parseInlineDataUrl(p.url);
          if (inline) {
            blocks.push({ type: 'image', source: { type: 'base64', media_type: inline.mimeType, data: inline.data } });
          } else {
            blocks.push({ type: 'image', source: { type: 'url', url: p.url } });
          }
        }
      }
    }
    rawMessages.push({ role: 'user', content: blocks });
  }

  // Merge adjacent same-role turns and enforce tool_result-before-text inside every user message.
  const merged = [];
  for (const msg of rawMessages) {
    const last = merged[merged.length - 1];
    if (last && last.role === msg.role) {
      const combined = [
        ...normalizeBlocksForAnthropicMerge(last.content),
        ...normalizeBlocksForAnthropicMerge(msg.content)
      ];
      last.content = msg.role === 'user' ? reorderAnthropicUserBlocks(combined) : combined;
    } else {
      merged.push({
        role: msg.role,
        content: msg.role === 'user' && Array.isArray(msg.content)
          ? reorderAnthropicUserBlocks(msg.content)
          : msg.content
      });
    }
  }

  const messages = merged.map(m => ({
    role: m.role,
    content: Array.isArray(m.content) && m.content.length === 1 && m.content[0].type === 'text'
      ? m.content[0].text
      : m.content
  }));

  return {
    system: systemParts.filter(Boolean).join('\n\n') || undefined,
    messages
  };
}

/**
 * Translate CanonicalMessage[] -> `{ systemInstruction, contents }` for Google Gemini API.
 * - Preserves Gemini `Part.thoughtSignature` verbatim on same-family replay.
 * - Strips foreign signatures; emits `skip_thought_signature_validator` ONLY when migrating
 *   foreign history into Gemini 3+ tool turns (`targetGemini3Plus || isGemini3PlusModel(model)`).
 * - Groups parallel `functionCall` parts in `model` turns and merges consecutive `tool` results
 *   into a single `user` turn containing all `functionResponse` parts without interleaving.
 */
export function canonicalToGeminiContents(canonicalMessages = [], options = {}) {
  const idMap = options.idMap || createToolCallIdMap();
  const targetGemini3Plus = Boolean(
    options.targetGemini3Plus ||
    options.injectSkipThoughtSignatureValidator ||
    isGemini3PlusModel(options.model)
  );
  const systemParts = [];
  const contents = [];
  const toolNameByCallId = new Map();
  const geminiNativeIdByCanonId = new Map();

  for (let idx = 0; idx < (canonicalMessages || []).length; idx++) {
    const msg = canonicalMessages[idx];
    if (!msg) continue;
    const parts = canonicalMessageParts(msg);

    if (msg.role === 'system' || msg.role === 'developer') {
      const text = parts.filter(p => p?.type === 'text').map(p => p.text || '').join('');
      if (text) systemParts.push(text);
      continue;
    }

    if (msg.role === 'tool') {
      const frParts = [];
      for (let pIdx = 0; pIdx < parts.length; pIdx++) {
        const p = parts[pIdx];
        if (p?.type !== 'tool_result') continue;
        const canonId = idMap.toCanonical(p.callId || p.originalId, `${idx}:${pIdx}`);
        const name = (p.name && p.name !== 'tool')
          ? p.name
          : (toolNameByCallId.get(canonId) || p.name || 'tool');
        const responseObj = p.isError
          ? { error: typeof p.content === 'string' ? p.content : canonicalTextOf(p.content) }
          : { result: typeof p.content === 'string' ? p.content : canonicalTextOf(p.content) };
        const fr = {
          functionResponse: {
            name,
            response: responseObj
          }
        };
        if (geminiNativeIdByCanonId.has(canonId)) {
          fr.functionResponse.id = geminiNativeIdByCanonId.get(canonId);
        }
        frParts.push(fr);
      }
      if (frParts.length) {
        const prev = contents[contents.length - 1];
        // Merge consecutive tool results into ONE user turn so parallel functionResponses are never split.
        if (prev && prev.role === 'user' && prev.parts.every(pt => Boolean(pt.functionResponse))) {
          prev.parts.push(...frParts);
        } else {
          contents.push({ role: 'user', parts: frParts });
        }
      }
      continue;
    }

    if (msg.role === 'assistant') {
      const thoughtParts = [];
      const textParts = [];
      const callParts = [];
      let injectedSkipForTurn = false;

      for (let pIdx = 0; pIdx < parts.length; pIdx++) {
        const p = parts[pIdx];
        if (!p) continue;
        if (p.type === 'reasoning') {
          if (p.originProvider === 'gemini') {
            if (p.text) {
              thoughtParts.push({
                thought: true,
                text: p.text,
                ...(p.signature ? { thoughtSignature: p.signature } : {})
              });
            } else if (p.signature) {
              thoughtParts.push({ thought: true, text: '', thoughtSignature: p.signature });
            }
          }
          // Foreign Anthropic/OpenAI reasoning signatures are never forwarded to Gemini.
        } else if (p.type === 'text') {
          if (p.text) textParts.push({ text: p.text });
        } else if (p.type === 'tool_call') {
          const canonId = idMap.toCanonical(p.callId || p.originalId, `${idx}:${pIdx}:${p.name || 'tool'}`);
          const name = p.name || 'tool';
          toolNameByCallId.set(canonId, name);
          if (
            p.originProvider === 'gemini' &&
            p.originalId &&
            p.originalId !== canonId &&
            !String(p.originalId).startsWith('gem_') &&
            !ANTHROPIC_NATIVE_TOOL_ID_RE.test(p.originalId)
          ) {
            geminiNativeIdByCanonId.set(canonId, p.originalId);
          }
          const args = safeJsonObjectParse(p.argsJson);
          const part = { functionCall: { name, args } };

          if (p.thoughtSignature && (!p.originProvider || p.originProvider === 'gemini')) {
            part.thoughtSignature = p.thoughtSignature;
          } else if (!p.thoughtSignature && targetGemini3Plus && !injectedSkipForTurn) {
            part.thoughtSignature = SKIP_THOUGHT_SIGNATURE_VALIDATOR;
            injectedSkipForTurn = true;
          }
          callParts.push(part);
        }
      }

      // Group: thoughts -> text -> all parallel functionCalls (zero interleaving).
      const modelParts = [...thoughtParts, ...textParts, ...callParts];
      contents.push({ role: 'model', parts: modelParts.length ? modelParts : [{ text: '' }] });
      continue;
    }

    // user role
    const userParts = [];
    for (const p of parts) {
      if (!p) continue;
      if (p.type === 'text') {
        userParts.push({ text: p.text || '' });
      } else if (p.type === 'image') {
        if (p.data && p.mimeType) {
          userParts.push({ inlineData: { mimeType: p.mimeType, data: p.data } });
        } else if (p.url) {
          const inline = parseInlineDataUrl(p.url);
          if (inline) userParts.push({ inlineData: { mimeType: inline.mimeType, data: inline.data } });
          else userParts.push({ fileData: { fileUri: p.url } });
        }
      }
    }
    contents.push({ role: 'user', parts: userParts.length ? userParts : [{ text: '' }] });
  }

  return {
    systemInstruction: systemParts.filter(Boolean).length
      ? { parts: [{ text: systemParts.filter(Boolean).join('\n\n') }] }
      : undefined,
    contents
  };
}

/**
 * Normalize/downgrade JSON Schema for strict structured output & tool schemas across protocols.
 * Never mutates input. Returns `{ schema, strict, downgraded, strippedKeywords }`.
 */
export function downgradeStrictSchema(rawSchema, targetProtocol = 'openai', options = {}) {
  const strictRequested = Boolean(options.strict);
  const strippedKeywords = new Set();
  let downgraded = false;

  if (!rawSchema || typeof rawSchema !== 'object' || Array.isArray(rawSchema)) {
    return {
      schema: { type: 'object', properties: {} },
      strict: strictRequested,
      downgraded: false,
      strippedKeywords: []
    };
  }

  const seen = new WeakSet();

  function cloneAndNormalize(node, isRoot = false, depth = 0) {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) {
      return node.map(item => cloneAndNormalize(item, false, depth + 1));
    }
    if (depth > 32 || seen.has(node)) {
      downgraded = true;
      strippedKeywords.add('$recursive');
      return { type: 'object' };
    }
    seen.add(node);

    const out = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === '$schema' || k === '$id' || k.startsWith('x-')) {
        strippedKeywords.add(k);
        continue;
      }
      if (k === 'nullable') {
        strippedKeywords.add('nullable');
        continue;
      }
      out[k] = cloneAndNormalize(v, false, depth + 1);
    }

    // Handle OpenAPI `nullable: true` -> JSON Schema type array
    if (node.nullable === true && typeof out.type === 'string' && out.type !== 'null') {
      if (targetProtocol !== 'gemini' || options.geminiMode !== 'openapi') {
        out.type = [out.type, 'null'];
      }
    }

    // Convert `oneOf` -> `anyOf` for OpenAI & Anthropic
    if (out.oneOf !== undefined && (targetProtocol === 'openai' || targetProtocol === 'anthropic')) {
      strippedKeywords.add('oneOf');
      if (out.anyOf === undefined) out.anyOf = out.oneOf;
      delete out.oneOf;
    }

    if (targetProtocol === 'openai') {
      if (strictRequested) {
        const openaiUnsupported = ['allOf', 'not', 'dependentRequired', 'dependentSchemas', 'if', 'then', 'else'];
        for (const kw of openaiUnsupported) {
          if (out[kw] !== undefined) {
            strippedKeywords.add(kw);
            delete out[kw];
            downgraded = true;
          }
        }
        if (isRoot && out.anyOf !== undefined && out.type !== 'object') {
          downgraded = true;
        }
        if (out.type === 'object' || (out.properties && typeof out.properties === 'object')) {
          if (out.additionalProperties !== false) {
            out.additionalProperties = false;
          }
          if (out.properties && typeof out.properties === 'object') {
            const propKeys = Object.keys(out.properties);
            const existingReq = new Set(Array.isArray(out.required) ? out.required : []);
            for (const key of propKeys) {
              if (!existingReq.has(key)) {
                const propSchema = out.properties[key];
                if (propSchema && typeof propSchema === 'object') {
                  if (typeof propSchema.type === 'string' && propSchema.type !== 'null') {
                    propSchema.type = [propSchema.type, 'null'];
                  } else if (Array.isArray(propSchema.type) && !propSchema.type.includes('null')) {
                    propSchema.type = [...propSchema.type, 'null'];
                  }
                }
                existingReq.add(key);
              }
            }
            out.required = propKeys;
          }
        }
      }
    } else if (targetProtocol === 'anthropic') {
      const anthropicUnsupported = [
        'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
        'maxItems', 'uniqueItems', 'not', 'if', 'then', 'else',
        'dependentRequired', 'dependentSchemas'
      ];
      if (strictRequested) {
        for (const kw of anthropicUnsupported) {
          if (out[kw] !== undefined) {
            strippedKeywords.add(kw);
            delete out[kw];
            downgraded = true;
          }
        }
        if (out.minItems !== undefined && Number(out.minItems) > 1) {
          strippedKeywords.add('minItems');
          delete out.minItems;
          downgraded = true;
        }
        if (out.anyOf !== undefined && (out.type !== undefined || out.properties !== undefined)) {
          strippedKeywords.add('type+anyOf');
          delete out.type;
          delete out.properties;
          downgraded = true;
        }
        if (out.allOf !== undefined) {
          strippedKeywords.add('allOf');
          delete out.allOf;
          downgraded = true;
        }
        if (out.type === 'object' || (out.properties && typeof out.properties === 'object')) {
          out.additionalProperties = false;
        }
        for (const defsKey of ['$defs', 'definitions']) {
          if (out[defsKey] && typeof out[defsKey] === 'object') {
            for (const [defName, defVal] of Object.entries(out[defsKey])) {
              const serialized = JSON.stringify(defVal || {});
              if (
                serialized.includes(`"#/${defsKey}/${defName}"`) ||
                serialized.includes(`"#"`)
              ) {
                strippedKeywords.add('recursive_$ref');
                downgraded = true;
              }
            }
          }
        }
      }
    } else if (targetProtocol === 'gemini') {
      if (options.geminiMode === 'openapi') {
        for (const kw of ['additionalProperties', '$defs', 'definitions', 'exclusiveMinimum', 'exclusiveMaximum']) {
          if (out[kw] !== undefined) {
            strippedKeywords.add(kw);
            delete out[kw];
            downgraded = true;
          }
        }
      } else {
        for (const kw of ['dependentRequired', 'dependentSchemas']) {
          if (out[kw] !== undefined) {
            strippedKeywords.add(kw);
            delete out[kw];
            downgraded = true;
          }
        }
      }
    }

    seen.delete(node);
    return out;
  }

  const schema = cloneAndNormalize(rawSchema, true, 0);
  return {
    schema,
    strict: strictRequested && !downgraded,
    downgraded,
    strippedKeywords: [...strippedKeywords]
  };
}

/**
 * Parse a Gemini `generateContent` JSON response into a canonical assistant response object.
 */
export function canonicalResponseFromGemini(gem, model = '') {
  const candidate = gem?.candidates?.[0] || {};
  const rawParts = candidate.content?.parts || [];
  const idMap = createToolCallIdMap();
  const parts = [];

  for (let i = 0; i < rawParts.length; i++) {
    const part = rawParts[i];
    if (!part) continue;
    if (part.thought) {
      parts.push({
        type: 'reasoning',
        text: part.text || '',
        originProvider: 'gemini',
        ...(part.thoughtSignature ? { signature: part.thoughtSignature } : {})
      });
    } else if (part.functionCall) {
      const name = part.functionCall.name || 'tool';
      const rawId = part.functionCall.id || '';
      const callId = idMap.toCanonical(rawId, `gem:${i}:${name}`);
      parts.push({
        type: 'tool_call',
        callId,
        originalId: rawId || callId,
        name,
        argsJson: JSON.stringify(part.functionCall.args || {}),
        originProvider: 'gemini',
        ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {})
      });
    } else if (part.text !== undefined) {
      if (part.thoughtSignature) {
        parts.push({
          type: 'reasoning',
          text: '',
          originProvider: 'gemini',
          signature: part.thoughtSignature
        });
      }
      if (part.text) parts.push({ type: 'text', text: part.text });
    }
  }

  const usageMeta = gem?.usageMetadata || {};
  const promptTokens = usageMeta.promptTokenCount || 0;
  const completionTokens = usageMeta.candidatesTokenCount || 0;
  const hasToolCalls = parts.some(p => p.type === 'tool_call');

  return {
    id: gem?.responseId || `resp_${hashToolId8(JSON.stringify(parts).slice(0, 64))}`,
    model: model || gem?.modelVersion || gem?.model || '',
    originProvider: 'gemini',
    message: createCanonicalMessage('assistant', parts),
    finishReason: hasToolCalls ? 'tool_calls' : (candidate.finishReason || 'STOP'),
    usage: {
      promptTokens,
      completionTokens,
      totalTokens: usageMeta.totalTokenCount || promptTokens + completionTokens
    }
  };
}

/**
 * Parse an Anthropic Messages JSON response into a canonical assistant response object.
 */
export function canonicalResponseFromAnthropic(anth, model = '') {
  const blocks = Array.isArray(anth?.content) ? anth.content : [];
  const idMap = createToolCallIdMap();
  const parts = [];

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!block) continue;
    if (block.type === 'thinking') {
      parts.push({
        type: 'reasoning',
        text: block.thinking || '',
        originProvider: 'anthropic',
        ...(block.signature ? { signature: block.signature } : {})
      });
    } else if (block.type === 'redacted_thinking') {
      parts.push({
        type: 'reasoning',
        text: '',
        originProvider: 'anthropic',
        redacted: true,
        data: block.data || ''
      });
    } else if (block.type === 'text') {
      parts.push({ type: 'text', text: block.text || '' });
    } else if (block.type === 'tool_use') {
      const name = block.name || 'tool';
      const rawId = block.id || '';
      const callId = idMap.toCanonical(rawId, `anth:${i}:${name}`);
      parts.push({
        type: 'tool_call',
        callId,
        originalId: rawId || callId,
        name,
        argsJson: JSON.stringify(block.input ?? {}),
        originProvider: 'anthropic'
      });
    }
  }

  const usage = anth?.usage || {};
  const inputTokens = usage.input_tokens || 0;
  const outputTokens = usage.output_tokens || 0;

  return {
    id: anth?.id || `msg_${hashToolId8(JSON.stringify(parts).slice(0, 64))}`,
    model: model || anth?.model || '',
    originProvider: 'anthropic',
    message: createCanonicalMessage('assistant', parts),
    finishReason: anth?.stop_reason || 'end_turn',
    usage: {
      promptTokens: inputTokens,
      completionTokens: outputTokens,
      totalTokens: inputTokens + outputTokens
    }
  };
}

/**
 * Parse an OpenAI Chat Completions JSON response into a canonical assistant response object.
 */
export function canonicalResponseFromOpenAI(oai, model = '') {
  const choice = oai?.choices?.[0] || {};
  const msg = choice.message || {};
  const messages = openAIToCanonicalMessages([msg]);
  const usage = oai?.usage || {};
  const promptTokens = usage.prompt_tokens || 0;
  const completionTokens = usage.completion_tokens || 0;

  return {
    id: oai?.id || `chatcmpl-${hashToolId8(JSON.stringify(msg).slice(0, 64))}`,
    model: model || oai?.model || '',
    originProvider: 'openai',
    message: messages[0] || createCanonicalMessage('assistant', []),
    finishReason: choice.finish_reason || 'stop',
    usage: {
      promptTokens,
      completionTokens,
      totalTokens: usage.total_tokens || promptTokens + completionTokens
    }
  };
}

/**
 * Check if a raw tool-arguments string is valid, complete JSON (empty string counts as `{}` only when closed).
 */
export function isCompleteToolArgsJson(rawArgs) {
  if (typeof rawArgs !== 'string') return false;
  const trimmed = rawArgs.trim();
  if (!trimmed) return true;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

/**
 * Streaming partial JSON tool-delta buffer & incomplete-stream detector.
 * Buffers fragmented tool-call deltas (OpenAI, Anthropic, Gemini) and safely
 * discards any truncated/unclosed tool calls when a stream aborts mid-JSON.
 */
export class StreamingToolDeltaBuffer {
  constructor(protocol = 'openai') {
    this.protocol = protocol;
    this.text = '';
    this.reasoning = [];
    this.toolCalls = new Map();
    this.anthropicBlockOrder = [];
    this.anthropicBlocks = new Map();
    this.finishReason = null;
    this.sawDone = false;
    this.usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    this.idMap = createToolCallIdMap();
  }

  pushOpenAIChunk(chunk) {
    if (!chunk || typeof chunk !== 'object') return;
    if (chunk.usage) {
      this.usage.promptTokens = chunk.usage.prompt_tokens ?? this.usage.promptTokens;
      this.usage.completionTokens = chunk.usage.completion_tokens ?? this.usage.completionTokens;
      this.usage.totalTokens = chunk.usage.total_tokens ?? (this.usage.promptTokens + this.usage.completionTokens);
    }
    const choice = chunk.choices?.[0];
    if (!choice) return;
    const delta = choice.delta || {};

    if (typeof delta.content === 'string' && delta.content) {
      this.text += delta.content;
    }
    if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
      this._appendReasoning('openai', delta.reasoning_content, undefined, 'reasoning_content');
    } else if (typeof delta.reasoning === 'string' && delta.reasoning) {
      this._appendReasoning('openai', delta.reasoning, undefined, 'reasoning');
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        if (!tc || typeof tc !== 'object') continue;
        const index = Number.isInteger(tc.index) ? tc.index : 0;
        const existing = this.toolCalls.get(index) || {
          index,
          rawId: '',
          callId: '',
          name: '',
          argsBuffer: '',
          hasExplicitDelta: false,
          stopped: false,
          thoughtSignature: undefined,
          originProvider: 'openai'
        };
        if (tc.id) existing.rawId = tc.id;
        if (tc.function?.name) existing.name = tc.function.name;
        if (typeof tc.function?.arguments === 'string') {
          existing.argsBuffer += tc.function.arguments;
          if (tc.function.arguments.length > 0) existing.hasExplicitDelta = true;
        }
        const sig = tc.extra_content?.google?.thought_signature || tc.thoughtSignature;
        if (sig) {
          existing.thoughtSignature = sig;
          existing.originProvider = 'gemini';
        }
        existing.callId = this.idMap.toCanonical(existing.rawId, `stream:${index}:${existing.name || 'tool'}`);
        this.toolCalls.set(index, existing);
      }
    }

    if (choice.finish_reason) {
      this.finishReason = choice.finish_reason;
      for (const tc of this.toolCalls.values()) {
        tc.stopped = true;
      }
    }
  }

  pushAnthropicEvent(eventType, data) {
    if (!data || typeof data !== 'object') return;
    const type = eventType || data.type || '';

    if (type === 'message_start') {
      const msg = data.message || {};
      this.usage.promptTokens = msg.usage?.input_tokens ?? this.usage.promptTokens;
      this.usage.completionTokens = msg.usage?.output_tokens ?? this.usage.completionTokens;
      this.usage.totalTokens = this.usage.promptTokens + this.usage.completionTokens;
    } else if (type === 'content_block_start') {
      const idx = Number.isInteger(data.index) ? data.index : this.anthropicBlockOrder.length;
      const cb = data.content_block || {};
      this.anthropicBlockOrder.push(idx);
      if (cb.type === 'thinking') {
        const block = { type: 'reasoning', text: cb.thinking || '', originProvider: 'anthropic', signature: cb.signature || '', stopped: false };
        this.anthropicBlocks.set(idx, block);
        this.reasoning.push(block);
      } else if (cb.type === 'redacted_thinking') {
        const block = { type: 'reasoning', text: '', originProvider: 'anthropic', redacted: true, data: cb.data || '', stopped: false };
        this.anthropicBlocks.set(idx, block);
        this.reasoning.push(block);
      } else if (cb.type === 'text') {
        this.anthropicBlocks.set(idx, { type: 'text', text: cb.text || '', stopped: false });
        if (cb.text) this.text += cb.text;
      } else if (cb.type === 'tool_use') {
        const rawId = cb.id || '';
        const name = cb.name || 'tool';
        const callId = this.idMap.toCanonical(rawId, `anth_stream:${idx}:${name}`);
        const hasInitialInput = cb.input && typeof cb.input === 'object' && Object.keys(cb.input).length > 0;
        const tc = {
          index: idx,
          rawId: rawId || callId,
          callId,
          name,
          argsBuffer: hasInitialInput ? JSON.stringify(cb.input) : '',
          hasExplicitDelta: false,
          stopped: false,
          originProvider: 'anthropic'
        };
        this.toolCalls.set(idx, tc);
        this.anthropicBlocks.set(idx, { type: 'tool_call_ref', index: idx });
      }
    } else if (type === 'content_block_delta') {
      const idx = Number.isInteger(data.index) ? data.index : 0;
      const delta = data.delta || {};
      const block = this.anthropicBlocks.get(idx);
      if (delta.type === 'text_delta' && typeof delta.text === 'string') {
        this.text += delta.text;
        if (block && block.type === 'text') block.text += delta.text;
      } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
        if (block && block.type === 'reasoning') block.text += delta.thinking;
      } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string') {
        if (block && block.type === 'reasoning') block.signature = (block.signature || '') + delta.signature;
      } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
        const tc = this.toolCalls.get(idx);
        if (tc) {
          tc.argsBuffer += delta.partial_json;
          tc.hasExplicitDelta = true;
        }
      }
    } else if (type === 'content_block_stop') {
      const idx = Number.isInteger(data.index) ? data.index : 0;
      const block = this.anthropicBlocks.get(idx);
      if (block) block.stopped = true;
      const tc = this.toolCalls.get(idx);
      if (tc) tc.stopped = true;
    } else if (type === 'message_delta') {
      if (data.delta?.stop_reason) this.finishReason = data.delta.stop_reason;
      if (data.usage?.output_tokens !== undefined) {
        this.usage.completionTokens = data.usage.output_tokens;
        this.usage.totalTokens = this.usage.promptTokens + this.usage.completionTokens;
      }
    } else if (type === 'message_stop') {
      this.sawDone = true;
    }
  }

  pushGeminiChunk(chunk) {
    if (!chunk || typeof chunk !== 'object') return;
    const usage = chunk.usageMetadata || {};
    if (usage.promptTokenCount) this.usage.promptTokens = usage.promptTokenCount;
    if (usage.candidatesTokenCount) this.usage.completionTokens = usage.candidatesTokenCount;
    if (usage.totalTokenCount) this.usage.totalTokens = usage.totalTokenCount;

    const candidate = chunk.candidates?.[0];
    if (!candidate) return;
    const parts = candidate.content?.parts || [];
    for (const part of parts) {
      if (!part) continue;
      if (part.thought) {
        this._appendReasoning('gemini', part.text || '', part.thoughtSignature, undefined);
      } else if (part.functionCall) {
        const idx = this.toolCalls.size;
        const name = part.functionCall.name || 'tool';
        const rawId = part.functionCall.id || '';
        const callId = this.idMap.toCanonical(rawId, `gem_stream:${idx}:${name}`);
        let args = part.functionCall.args;
        if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
        this.toolCalls.set(idx, {
          index: idx,
          rawId: rawId || callId,
          callId,
          name,
          argsBuffer: JSON.stringify(args),
          hasExplicitDelta: false,
          stopped: true,
          thoughtSignature: part.thoughtSignature || undefined,
          originProvider: 'gemini'
        });
      } else if (part.text !== undefined) {
        if (part.thoughtSignature) {
          this._appendReasoning('gemini', '', part.thoughtSignature, undefined);
        }
        if (part.text) this.text += part.text;
      }
    }
    if (candidate.finishReason) {
      this.finishReason = candidate.finishReason;
      this.sawDone = true;
    }
  }

  _appendReasoning(originProvider, text, signature, fieldKey) {
    const last = this.reasoning[this.reasoning.length - 1];
    if (last && last.originProvider === originProvider && !last.redacted && !last.stopped && last.fieldKey === fieldKey) {
      if (text) last.text += text;
      if (signature) last.signature = signature;
      return;
    }
    this.reasoning.push({
      type: 'reasoning',
      text: text || '',
      originProvider,
      ...(signature ? { signature } : {}),
      ...(fieldKey ? { fieldKey } : {})
    });
  }

  markDone() {
    this.sawDone = true;
  }

  finalize({ aborted = false } = {}) {
    const orderedCalls = [...this.toolCalls.values()].sort((a, b) => a.index - b.index);
    const completeToolCalls = [];
    const discardedToolCalls = [];
    const cleanTermination = !aborted && (this.sawDone || this.finishReason !== null);
    let incompleteReason = aborted ? 'stream_aborted' : null;

    for (const tc of orderedCalls) {
      const trimmed = tc.argsBuffer.trim();
      let validJson = false;
      if (!trimmed) {
        // Empty arguments buffer is only a valid empty `{}` call when the block/stream cleanly completed.
        validJson = tc.stopped && cleanTermination;
      } else {
        try {
          JSON.parse(trimmed);
          validJson = true;
        } catch {
          validJson = false;
        }
      }

      const blockClosed = tc.stopped || cleanTermination;
      if (validJson && blockClosed && !aborted) {
        completeToolCalls.push({
          type: 'tool_call',
          callId: tc.callId,
          originalId: tc.rawId || tc.callId,
          name: tc.name || 'tool',
          argsJson: trimmed || '{}',
          ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
          ...(tc.originProvider ? { originProvider: tc.originProvider } : {})
        });
      } else {
        if (!validJson && !incompleteReason) incompleteReason = 'invalid_tool_json';
        else if (!blockClosed && !incompleteReason) incompleteReason = 'unclosed_tool_block';
        discardedToolCalls.push({
          callId: tc.callId,
          originalId: tc.rawId || tc.callId,
          name: tc.name || 'tool',
          partialJson: tc.argsBuffer,
          reason: !validJson ? 'invalid_json' : (aborted ? 'stream_aborted' : 'unclosed_block')
        });
      }
    }

    const parts = [];
    for (const r of this.reasoning) {
      const copy = {
        type: 'reasoning',
        text: r.text || '',
        originProvider: r.originProvider
      };
      if (r.signature) copy.signature = r.signature;
      if (r.redacted) copy.redacted = true;
      if (r.data) copy.data = r.data;
      if (r.fieldKey) copy.fieldKey = r.fieldKey;
      parts.push(copy);
    }
    if (this.text) parts.push({ type: 'text', text: this.text });
    for (const tc of completeToolCalls) parts.push(tc);

    const incomplete = aborted || discardedToolCalls.length > 0 || (!cleanTermination && orderedCalls.length > 0);
    if (incomplete && !incompleteReason) incompleteReason = 'stream_aborted';

    return {
      complete: !incomplete,
      incomplete,
      incompleteReason,
      message: createCanonicalMessage('assistant', parts),
      completeToolCalls,
      discardedToolCalls,
      text: this.text,
      reasoning: parts.filter(p => p.type === 'reasoning'),
      finishReason: this.finishReason,
      usage: { ...this.usage }
    };
  }
}

export function createStreamToolDeltaBuffer(protocol = 'openai') {
  return new StreamingToolDeltaBuffer(protocol);
}

/**
 * Parse a complete or truncated SSE text payload into a finalized CanonicalMessage result.
 * Detects `[STREAM_ABORT_EOF]` markers or missing stream termination and discards partial tool deltas.
 */
export function consumeSseToCanonical(sseText, protocol = 'openai', { aborted = false } = {}) {
  const buffer = new StreamingToolDeltaBuffer(protocol);
  const raw = String(sseText || '');
  const detectedAbort = aborted || raw.includes('[STREAM_ABORT_EOF]');
  const blocks = raw.split(/\r?\n\r?\n/);

  for (const block of blocks) {
    if (!block.trim()) continue;
    let event = '';
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    const data = dataLines.join('\n');
    if (!data) continue;
    if (data === '[DONE]') {
      buffer.markDone();
      continue;
    }
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      continue;
    }
    if (protocol === 'anthropic') buffer.pushAnthropicEvent(event, json);
    else if (protocol === 'gemini') buffer.pushGeminiChunk(json);
    else buffer.pushOpenAIChunk(json);
  }

  return buffer.finalize({ aborted: detectedAbort });
}
