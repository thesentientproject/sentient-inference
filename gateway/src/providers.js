import { getProviderMeta, REASONING_MODEL_RE } from './config.js';

const SCHEMA_STRIP_KEYS = new Set([
  '$schema', '$id', '$comment', '$defs', 'definitions', '$ref',
  'additionalProperties', 'strict', 'propertyNames', 'examples', 'default',
  'allOf', 'not', 'if', 'then', 'else', 'dependentRequired', 'dependentSchemas',
  'patternProperties', 'dependencies', 'readOnly', 'writeOnly', 'deprecated',
  'title', 'contentEncoding', 'contentMediaType',
  'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength',
  'pattern', 'minItems', 'maxItems', 'uniqueItems', 'minProperties', 'maxProperties',
  'nullable', 'discriminator', 'xml', 'externalDocs'
]);

export function sanitizeToolSchema(schema, depth = 0, defs = null) {
  if (!schema || typeof schema !== 'object' || depth > 8) return { type: 'object', properties: {} };
  if (Array.isArray(schema)) return schema.slice(0, 20).map(x => sanitizeToolSchema(x, depth + 1, defs));

  const activeDefs = defs || schema.$defs || schema.definitions || null;
  if (schema.$ref && activeDefs && typeof schema.$ref === 'string') {
    const refName = schema.$ref.split('/').pop();
    if (refName && activeDefs[refName]) {
      return sanitizeToolSchema(activeDefs[refName], depth + 1, activeDefs);
    }
  }

  // Merge simple allOf intersections (common in Zod/MCP tool schemas) before sanitizing
  if (Array.isArray(schema.allOf) && schema.allOf.length) {
    const merged = { ...schema };
    delete merged.allOf;
    const props = { ...(merged.properties || {}) };
    const req = new Set(Array.isArray(merged.required) ? merged.required : []);
    for (const part of schema.allOf) {
      const cleanPart = sanitizeToolSchema(part, depth + 1, activeDefs);
      if (cleanPart.properties) Object.assign(props, cleanPart.properties);
      if (Array.isArray(cleanPart.required)) cleanPart.required.forEach(r => req.add(r));
      if (!merged.type && cleanPart.type) merged.type = cleanPart.type;
    }
    if (Object.keys(props).length) {
      merged.type = merged.type || 'object';
      merged.properties = props;
    }
    if (req.size) merged.required = [...req];
    return sanitizeToolSchema(merged, depth + 1, activeDefs);
  }

  // Flatten simple nullable anyOf / oneOf: [{type:'string'},{type:'null'}] -> {type:'string'}
  const union = schema.anyOf || schema.oneOf;
  if (Array.isArray(union) && union.length) {
    const nonNull = union.filter(u => u && u.type !== 'null');
    if (nonNull.length >= 1) {
      const merged = { ...nonNull[0] };
      if (schema.description && !merged.description) merged.description = schema.description;
      return sanitizeToolSchema(merged, depth + 1, activeDefs);
    }
  }

  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (SCHEMA_STRIP_KEYS.has(k)) continue;
    if (k === 'const') {
      out.enum = [v];
      if (!out.type) out.type = typeof v === 'number' ? 'number' : (typeof v === 'boolean' ? 'boolean' : 'string');
    } else if (k === 'type' && Array.isArray(v)) {
      const nonNullType = v.find(t => t && t !== 'null');
      out.type = nonNullType || 'string';
    } else if (k === 'properties' && v && typeof v === 'object') {
      out.properties = {};
      for (const [pk, pv] of Object.entries(v)) {
        out.properties[pk] = sanitizeToolSchema(pv, depth + 1, activeDefs);
      }
    } else if (k === 'items' && v && typeof v === 'object') {
      const itemSchema = Array.isArray(v) ? (v[0] || { type: 'string' }) : v;
      out.items = sanitizeToolSchema(itemSchema, depth + 1, activeDefs);
    } else if (k === 'enum' && Array.isArray(v)) {
      if (v.length > 0) out.enum = v;
    } else {
      out[k] = v;
    }
  }
  if (!out.type && out.properties) out.type = 'object';
  if (out.type === 'object') {
    if (!out.properties || typeof out.properties !== 'object') out.properties = {};
    if (Array.isArray(out.required)) {
      out.required = out.required.filter(r => Object.prototype.hasOwnProperty.call(out.properties, r));
      if (!out.required.length) delete out.required;
    }
  } else if (Array.isArray(out.required)) {
    delete out.required;
  }
  return out;
}

const NORMALIZED_TOOLS_CACHE = new WeakMap();

export function normalizeInputTools(rawTools) {
  if (!Array.isArray(rawTools) || !rawTools.length) {
    return { tools: [], forwardMap: new Map(), reverseMap: new Map(), allowedNames: new Set(), normalizedLookup: new Map() };
  }
  const cached = NORMALIZED_TOOLS_CACHE.get(rawTools);
  if (cached) return cached;
  const flat = [];
  for (const t of rawTools) {
    if (!t || typeof t !== 'object') continue;
    if (Array.isArray(t.functionDeclarations)) {
      for (const fd of t.functionDeclarations) {
        if (fd?.name) flat.push({ name: fd.name, description: fd.description || '', parameters: fd.parameters });
      }
      continue;
    }
    if (t.type === 'function' && t.function?.name) {
      flat.push({ name: t.function.name, description: t.function.description || '', parameters: t.function.parameters });
    } else if (t.name) {
      flat.push({ name: t.name, description: t.description || '', parameters: t.parameters || t.input_schema || t.inputSchema });
    }
  }

  const forwardMap = new Map();
  const reverseMap = new Map();
  const allowedNames = new Set();
  const normalizedLookup = new Map();
  const usedSafeNames = new Set();
  const tools = [];

  const descCap = flat.length > 80 ? 180 : 512;
  for (const item of flat) {
    const origName = String(item.name);
    let safeBase = origName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'tool';
    let safeName = safeBase;
    let suffix = 2;
    while (usedSafeNames.has(safeName)) {
      safeName = `${safeBase.slice(0, 56)}_${suffix++}`;
    }
    usedSafeNames.add(safeName);
    forwardMap.set(origName, safeName);
    if (safeName !== origName) reverseMap.set(safeName, origName);
    allowedNames.add(origName);
    allowedNames.add(safeName);
    normalizedLookup.set(origName.toLowerCase().replace(/[^a-z0-9]/g, ''), origName);

    tools.push({
      type: 'function',
      function: {
        name: safeName,
        description: String(item.description || '').slice(0, descCap),
        parameters: sanitizeToolSchema(item.parameters)
      }
    });
  }
  const result = { tools, forwardMap, reverseMap, allowedNames, normalizedLookup };
  NORMALIZED_TOOLS_CACHE.set(rawTools, result);
  return result;
}

/**
 * Selects up to `maxTools` tools while preserving core IDE/coding tools,
 * tools referenced in conversation history, and tools matching recent user intent.
 * Works on both raw OpenAI/Anthropic tool objects and normalized tools.
 */
export function selectToolsForProvider(tools, messages = [], maxTools = 128) {
  if (!Array.isArray(tools) || !maxTools || tools.length <= maxTools) return tools;
  const usedNames = new Set();
  const recentTokens = new Set();
  const msgs = Array.isArray(messages) ? messages : [];
  for (const m of msgs) {
    if (m?.role === 'tool' && m.name) usedNames.add(String(m.name));
    if (Array.isArray(m?.tool_calls)) {
      for (const tc of m.tool_calls) {
        const n = tc?.function?.name || tc?.name;
        if (n) usedNames.add(String(n));
      }
    }
  }
  const tokRe = /[a-z0-9_-]{3,}/g;
  const subRe = /[a-z0-9]{3,}/g;
  for (const m of msgs.slice(-6)) {
    const rawTxt = typeof m?.content === 'string'
      ? m.content
      : (Array.isArray(m?.content) ? m.content.map(p => (typeof p?.text === 'string' ? p.text : '')).join(' ') : '');
    if (!rawTxt) continue;
    const txt = (rawTxt.length > 2000 ? rawTxt.slice(-2000) : rawTxt).toLowerCase();
    tokRe.lastIndex = 0;
    let match;
    while ((match = tokRe.exec(txt)) !== null) {
      const w = match[0];
      recentTokens.add(w);
      if (w.includes('_') || w.includes('-')) {
        subRe.lastIndex = 0;
        let sm;
        while ((sm = subRe.exec(w)) !== null) recentTokens.add(sm[0]);
      }
    }
  }
  const hasRecent = recentTokens.size > 0;
  // 4-tier bucketed selection preserves exact score ordering while skipping
  // sort on unboosted tail items: >200 (boosted/core+match), ==200 (core),
  // 1..199 (MCP partial match), 0 (remaining MCP).
  const tierHigh = [];
  const tierCore = [];
  const tierMid = [];
  const tierZero = [];
  for (let idx = 0; idx < tools.length; idx++) {
    const t = tools[idx];
    const name = String(t?.function?.name || t?.name || '');
    const lower = name.toLowerCase();
    let score = 0;
    if (usedNames.has(name)) score += 1000;
    if (hasRecent && recentTokens.has(lower)) score += 500;
    const isBuiltIn = !lower.startsWith('extension_') && !lower.startsWith('mcp_');
    if (isBuiltIn) score += 200;
    if (hasRecent) {
      let start = 0;
      for (let i = 0; i <= lower.length; i++) {
        if (i === lower.length || lower.charCodeAt(i) === 95 || lower.charCodeAt(i) === 45) {
          if (i - start >= 3 && recentTokens.has(lower.slice(start, i))) score += 50;
          start = i + 1;
        }
      }
    }
    if (score > 200) tierHigh.push({ t, idx, score });
    else if (score === 200) tierCore.push({ t, idx });
    else if (score > 0) tierMid.push({ t, idx, score });
    else if (tierZero.length < maxTools) tierZero.push({ t, idx });
  }
  if (tierHigh.length > 1) tierHigh.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
  const picked = [];
  for (let i = 0; i < tierHigh.length && picked.length < maxTools; i++) picked.push(tierHigh[i]);
  for (let i = 0; i < tierCore.length && picked.length < maxTools; i++) picked.push(tierCore[i]);
  if (picked.length < maxTools && tierMid.length > 1) tierMid.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
  for (let i = 0; i < tierMid.length && picked.length < maxTools; i++) picked.push(tierMid[i]);
  for (let i = 0; i < tierZero.length && picked.length < maxTools; i++) picked.push(tierZero[i]);
  if (picked.length > 1) picked.sort((a, b) => a.idx - b.idx);
  return picked.map(x => x.t);
}

/**
 * Caps tool definitions to `providerMeta.maxTools` (or `defaultCap`) using
 * intent-aware selection so huge MCP toolsets do not blow provider limits.
 */
export function selectEffectiveTools(tools, messages = [], providerMeta = null, defaultCap = 64) {
  if (!Array.isArray(tools) || !tools.length) return [];
  const cap = Number(providerMeta?.maxTools) > 0 ? Number(providerMeta.maxTools) : defaultCap;
  return tools.length > cap ? selectToolsForProvider(tools, messages, cap) : tools;
}

function resolveAllowedToolName(rawName, reverseMap, allowedNames, normalizedLookup) {
  if (!rawName) return null;
  const restored = reverseMap?.get(rawName) || String(rawName);
  if (!allowedNames || allowedNames.size === 0) return restored;
  if (allowedNames.has(restored)) return restored;
  const fuzzyKey = restored.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (normalizedLookup?.has(fuzzyKey)) return normalizedLookup.get(fuzzyKey);
  return null;
}

function normalizeToolChoice(choice, forwardMap, protocol = 'openai') {
  if (choice === undefined || choice === null) return undefined;
  const mapName = (n) => (forwardMap?.get(n) || String(n || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64));
  if (protocol === 'gemini') {
    if (choice === 'none' || choice?.type === 'none') return { functionCallingConfig: { mode: 'NONE' } };
    if (choice === 'required' || choice === 'any' || choice?.type === 'any') return { functionCallingConfig: { mode: 'ANY' } };
    if (choice?.type === 'function' && choice.function?.name) {
      return { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [mapName(choice.function.name)] } };
    }
    if (choice?.type === 'tool' && choice.name) {
      return { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [mapName(choice.name)] } };
    }
    return { functionCallingConfig: { mode: 'AUTO' } };
  }
  if (typeof choice === 'string') {
    if (choice === 'any') return 'required';
    return choice;
  }
  if (choice.type === 'any') return 'required';
  if (choice.type === 'auto') return 'auto';
  if (choice.type === 'none') return 'none';
  if (choice.type === 'tool' && choice.name) {
    return { type: 'function', function: { name: mapName(choice.name) } };
  }
  if (choice.type === 'function' && choice.function?.name) {
    return { type: 'function', function: { name: mapName(choice.function.name) } };
  }
  return choice;
}

function buildToolPolyfillMessages(messages, normalizedTools) {
  if (!Array.isArray(normalizedTools) || !normalizedTools.length) return messages;
  const specs = normalizedTools.slice(0, 60).map(t => {
    const props = Object.keys(t.function.parameters?.properties || {});
    const req = new Set(t.function.parameters?.required || []);
    const sig = props.map(p => (req.has(p) ? p : `${p}?`)).join(', ');
    return `- ${t.function.name}(${sig}): ${String(t.function.description || '').slice(0, 120)}`;
  }).join('\n');
  const instruction = {
    role: 'system',
    content: [
      '[Universal Tool Calling Protocol]',
      'When you need to call a tool, respond ONLY with one or more XML tags formatted strictly like:',
      '<tool_call>{"name":"TOOL_NAME","arguments":{"param":"value"}}</tool_call>',
      'Available tools:',
      specs
    ].join('\n')
  };
  return [instruction, ...(messages || [])];
}

function extractTextToolCalls(text, reverseMap = null) {
  if (typeof text !== 'string' || !text.trim()) return { calls: [], cleanedText: text || '' };
  const restore = (n) => (reverseMap?.get(n) || String(n));
  const parsedCalls = [];

  const pushObj = (obj) => {
    if (Array.isArray(obj)) {
      for (const item of obj) pushObj(item);
      return;
    }
    if (obj && typeof obj === 'object' && obj.name) {
      const argsVal = obj.arguments !== undefined ? obj.arguments : (obj.input !== undefined ? obj.input : (obj.parameters || {}));
      parsedCalls.push({
        id: `call_${Math.random().toString(36).slice(2, 10)}`,
        type: 'function',
        function: {
          name: restore(String(obj.name)),
          arguments: typeof argsVal === 'string' ? argsVal : JSON.stringify(argsVal || {})
        }
      });
    }
  };

  for (const m of text.matchAll(/<(?:tool_call|tools)>\s*([\s\S]*?)\s*<\/(?:tool_call|tools)>/gi)) {
    const inner = m[1].trim();
    try {
      pushObj(JSON.parse(inner));
    } catch {
      // Some models emit newline-delimited JSON objects inside <tools>...</tools>
      for (const line of inner.split('\n')) {
        const t = line.trim();
        if (t.startsWith('{')) { try { pushObj(JSON.parse(t)); } catch {} }
      }
    }
  }
  for (const m of text.matchAll(/<function=([a-zA-Z0-9_.:-]+)>\s*([\s\S]*?)\s*<\/function>/gi)) {
    parsedCalls.push({
      id: `call_${Math.random().toString(36).slice(2, 10)}`,
      type: 'function',
      function: {
        name: restore(String(m[1])),
        arguments: m[2]?.trim() || '{}'
      }
    });
  }
  for (const m of text.matchAll(/<invoke\s+name=["']([^"']+)["']>([\s\S]*?)<\/invoke>/gi)) {
    const args = {};
    for (const pm of m[2].matchAll(/<parameter\s+name=["']([^"']+)["']>([\s\S]*?)<\/parameter>/gi)) {
      const rawV = pm[2].trim();
      try { args[pm[1]] = JSON.parse(rawV); } catch { args[pm[1]] = rawV; }
    }
    parsedCalls.push({
      id: `call_${Math.random().toString(36).slice(2, 10)}`,
      type: 'function',
      function: { name: restore(String(m[1])), arguments: JSON.stringify(args) }
    });
  }
  if (!parsedCalls.length) {
    const withoutThink = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
    for (const m of withoutThink.matchAll(/```(?:json)?\s*(\{[\s\S]*?"name"\s*:[\s\S]*?\})\s*```/gi)) {
      try { pushObj(JSON.parse(m[1])); } catch {}
    }
  }

  if (!parsedCalls.length) return { calls: [], cleanedText: text };
  const cleanedText = text
    .replace(/<(?:tool_call|tools)>[\s\S]*?<\/(?:tool_call|tools)>/gi, '')
    .replace(/<function=[^>]+>[\s\S]*?<\/function>/gi, '')
    .replace(/<invoke\s+name=["'][^"']+["']>[\s\S]*?<\/invoke>/gi, '')
    .trim();
  return { calls: parsedCalls, cleanedText };
}

export function normalizeToolCallsInResponse(oai, reverseMap = null, hasTools = true, toolCtx = null) {
  const choice = oai?.choices?.[0];
  const msg = choice?.message;
  if (!msg) return oai;

  const allowedNames = toolCtx?.allowedNames;
  const normalizedLookup = toolCtx?.normalizedLookup;

  const validateCalls = (calls) => {
    const out = [];
    for (const tc of calls) {
      const rawName = tc?.function?.name || tc?.name;
      const validName = resolveAllowedToolName(rawName, reverseMap, allowedNames, normalizedLookup);
      if (allowedNames?.size && !validName) {
        return { error: `Hallucinated unknown tool "${rawName}"` };
      }
      let argsStr = tc?.function?.arguments;
      if (typeof argsStr === 'string' && argsStr.trim()) {
        try { JSON.parse(argsStr); } catch {
          return { error: `Malformed JSON arguments for tool "${validName || rawName}"` };
        }
      }
      out.push({
        ...tc,
        function: { ...(tc.function || {}), name: validName || rawName }
      });
    }
    return { calls: out };
  };

  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
    const res = validateCalls(msg.tool_calls);
    if (res.error) return { _hallucinatedToolError: res.error, raw: oai };
    return {
      ...oai,
      choices: [{ ...choice, message: { ...msg, tool_calls: res.calls } }]
    };
  }

  if (!hasTools || typeof msg.content !== 'string') return oai;
  const { calls, cleanedText } = extractTextToolCalls(msg.content, reverseMap);
  if (!calls.length) return oai;
  const res = validateCalls(calls);
  if (res.error) return { _hallucinatedToolError: res.error, raw: oai };
  return {
    ...oai,
    choices: [{
      ...choice,
      message: {
        ...msg,
        content: cleanedText || null,
        tool_calls: res.calls
      },
      finish_reason: 'tool_calls'
    }]
  };
}

const GEMINI_TYPES = new Set(['STRING', 'NUMBER', 'INTEGER', 'BOOLEAN', 'ARRAY', 'OBJECT']);

function cleanSchemaForGemini(schema, alreadySanitized = false) {
  const cleaned = alreadySanitized ? schema : sanitizeToolSchema(schema);
  if (!cleaned || typeof cleaned !== 'object') return { type: 'OBJECT', properties: {} };
  const copy = {};
  if (cleaned.type) {
    const rawT = Array.isArray(cleaned.type) ? (cleaned.type.find(t => t !== 'null') || 'string') : cleaned.type;
    const upper = String(rawT).toUpperCase();
    copy.type = GEMINI_TYPES.has(upper) ? upper : 'STRING';
  }
  if (cleaned.description) copy.description = cleaned.description;
  if (Array.isArray(cleaned.enum) && cleaned.enum.length) {
    copy.enum = cleaned.enum.map(String);
    if (!copy.type) copy.type = 'STRING';
  }
  if (cleaned.properties && typeof cleaned.properties === 'object' && Object.keys(cleaned.properties).length > 0) {
    copy.properties = {};
    for (const [k, v] of Object.entries(cleaned.properties)) {
      copy.properties[k] = cleanSchemaForGemini(v, alreadySanitized);
    }
    if (!copy.type) copy.type = 'OBJECT';
    if (Array.isArray(cleaned.required)) {
      const validReq = cleaned.required.filter(r => r in copy.properties);
      if (validReq.length) copy.required = validReq;
    }
  } else if (copy.type === 'OBJECT') {
    // Gemini rejects OBJECT with empty properties unless omitted or given a dummy optional field
    copy.properties = {};
  }
  if (cleaned.items) copy.items = cleanSchemaForGemini(cleaned.items, alreadySanitized);
  if (copy.type === 'ARRAY' && !copy.items) copy.items = { type: 'STRING' };
  if (!copy.type) copy.type = 'STRING';
  return copy;
}

function flattenContentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(p => (typeof p === 'string' ? p : (typeof p?.text === 'string' ? p.text : '')))
      .filter(Boolean)
      .join('\n');
  }
  if (content === null || content === undefined) return '';
  try { return JSON.stringify(content); } catch { return String(content); }
}

function normalizeToolId(rawId, idRemap, usedIds) {
  const base = typeof rawId === 'string' && rawId ? rawId : `call_${usedIds.size}_${Math.random().toString(36).slice(2, 6)}`;
  if (idRemap.has(base)) return idRemap.get(base);
  let safe = base.length > 40 ? `call_${base.slice(-28)}` : base;
  let n = 2;
  while (usedIds.has(safe)) {
    safe = `${safe.slice(0, 34)}_${n++}`;
  }
  usedIds.add(safe);
  idRemap.set(base, safe);
  return safe;
}

function sanitizeMessagesForOpenAI(rawMessages, forwardMap = null) {
  const repaired = [];
  const systemTexts = [];
  const idRemap = new Map();
  const usedIds = new Set();
  let pendingToolIds = [];

  const flushPendingToolCalls = () => {
    for (const id of pendingToolIds) {
      repaired.push({
        role: 'tool',
        tool_call_id: id,
        content: '[Tool execution interrupted before result]'
      });
    }
    pendingToolIds = [];
  };

  for (const m of rawMessages || []) {
    if (!m || typeof m !== 'object') continue;
    const rawRole = String(m.role || 'user').toLowerCase();
    const role = rawRole === 'developer'
      ? 'system'
      : (rawRole === 'model' ? 'assistant' : (rawRole === 'function' ? 'tool' : rawRole));

    if (role === 'system') {
      const sysTxt = flattenContentToText(m.content).trim();
      if (sysTxt) systemTexts.push(sysTxt);
      continue;
    }

    if (role === 'tool') {
      const rawTcId = m.tool_call_id ? String(m.tool_call_id) : '';
      const tcId = (rawTcId && idRemap.get(rawTcId)) || rawTcId;
      if (!tcId || !pendingToolIds.includes(tcId)) {
        continue;
      }
      pendingToolIds = pendingToolIds.filter(id => id !== tcId);
      const textContent = flattenContentToText(m.content);
      const cleanToolMsg = { role: 'tool', tool_call_id: tcId, content: textContent || '[ok]' };
      if (m.name) {
        const rawN = String(m.name);
        cleanToolMsg.name = forwardMap?.get(rawN) || rawN.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
      }
      repaired.push(cleanToolMsg);
      continue;
    }

    if (pendingToolIds.length) {
      flushPendingToolCalls();
    }

    let content = m.content;
    if (Array.isArray(content)) {
      const mediaParts = [];
      for (const part of content) {
        if (typeof part === 'string') {
          if (part) mediaParts.push({ type: 'text', text: part });
        } else if (part && typeof part === 'object' && part.type !== 'reasoning' && part.type !== 'thinking') {
          if (part.type === 'image_url') {
            const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
            if (url) mediaParts.push({ type: 'image_url', image_url: { url } });
          } else if (part.type === 'image' && part.source) {
            const url = part.source.type === 'base64'
              ? `data:${part.source.media_type || 'image/png'};base64,${part.source.data}`
              : part.source.url;
            if (url) mediaParts.push({ type: 'image_url', image_url: { url } });
          } else if ((part.type === 'text' || part.type === 'input_text' || part.type === 'output_text') && part.text !== undefined) {
            mediaParts.push({ type: 'text', text: String(part.text) });
          } else {
            const { cache_control, ...rest } = part;
            mediaParts.push(rest);
          }
        }
      }
      const hasImages = mediaParts.some(p => p.type !== 'text');
      content = hasImages ? mediaParts : mediaParts.map(p => p.text || '').join('\n');
    }

    if (role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      const cleanCalls = m.tool_calls
        .map((tc, idx) => {
          if (!tc || typeof tc !== 'object') return null;
          const id = normalizeToolId(tc.id || `call_${repaired.length}_${idx}`, idRemap, usedIds);
          const origName = String(tc.function?.name || tc.name || 'tool');
          const name = forwardMap?.get(origName) || origName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
          const rawArgs = tc.function?.arguments !== undefined ? tc.function.arguments : tc.arguments;
          let argsStr;
          if (typeof rawArgs === 'string') {
            try { JSON.parse(rawArgs); argsStr = rawArgs; } catch { argsStr = '{}'; }
          } else {
            try { argsStr = JSON.stringify(rawArgs || {}); } catch { argsStr = '{}'; }
          }
          return { id, type: 'function', function: { name, arguments: argsStr } };
        })
        .filter(Boolean);

      if (cleanCalls.length > 0) {
        pendingToolIds = cleanCalls.map(c => c.id);
        const asst = {
          role: 'assistant',
          content: typeof content === 'string' && content.length > 0 ? content : null,
          tool_calls: cleanCalls
        };
        repaired.push(asst);
        continue;
      }
    }

    const normalizedContent = Array.isArray(content)
      ? content
      : (content === undefined || content === null || content === '' ? ' ' : String(content));
    const cleaned = { role, content: normalizedContent };
    if (m.name) cleaned.name = String(m.name);
    repaired.push(cleaned);
  }

  if (pendingToolIds.length) {
    flushPendingToolCalls();
  }
  if (systemTexts.length) {
    repaired.unshift({ role: 'system', content: systemTexts.join('\n\n') });
  }
  return repaired;
}

function normalizeReasoningEffort(v) {
  const s = String(v || '').trim().toLowerCase();
  if (s === 'minimal' || s === 'low') return 'low';
  if (s === 'medium') return 'medium';
  if (s === 'high' || s === 'xhigh' || s === 'max') return 'high';
  return null;
}

export function resolveMaxTokens(payload) {
  const raw = payload?.max_tokens ?? payload?.max_completion_tokens ?? payload?.max_output_tokens;
  if (raw === undefined || raw === null) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : undefined;
}

export function sanitizeOpenAIPayload(payload, model, providerMeta, toolCtx = null) {
  const ctxTools = toolCtx || normalizeInputTools(payload.tools);
  const usePolyfill = ctxTools.tools.length > 0 && (!providerMeta.supportsTools || payload._polyfillTools);
  let messages = sanitizeMessagesForOpenAI(payload.messages, ctxTools.forwardMap);
  if (usePolyfill) {
    messages = buildToolPolyfillMessages(messages, ctxTools.tools);
  }

  const out = {
    model,
    messages,
    stream: Boolean(payload.stream)
  };

  const effMax = resolveMaxTokens(payload);
  if (effMax !== undefined) out.max_tokens = effMax;
  if (!payload._stripOptional) {
    if (payload.temperature !== undefined && Number.isFinite(Number(payload.temperature))) {
      const maxTemp = providerMeta.baseUrl?.includes('mistral') ? 1 : 2;
      out.temperature = Math.min(maxTemp, Math.max(0, Number(payload.temperature)));
    }
    if (payload.top_p !== undefined && Number.isFinite(Number(payload.top_p))) {
      out.top_p = Math.min(1, Math.max(0.01, Number(payload.top_p)));
    }
    if (Array.isArray(payload.stop)) {
      const cleanStop = payload.stop.filter(Boolean).slice(0, 4);
      if (cleanStop.length) out.stop = cleanStop;
    } else if (typeof payload.stop === 'string' && payload.stop) {
      out.stop = payload.stop;
    }
    if (payload.response_format !== undefined) out.response_format = payload.response_format;
    const requestedEffort = payload.reasoning_effort !== undefined
      ? payload.reasoning_effort
      : payload.reasoning?.effort;
    if (requestedEffort !== undefined) {
      // Gate forwarding: only providers/models that actually accept a
      // reasoning effort we forward to (normalized). Others reject unknown
      // params with 400s that burn failover attempts and time.
      const eff = normalizeReasoningEffort(requestedEffort);
      if (eff && (providerMeta.supportsReasoningEffort || REASONING_MODEL_RE.test(String(model || '')))) {
        out.reasoning_effort = eff;
      }
    } else if (
      payload._autoReasoningLow !== false &&
      ctxTools.tools.length > 0 &&
      providerMeta.supportsReasoningEffort &&
      /(gpt-oss|qwen3|deepseek)/i.test(model)
    ) {
      out.reasoning_effort = 'low';
    }
  }

  if (!usePolyfill && ctxTools.tools.length) {
    const cap = Number(payload?._adaptiveToolCap) > 0 ? Math.min(64, Number(payload._adaptiveToolCap)) : 64;
    out.tools = selectEffectiveTools(ctxTools.tools, messages, providerMeta, cap);
    if (payload.tool_choice !== undefined && !payload._stripOptional) {
      out.tool_choice = normalizeToolChoice(payload.tool_choice, ctxTools.forwardMap, 'openai');
    }
  }

  return out;
}

function openAIToGeminiRequest(payload, toolCtx = null) {
  const ctxTools = toolCtx || normalizeInputTools(payload.tools);
  const systemParts = [];
  const contents = [];
  const idToName = new Map();
  const safeMsgs = sanitizeMessagesForOpenAI(payload.messages, ctxTools.forwardMap);

  for (const m of safeMsgs) {
    if (m.role === 'system' || m.role === 'developer') {
      const txt = flattenContentToText(m.content);
      if (txt) systemParts.push({ text: txt });
      continue;
    }

    if (m.role === 'tool') {
      let respObj = {};
      try {
        const parsed = JSON.parse(m.content || '{}');
        respObj = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : { result: parsed };
      } catch {
        respObj = { result: String(m.content || '') };
      }
      const fnName = m.name || idToName.get(m.tool_call_id) || 'tool';
      contents.push({
        role: 'user',
        parts: [{
          functionResponse: {
            name: fnName,
            response: respObj
          }
        }]
      });
      continue;
    }

    const role = m.role === 'assistant' ? 'model' : 'user';
    const parts = [];
    if (typeof m.content === 'string' && m.content) {
      parts.push({ text: m.content });
    } else if (Array.isArray(m.content)) {
      for (const p of m.content) {
        if (p.type === 'text' && p.text) parts.push({ text: p.text });
        else if (p.type === 'image_url' && p.image_url?.url?.startsWith('data:')) {
          const match = p.image_url.url.match(/^data:([^;]+);base64,(.+)$/);
          if (match) {
            parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
          }
        }
      }
    }
    if (Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        let args = {};
        try { args = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {}; } catch {}
        const fnName = tc.function?.name || 'tool';
        if (tc.id) idToName.set(tc.id, fnName);
        parts.push({
          functionCall: {
            name: fnName,
            args
          }
        });
      }
    }
    if (parts.length) contents.push({ role, parts });
  }

  const req = { contents };
  if (systemParts.length) {
    req.systemInstruction = { parts: systemParts };
  }

  const generationConfig = {};
  const effMax = resolveMaxTokens(payload);
  if (effMax !== undefined) generationConfig.maxOutputTokens = effMax;
  if (payload.temperature !== undefined) generationConfig.temperature = payload.temperature;
  if (payload.top_p !== undefined) generationConfig.topP = payload.top_p;
  if (Array.isArray(payload.stop)) generationConfig.stopSequences = payload.stop;
  if (Object.keys(generationConfig).length) req.generationConfig = generationConfig;

  if (ctxTools.tools.length) {
    const cap = Number(payload?._adaptiveToolCap) > 0 ? Math.min(64, Number(payload._adaptiveToolCap)) : 64;
    const gemTools = selectEffectiveTools(ctxTools.tools, safeMsgs, null, cap);
    req.tools = [{
      functionDeclarations: gemTools.map(t => ({
        name: t.function.name,
        description: t.function.description || '',
        parameters: cleanSchemaForGemini(t.function.parameters, true)
      }))
    }];
    if (payload.tool_choice !== undefined && !payload._stripOptional) {
      req.toolConfig = normalizeToolChoice(payload.tool_choice, ctxTools.forwardMap, 'gemini');
    }
  }

  return req;
}

function geminiToOpenAIResponse(gem, model, reverseMap = null) {
  const candidate = gem?.candidates?.[0] || {};
  const parts = candidate.content?.parts || [];
  const textParts = [];
  const toolCalls = [];

  for (const p of parts) {
    if (p.text) textParts.push(p.text);
    if (p.functionCall) {
      const rawName = p.functionCall.name;
      toolCalls.push({
        id: `call_${Math.random().toString(36).slice(2, 10)}`,
        type: 'function',
        function: {
          name: reverseMap?.get(rawName) || rawName,
          arguments: JSON.stringify(p.functionCall.args || {})
        }
      });
    }
  }

  const message = {
    role: 'assistant',
    content: textParts.length ? textParts.join('') : null
  };
  if (toolCalls.length) message.tool_calls = toolCalls;

  let finishReason = 'stop';
  if (toolCalls.length) finishReason = 'tool_calls';
  else if (candidate.finishReason === 'MAX_TOKENS') finishReason = 'length';

  return {
    id: `chatcmpl-gem-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      message,
      finish_reason: finishReason
    }],
    usage: {
      prompt_tokens: gem?.usageMetadata?.promptTokenCount || 0,
      completion_tokens: gem?.usageMetadata?.candidatesTokenCount || 0,
      total_tokens: gem?.usageMetadata?.totalTokenCount || 0
    }
  };
}

async function readWithKeepalive(reader, readState, encoder, controller, idleLimitMs = 30000) {
  let silentMs = 0;
  while (true) {
    if (!readState.pending) readState.pending = reader.read();
    let hbTimer;
    const hb = new Promise(resolve => { hbTimer = setTimeout(() => resolve({ heartbeat: true }), 6000); });
    const next = await Promise.race([
      readState.pending.then(res => { clearTimeout(hbTimer); return res; }, err => { clearTimeout(hbTimer); throw err; }),
      hb
    ]);
    if (next?.heartbeat) {
      silentMs += 6000;
      if (silentMs >= idleLimitMs) {
        try { await reader.cancel(); } catch {}
        throw new Error(`Upstream stream idle timeout after ${Math.round(silentMs / 1000)}s`);
      }
      controller.enqueue(encoder.encode(': keepalive\n\n'));
      continue;
    }
    readState.pending = null;
    return next;
  }
}

function geminiSSEToOpenAISSE(gemReadable, model, reverseMap = null) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const id = `chatcmpl-gem-${Date.now()}`;
  const created = Math.floor(Date.now() / 1000);
  let buffer = '';
  let toolIndex = 0;

  return new ReadableStream({
    async start(controller) {
      const reader = gemReadable.getReader();
      const readState = { pending: null };
      try {
        while (true) {
          const { done, value } = await readWithKeepalive(reader, readState, encoder, controller);
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr || jsonStr === '[DONE]') continue;

            let gem;
            try { gem = JSON.parse(jsonStr); } catch { continue; }
            const candidate = gem?.candidates?.[0];
            if (!candidate) continue;

            const parts = candidate.content?.parts || [];
            const delta = {};
            const textChunk = parts.filter(p => p.text).map(p => p.text).join('');
            if (textChunk) delta.content = textChunk;

            const fnParts = parts.filter(p => p.functionCall);
            if (fnParts.length) {
              delta.tool_calls = fnParts.map(p => {
                const rawName = p.functionCall.name;
                return {
                  index: toolIndex++,
                  id: `call_${Math.random().toString(36).slice(2, 10)}`,
                  type: 'function',
                  function: {
                    name: reverseMap?.get(rawName) || rawName,
                    arguments: JSON.stringify(p.functionCall.args || {})
                  }
                };
              });
            }

            let finishReason = null;
            if (candidate.finishReason === 'STOP') finishReason = fnParts.length ? 'tool_calls' : 'stop';
            else if (candidate.finishReason === 'MAX_TOKENS') finishReason = 'length';

            const oaiChunk = {
              id,
              object: 'chat.completion.chunk',
              created,
              model,
              choices: [{
                index: 0,
                delta,
                finish_reason: finishReason
              }]
            };
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(oaiChunk)}\n\n`));
          }
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    }
  });
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function normalizeSSEUsage(usage) {
  if (!usage || typeof usage !== 'object') return undefined;
  const out = {};
  if (Number.isFinite(usage.prompt_tokens)) out.prompt_tokens = usage.prompt_tokens;
  if (Number.isFinite(usage.completion_tokens)) out.completion_tokens = usage.completion_tokens;
  if (Number.isFinite(usage.total_tokens)) out.total_tokens = usage.total_tokens;
  else if (out.prompt_tokens !== undefined && out.completion_tokens !== undefined) {
    out.total_tokens = out.prompt_tokens + out.completion_tokens;
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizeSSEFinishReason(reason) {
  if (reason === null || reason === undefined || reason === '') return null;
  const r = String(reason).trim();
  if (r === 'stop' || r === 'length' || r === 'tool_calls' || r === 'content_filter' || r === 'function_call') {
    return r === 'function_call' ? 'tool_calls' : r;
  }
  const lower = r.toLowerCase();
  if (lower === 'max_tokens') return 'length';
  if (lower === 'tool_use') return 'tool_calls';
  if (lower === 'safety' || lower === 'recitation') return 'content_filter';
  if (lower === 'end_turn' || lower === 'complete' || lower === 'completed') return 'stop';
  return 'stop';
}

function normalizeSSEToolCall(tc, fallbackIndex, reverseMap = null, state = null) {
  if (!tc || typeof tc !== 'object') return null;
  const hasExplicitIndex = Number.isInteger(tc.index) && tc.index >= 0;
  let index = hasExplicitIndex
    ? tc.index
    : (Number.isFinite(Number(tc.index)) && Number(tc.index) >= 0 ? Math.trunc(Number(tc.index)) : fallbackIndex);
  const fnObj = tc.function && typeof tc.function === 'object' ? tc.function : {};
  const rawName = typeof fnObj.name === 'string'
    ? fnObj.name
    : (typeof tc.name === 'string' ? tc.name : undefined);
  const name = rawName
    ? (resolveAllowedToolName(rawName, state?.reverseMap || reverseMap, state?.allowedNames, state?.normalizedLookup) || reverseMap?.get(rawName) || rawName)
    : undefined;
  if (!hasExplicitIndex && !tc.id && name && state?.toolIdsByIndex?.has(index)) {
    state.toolIndex = Math.max(state.toolIndex || 0, index + 1);
    index = state.toolIndex++;
  }
  const rawArgs = fnObj.arguments !== undefined ? fnObj.arguments : tc.arguments;
  let args;
  if (typeof rawArgs === 'string') args = rawArgs;
  else if (rawArgs !== undefined && rawArgs !== null) args = JSON.stringify(rawArgs);
  else args = '';

  const out = {
    index,
    function: {
      ...(name ? { name } : {}),
      arguments: args
    }
  };
  if (typeof tc.id === 'string' && tc.id.length > 0) {
    out.id = tc.id;
    state?.toolIdsByIndex?.set(index, out.id);
  } else if (state?.toolIdsByIndex?.has(index)) {
    out.id = state.toolIdsByIndex.get(index);
  } else if (name && index >= 0) {
    out.id = `call_${Math.random().toString(36).slice(2, 10)}_${index}`;
    state?.toolIdsByIndex?.set(index, out.id);
  }
  if (out.id || tc.type === 'function' || name) {
    out.type = 'function';
  }
  return out;
}

function normalizeOpenAISSEChunk(obj, state) {
  if (!obj || typeof obj !== 'object') return null;

  const baseId = typeof obj.id === 'string' && obj.id ? obj.id : state.id;
  const created = Number.isFinite(obj.created) ? Math.trunc(obj.created) : state.created;
  const model = typeof obj.model === 'string' && obj.model ? obj.model : state.model;
  const usage = normalizeSSEUsage(obj.usage);

  // Convert mid-stream upstream error objects into a safe assistant finish event
  // so @ai-sdk/openai-compatible never throws "Invalid ... stream event".
  if (obj.error) {
    if (state.finished) return null;
    state.finished = true;
    const msg = typeof obj.error === 'string'
      ? obj.error
      : (obj.error?.message || JSON.stringify(obj.error));
    return {
      id: baseId,
      object: 'chat.completion.chunk',
      created,
      model,
      choices: [{
        index: 0,
        delta: {
          role: 'assistant',
          content: `\n\n[Gateway Stream Interrupted: ${String(msg).slice(0, 220)}]`
        },
        finish_reason: 'stop'
      }]
    };
  }

  // Workers AI native SSE payload: { response, tool_calls, usage }
  if (!Array.isArray(obj.choices) && (obj.response !== undefined || Array.isArray(obj.tool_calls))) {
    if (state.finished) {
      return usage ? { id: baseId, object: 'chat.completion.chunk', created, model, choices: [], usage } : null;
    }
    const delta = {};
    if (typeof obj.response === 'string' && obj.response.length > 0) {
      delta.content = obj.response;
    }
    let finishReason = null;
    if (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0) {
      const normalizedCalls = obj.tool_calls
        .map((tc, i) => normalizeSSEToolCall(tc, state.toolIndex++, state.reverseMap))
        .filter(Boolean);
      if (normalizedCalls.length > 0) {
        delta.role = 'assistant';
        delta.tool_calls = normalizedCalls;
        finishReason = 'tool_calls';
        state.finished = true;
      }
    }
    if (Object.keys(delta).length === 0 && !usage && finishReason === null) {
      return null;
    }
    return {
      id: baseId,
      object: 'chat.completion.chunk',
      created,
      model,
      choices: Object.keys(delta).length > 0 || finishReason !== null
        ? [{ index: 0, delta, finish_reason: finishReason }]
        : [],
      ...(usage ? { usage } : {})
    };
  }

  if (!Array.isArray(obj.choices)) return null;

  // Handle usage-only trailing chunk (choices: [])
  if (obj.choices.length === 0) {
    if (!usage) return null;
    return {
      id: baseId,
      object: 'chat.completion.chunk',
      created,
      model,
      choices: [],
      usage
    };
  }

  // Drop bogus trailing choice chunks emitted AFTER finish_reason (e.g., gpt-oss-120b empty delta).
  if (state.finished) {
    return usage
      ? { id: baseId, object: 'chat.completion.chunk', created, model, choices: [], usage }
      : null;
  }

  const cleanChoices = [];
  for (let i = 0; i < obj.choices.length; i++) {
    const ch = obj.choices[i];
    if (!ch || typeof ch !== 'object') continue;
    const index = Number.isInteger(ch.index) && ch.index >= 0 ? ch.index : i;
    const rawDelta = ch.delta && typeof ch.delta === 'object' ? ch.delta : {};
    const cleanDelta = {};

    if (rawDelta.role) {
      cleanDelta.role = 'assistant';
    }
    if (typeof rawDelta.content === 'string') {
      cleanDelta.content = rawDelta.content;
    } else if (typeof rawDelta.content === 'number' && Number.isFinite(rawDelta.content)) {
      // Some upstreams (Workers AI) occasionally emit `"content": 1` instead of
      // a string; coercing keeps the chunk schema-valid for OpenAI-compatible
      // clients that would otherwise throw "Invalid stream event".
      cleanDelta.content = String(rawDelta.content);
    } else if (Array.isArray(rawDelta.content)) {
      const joined = rawDelta.content.map(p => (typeof p === 'string' ? p : p?.text || '')).join('');
      if (joined) cleanDelta.content = joined;
    }
    if (typeof rawDelta.reasoning_content === 'string' && rawDelta.reasoning_content.length > 0) {
      cleanDelta.reasoning_content = rawDelta.reasoning_content;
    }
    if (typeof rawDelta.reasoning === 'string' && rawDelta.reasoning.length > 0) {
      cleanDelta.reasoning = rawDelta.reasoning;
    }
    if (Array.isArray(rawDelta.tool_calls) && rawDelta.tool_calls.length > 0) {
      const normalizedCalls = rawDelta.tool_calls
        .map((tc, idx) => normalizeSSEToolCall(tc, idx, state.reverseMap, state))
        .filter(Boolean);
      if (normalizedCalls.length > 0) {
        cleanDelta.tool_calls = normalizedCalls;
        state.sawToolCall = true;
      }
    } else if (rawDelta.function_call && typeof rawDelta.function_call === 'object') {
      const converted = normalizeSSEToolCall({ index: 0, type: 'function', function: rawDelta.function_call }, 0, state.reverseMap, state);
      if (converted) {
        cleanDelta.tool_calls = [converted];
        state.sawToolCall = true;
      }
    }

    // Intercept streamed XML/tag tool calls (e.g. <tool_call>, <tools>, <function=...>) when tools are active
    if (state.hasTools && !cleanDelta.tool_calls && typeof cleanDelta.content === 'string' && cleanDelta.content.length > 0) {
      const contentStr = cleanDelta.content;
      const openTagMatch = !state.xmlBuffer && contentStr.match(/<(?:tool_call|tools|function=[a-zA-Z0-9_.:-]+|invoke\s+name=)/i);
      if (state.xmlBuffer) {
        state.xmlBuffer += contentStr;
        delete cleanDelta.content;
      } else if (openTagMatch) {
        const prefix = contentStr.slice(0, openTagMatch.index);
        state.xmlBuffer = contentStr.slice(openTagMatch.index);
        if (prefix) cleanDelta.content = prefix;
        else delete cleanDelta.content;
      }
      if (state.xmlBuffer && /<\/(?:tool_call|tools|function|invoke)>/i.test(state.xmlBuffer)) {
        const { calls, cleanedText } = extractTextToolCalls(state.xmlBuffer, state.reverseMap);
        if (calls.length > 0) {
          cleanDelta.tool_calls = calls.map(c => ({ ...c, index: state.toolIndex++ }));
          state.sawToolCall = true;
          state.xmlBuffer = '';
          if (cleanedText) cleanDelta.content = (cleanDelta.content || '') + cleanedText;
        }
      }
    }

    const finishReason = normalizeSSEFinishReason(ch.finish_reason);
    if (finishReason !== null) {
      state.finished = true;
    }

    // Skip empty no-op delta chunks with no finish_reason unless role is being introduced.
    if (Object.keys(cleanDelta).length === 0 && finishReason === null) {
      continue;
    }

    cleanChoices.push({
      index,
      delta: cleanDelta,
      finish_reason: finishReason
    });
  }

  if (cleanChoices.length === 0) {
    return usage
      ? { id: baseId, object: 'chat.completion.chunk', created, model, choices: [], usage }
      : null;
  }

  return {
    id: baseId,
    object: 'chat.completion.chunk',
    created,
    model,
    choices: cleanChoices,
    ...(usage ? { usage } : {})
  };
}

function jsonCompletionToSSEStream(parsedJson, model, reverseMap = null, hasTools = true) {
  const encoder = new TextEncoder();
  const normalized = normalizeToolCallsInResponse(parsedJson, reverseMap, hasTools);
  const ch = normalized?.choices?.[0];
  const msg = ch?.message || {};
  const delta = { role: 'assistant' };
  if (typeof msg.content === 'string' && msg.content.length > 0) delta.content = msg.content;
  if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.length > 0) delta.reasoning_content = msg.reasoning_content;
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
    delta.tool_calls = msg.tool_calls.map((tc, idx) => normalizeSSEToolCall(tc, idx, reverseMap)).filter(Boolean);
  }
  const chunk = {
    id: normalized?.id || `chatcmpl-gw-${Date.now().toString(36)}`,
    object: 'chat.completion.chunk',
    created: Number.isFinite(normalized?.created) ? Math.trunc(normalized.created) : Math.floor(Date.now() / 1000),
    model: normalized?.model || model || 'auto',
    choices: [{
      index: 0,
      delta,
      finish_reason: normalizeSSEFinishReason(ch?.finish_reason) || (delta.tool_calls ? 'tool_calls' : 'stop')
    }],
    ...(normalizeSSEUsage(normalized?.usage) ? { usage: normalizeSSEUsage(normalized.usage) } : {})
  };
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    }
  });
}

// Max reasoning text held back during SSE preflight for tool-bearing requests
// before we give up waiting for content/tool_calls and commit to the client.
// Bounds the added time-to-first-byte when a model reasons at length.
const MAX_REASONING_HOLD_CHARS = 4000;

async function verifyAndNormalizeSSEStream(upstreamReadable, model, providerName = 'upstream', opts = {}) {
  if (!upstreamReadable) {
    return { ok: false, status: 502, error: `Empty stream body from ${providerName}` };
  }
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const state = {
    id: `chatcmpl-gw-${Date.now().toString(36)}`,
    created: Math.floor(Date.now() / 1000),
    model: model || 'auto',
    finished: false,
    sawToolCall: false,
    toolIndex: 0,
    hasTools: Boolean(opts.hasTools),
    reverseMap: opts.reverseMap || null,
    allowedNames: opts.allowedNames || null,
    normalizedLookup: opts.normalizedLookup || null,
    toolIdsByIndex: new Map(),
    xmlBuffer: ''
  };
  let buffer = '';
  let doneEmitted = false;
  let hasValidChunk = false;
  let preflightError = null;
  let reasoningHoldChars = 0;
  const initialEvents = [];

  const emitFinishIfNeeded = (emitFn) => {
    if (state.xmlBuffer) {
      const { calls, cleanedText } = extractTextToolCalls(state.xmlBuffer, state.reverseMap);
      const flushDelta = {};
      if (calls.length > 0) {
        flushDelta.tool_calls = calls.map(c => ({ ...c, index: state.toolIndex++ }));
        state.sawToolCall = true;
        if (cleanedText) flushDelta.content = cleanedText;
      } else {
        flushDelta.content = state.xmlBuffer;
      }
      state.xmlBuffer = '';
      hasValidChunk = true;
      emitFn(`data: ${JSON.stringify({
        id: state.id,
        object: 'chat.completion.chunk',
        created: state.created,
        model: state.model,
        choices: [{ index: 0, delta: flushDelta, finish_reason: null }]
      })}\n\n`);
    }
    if (!state.finished && hasValidChunk) {
      state.finished = true;
      const finishChunk = {
        id: state.id,
        object: 'chat.completion.chunk',
        created: state.created,
        model: state.model,
        choices: [{
          index: 0,
          delta: {},
          finish_reason: state.sawToolCall ? 'tool_calls' : 'stop'
        }]
      };
      emitFn(`data: ${JSON.stringify(finishChunk)}\n\n`);
    }
  };

  const handleParsedLine = (rawLine, emitFn) => {
    const line = rawLine.trim();
    if (!line || line.startsWith(':') || !line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload) return;
    if (payload === '[DONE]') {
      emitFinishIfNeeded(emitFn);
      if (!doneEmitted) {
        doneEmitted = true;
        emitFn('data: [DONE]\n\n');
      }
      return;
    }
    let obj;
    try { obj = JSON.parse(payload); } catch { return; }
    if (!hasValidChunk && obj?.error) {
      preflightError = typeof obj.error === 'string'
        ? obj.error
        : (obj.error?.message || JSON.stringify(obj.error));
      return;
    }
    const normalized = normalizeOpenAISSEChunk(obj, state);
    if (normalized) {
      if (!hasValidChunk && opts.allowedNames?.size) {
        const emittedCalls = (normalized.choices || []).flatMap(ch => ch.delta?.tool_calls || []);
        for (const tc of emittedCalls) {
          if (tc.function?.name) {
            const valid = resolveAllowedToolName(tc.function.name, opts.reverseMap, opts.allowedNames, opts.normalizedLookup);
            if (!valid) {
              preflightError = `Hallucinated unknown tool "${tc.function.name}"`;
              return;
            }
            tc.function.name = valid;
          }
        }
      }
      // Reasoning-only deltas must NOT commit a tool-bearing stream: providers
      // such as Groq can abort with "all generated tool calls were
      // hallucinated" AFTER emitting reasoning, and failover is only possible
      // while nothing visible has been emitted. Hold reasoning back (bounded
      // by MAX_REASONING_HOLD_CHARS) until real content / tool_calls arrive;
      // without tools nothing can abort mid-flight, so reasoning streams live.
      const isSubstantive = (normalized.choices || []).some(ch => {
        const d = ch.delta || {};
        if (typeof d.content === 'string' && d.content.length > 0) return true;
        if (Array.isArray(d.tool_calls) && d.tool_calls.length > 0) return true;
        if (ch.finish_reason !== null && ch.finish_reason !== undefined) return true;
        const reasoning = (typeof d.reasoning === 'string' ? d.reasoning : '')
          || (typeof d.reasoning_content === 'string' ? d.reasoning_content : '');
        if (!reasoning) return false;
        if (!opts.allowedNames?.size) return true;
        reasoningHoldChars += reasoning.length;
        return reasoningHoldChars > MAX_REASONING_HOLD_CHARS;
      });
      if (isSubstantive) hasValidChunk = true;
      emitFn(`data: ${JSON.stringify(normalized)}\n\n`);
    }
  };

  const reader = upstreamReadable.getReader();
  const makeAbortErr = () => {
    const e = new Error('Aborted');
    e.name = 'AbortError';
    return e;
  };
  const readNext = async () => {
    const sig = opts.signal;
    if (!sig) return await reader.read();
    if (sig.aborted) throw makeAbortErr();
    return await new Promise((resolve, reject) => {
      const onAbort = () => reject(makeAbortErr());
      sig.addEventListener('abort', onAbort, { once: true });
      reader.read().then(
        res => { sig.removeEventListener('abort', onAbort); resolve(res); },
        err => { sig.removeEventListener('abort', onAbort); reject(err); }
      );
    });
  };
  try {
    while (!hasValidChunk && !preflightError) {
      const { done, value } = await readNext();
      if (done) {
        if (buffer.trim()) {
          handleParsedLine(buffer, ev => initialEvents.push(ev));
          buffer = '';
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const rawLine of lines) {
        handleParsedLine(rawLine, ev => initialEvents.push(ev));
        if (preflightError) break;
      }
    }
  } catch (err) {
    try { await reader.cancel(); } catch {}
    throw err;
  }

  if (preflightError) {
    try { await reader.cancel(); } catch {}
    const msg = String(preflightError).slice(0, 220);
    // Groq/Together abort tool streams with e.g. "all generated tool calls were
    // hallucinated. Try updating tool definitions or use `strict_tools`...".
    // Classify these as 422 (not 502) so the router fails over to the next
    // candidate WITHOUT cooling the key down, and so the failure feeds the
    // tool-quarantine stats via recordToolOutcome().
    const isToolGenErr = /invalid tool generation|tool_use_failed|hallucinated|strict_tools|failed to generate tool call|unknown tool/i.test(msg);
    return { ok: false, status: isToolGenErr ? 422 : 502, error: `${providerName} stream error: ${msg}` };
  }

  if (!hasValidChunk) {
    try { await reader.cancel(); } catch {}
    return { ok: false, status: 502, error: `${providerName} returned empty or non-SSE stream` };
  }

  const body = new ReadableStream({
    async start(controller) {
      try {
        for (const ev of initialEvents) {
          controller.enqueue(encoder.encode(ev));
        }
        if (doneEmitted) {
          try { await reader.cancel(); } catch {}
          controller.close();
          return;
        }
        const readState = { pending: null };
        while (true) {
          const { done, value } = await readWithKeepalive(reader, readState, encoder, controller);
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const rawLine of lines) {
            handleParsedLine(rawLine, ev => controller.enqueue(encoder.encode(ev)));
          }
        }
        if (buffer.trim()) {
          handleParsedLine(buffer, ev => controller.enqueue(encoder.encode(ev)));
        }
        emitFinishIfNeeded(ev => controller.enqueue(encoder.encode(ev)));
        if (!doneEmitted) {
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        }
        controller.close();
      } catch (err) {
        if (!state.finished) {
          state.finished = true;
          const errChunk = {
            id: state.id,
            object: 'chat.completion.chunk',
            created: state.created,
            model: state.model,
            choices: [{
              index: 0,
              delta: { role: 'assistant', content: `\n\n[Gateway Stream Interrupted: ${String(err?.message || 'Upstream connection reset').slice(0, 180)}]` },
              finish_reason: 'stop'
            }]
          };
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(errChunk)}\n\n`));
            if (!doneEmitted) controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
            return;
          } catch {}
        }
        controller.error(err);
      }
    },
    cancel() {
      try { return reader.cancel(); } catch {}
    }
  });

  return { ok: true, stream: true, body };
}

// PHASE 7: Puter.js driver-call provider
// Puter.js "User-Pays" AI: one auth token gives access to 957 models across
// OpenAI, Anthropic, Google, xAI, Alibaba, DeepSeek, Moonshot, Mistral, Z.AI,
// OpenRouter, Infron, Together AI, BytePlus, Azure and MiniMax.
const PUTER_IFACE = 'puter-chat-completion';
const PUTER_DRIVER = 'ai-chat';

function puterArgsFromPayload(payload, model, toolCtx = null) {
  const ctxTools = toolCtx || normalizeInputTools(payload.tools);
  const args = {
    messages: sanitizeMessagesForOpenAI(payload.messages, ctxTools.forwardMap),
    model
  };
  const effMax = resolveMaxTokens(payload);
  if (effMax !== undefined) args.max_tokens = effMax;
  if (payload.temperature !== undefined) args.temperature = payload.temperature;
  if (payload.top_p !== undefined) args.top_p = payload.top_p;
  if (Array.isArray(payload.stop)) args.stopSequences = payload.stop;
  if (payload.stream) args.stream = true;
  if (ctxTools.tools.length) {
    args.tools = ctxTools.tools;
  }
  if (payload.tool_choice !== undefined) args.toolChoice = normalizeToolChoice(payload.tool_choice, ctxTools.forwardMap, 'openai');
  if (payload.response_format?.type === 'json_object') {
    args.outputFormat = { type: 'json_schema', schema: payload.response_format?.json_schema?.schema || { type: 'object' } };
  }
  return args;
}

// Puter models released on/after 2026-09-01 already return OpenAI-shaped responses,
// but older ones (claude-opus-5 etc.) may return Anthropic-native shapes. normalize:true
// forces a single OpenAI-shaped response for every model.
function puterToOpenAIResponse(result, model) {
  const msg = result?.message || {};
  let content = msg.content;
  if (Array.isArray(content)) {
    content = content.map(b => (typeof b === 'string' ? b : (b?.text || ''))).join('');
  }
  const toolCalls = Array.isArray(msg.tool_calls)
    ? msg.tool_calls.map((tc, idx) => ({
        id: tc.id || `call_${idx}`,
        type: 'function',
        function: {
          name: tc.function?.name || tc.name || 'tool',
          arguments: typeof (tc.function?.arguments ?? tc.arguments) === 'string'
            ? (tc.function?.arguments ?? tc.arguments)
            : JSON.stringify(tc.function?.arguments ?? tc.arguments ?? {})
        }
      }))
    : undefined;

  const usage = result?.usage || {};
  return {
    id: result?.id || `chatcmpl-puter-${Date.now()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: result?.model || model,
    choices: [{
      index: 0,
      message: {
        role: 'assistant',
        content: content ?? null,
        ...(toolCalls?.length ? { tool_calls: toolCalls } : {})
      },
      finish_reason: result?.finish_reason || (toolCalls?.length ? 'tool_calls' : 'stop')
    }],
    usage: {
      prompt_tokens: usage.prompt_tokens ?? usage.input_tokens ?? 0,
      completion_tokens: usage.completion_tokens ?? usage.output_tokens ?? 0,
      total_tokens: usage.total_tokens ?? (usage.prompt_tokens ?? usage.input_tokens ?? 0) + (usage.completion_tokens ?? usage.output_tokens ?? 0)
    }
  };
}

// Puter streaming protocol: the ReadableStream adapter emits plain text chunks as raw
// UTF-8 text; every other chunk type (text is included when the adapter is bypassed) is
// JSON with a `type` field. See ChatResponseChunk in the Puter docs for the full shape.
function puterChunkToOpenAIChunk(chunk, state) {
  if (!chunk || typeof chunk !== 'object') return null;
  const base = {
    id: state.id,
    object: 'chat.completion.chunk',
    created: state.created,
    model: state.model
  };

  const EMPTY_CHOICE = { index: 0, delta: {}, finish_reason: null };

  switch (chunk.type) {
    case 'text': {
      if (state.finished) return null;
      if (typeof chunk.text !== 'string' || chunk.text.length === 0) return null;
      return { ...base, choices: [{ index: 0, delta: { role: 'assistant', content: chunk.text }, finish_reason: null }] };
    }

    case 'reasoning': {
      if (state.finished) return null;
      if (typeof chunk.reasoning !== 'string' || chunk.reasoning.length === 0) return null;
      return { ...base, choices: [{ index: 0, delta: { role: 'assistant', reasoning: chunk.reasoning }, finish_reason: null }] };
    }

    case 'tool_use': {
      state.sawToolCall = true;
      const idx = Number.isInteger(chunk.index) && chunk.index >= 0 ? chunk.index : state.toolIndex++;
      const tName = state.reverseMap?.get(chunk.name) || chunk.name || 'tool';
      return {
        ...base,
        choices: [{
          index: 0,
          delta: {
            role: 'assistant',
            tool_calls: [{
              index: idx,
              id: chunk.id || `call_${idx}`,
              type: 'function',
              function: {
                name: tName,
                arguments: typeof chunk.input === 'string' ? chunk.input : JSON.stringify(chunk.input || {})
              }
            }]
          },
          finish_reason: null
        }]
      };
    }

    case 'tool_use_start': {
      state.sawToolCall = true;
      const idx = Number.isInteger(chunk.index) && chunk.index >= 0 ? chunk.index : state.toolIndex++;
      const tName = state.reverseMap?.get(chunk.name) || chunk.name || 'tool';
      return {
        ...base,
        choices: [{
          index: 0,
          delta: {
            role: 'assistant',
            tool_calls: [{ index: idx, id: chunk.id || `call_${idx}`, type: 'function', function: { name: tName, arguments: '' } }]
          },
          finish_reason: null
        }]
      };
    }

    case 'tool_input_delta': {
      state.sawToolCall = true;
      const idx = Number.isInteger(chunk.index) && chunk.index >= 0 ? chunk.index : state.toolIndex;
      return {
        ...base,
        choices: [{
          index: 0,
          delta: { tool_calls: [{ index: idx, function: { arguments: String(chunk.partialJson || '') } }] },
          finish_reason: null
        }]
      };
    }

    case 'usage': {
      if (state.finished) return null;
      state.finished = true;
      const u = chunk.usage || {};
      const prompt = u.prompt_tokens ?? u.input_tokens ?? 0;
      const completion = u.completion_tokens ?? u.output_tokens ?? 0;
      let finish = chunk.finish_reason || null;
      if (!finish && typeof chunk.stopReason === 'string') {
        finish = normalizeSSEFinishReason(chunk.stopReason);
      }
      if (!finish && state.sawToolCall) finish = 'tool_calls';
      return {
        ...base,
        choices: [{ index: 0, delta: {}, finish_reason: finish || 'stop' }],
        usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: u.total_tokens ?? (prompt + completion) }
      };
    }

    case 'error': {
      if (state.finished) return null;
      state.finished = true;
      const msg = String(chunk.message || chunk.code || 'Puter stream error').slice(0, 220);
      return {
        ...base,
        choices: [{ index: 0, delta: { role: 'assistant', content: `\n\n[Puter Stream Error: ${msg}]` }, finish_reason: 'stop' }]
      };
    }

    case 'refusal_fallback':
    case 'compaction':
    case 'extra_content':
    case 'reasoning_start':
    case 'reasoning_detail':
    case 'image':
    case 'server_tool':
    case 'safeguard_results':
      return null;

    default:
      return null;
  }
}

function puterStreamToOpenAISSE(upstreamReadable, model, reverseMap = null) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const id = `chatcmpl-puter-${Date.now()}`;
  const created = Math.floor(Date.now() / 1000);
  const state = { id, created, model: model || 'auto', finished: false, sawToolCall: false, toolIndex: 0, reverseMap };
  let reader = null;

  // Puter's plain-text lines bypass JSON encoding entirely, so wrap them as text chunks.
  const emit = (controller, obj) => {
    const normalized = puterChunkToOpenAIChunk(obj, state);
    if (normalized) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(normalized)}\n\n`));
    }
  };

  return new ReadableStream({
    async start(controller) {
      reader = upstreamReadable.getReader();
      const readState = { pending: null };
      let buffer = '';
      try {
        while (true) {
          const { done, value } = await readWithKeepalive(reader, readState, encoder, controller);
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || line === 'data: [DONE]' || line === '[DONE]') continue;
            if (line.startsWith('data: ')) {
              emit(controller, safeJsonParse(line.slice(6).trim()));
              continue;
            }
            let parsed = null;
            try { parsed = JSON.parse(line); } catch { parsed = null; }
            if (parsed && typeof parsed === 'object') {
              emit(controller, parsed);
            } else {
              // Raw UTF-8 text chunk from Puter's ReadableStream adapter.
              emit(controller, { type: 'text', text: line });
            }
          }
        }
        const tail = buffer.trim();
        if (tail) {
          let parsed = null;
          try { parsed = JSON.parse(tail); } catch { parsed = null; }
          emit(controller, parsed && typeof parsed === 'object' ? parsed : { type: 'text', text: tail });
        }
        if (!state.finished) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({
            id, object: 'chat.completion.chunk', created, model: state.model,
            choices: [{ index: 0, delta: {}, finish_reason: state.sawToolCall ? 'tool_calls' : 'stop' }]
          })}\n\n`));
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
    cancel() {
      try { return reader?.cancel(); } catch {}
    }
  });
}

function safeJsonParse(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export async function callPuterChat({ model, key, payload, signal, toolCtx = null }) {
  const ctxTools = toolCtx || normalizeInputTools(payload.tools);
  const args = puterArgsFromPayload(payload, model, ctxTools);
  const body = {
    auth_token: key,
    interface: PUTER_IFACE,
    driver: PUTER_DRIVER,
    test_mode: false,
    method: 'complete',
    args: { ...args, normalize: true }
  };

  const res = await fetch('https://api.puter.com/drivers/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal
  });

  // Streaming first: never touch res.text()/res.json() before handing res.body to the
  // SSE adapter, because reading the body consumes it.
  if (payload.stream) {
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const looksJson = ct.includes('application/json');
    if (res.ok && res.body && !looksJson) {
      return {
        ok: true,
        status: 200,
        stream: true,
        headers: res.headers,
        body: puterStreamToOpenAISSE(res.body, model, ctxTools.reverseMap)
      };
    }
    if (res.ok && res.body) {
      // Stream requested but the driver answered with one JSON payload — adapt it to SSE.
      const rawText = await res.text();
      let json;
      try { json = JSON.parse(rawText); } catch {
        return { ok: false, status: 502, error: `Puter: Non-JSON response: ${rawText.slice(0, 120)}`, headers: res.headers };
      }
      if (json.error || json.success === false) {
        return { ok: false, status: 502, error: `Puter: ${json.message || json.error?.message || JSON.stringify(json).slice(0, 160)}`, headers: res.headers };
      }
      const single = json.result !== undefined ? json.result : json;
      return {
        ok: true,
        status: 200,
        stream: true,
        headers: res.headers,
        body: jsonCompletionToSSEStream(puterToOpenAIResponse(single, model), model, ctxTools.reverseMap, ctxTools.tools.length > 0)
      };
    }
    // error response for a stream request — fall through to the text error path below
  }

  const rawText = await res.text();
  if (!res.ok) {
    let errMsg = rawText.slice(0, 200);
    try {
      const err = JSON.parse(rawText);
      errMsg = err.message || err.error || errMsg;
    } catch {}
    return { ok: false, status: res.status, error: `Puter: ${errMsg}`, headers: res.headers };
  }

  let json;
  try {
    json = JSON.parse(rawText);
  } catch {
    return { ok: false, status: 502, error: `Puter: Non-JSON response: ${rawText.slice(0, 120)}`, headers: res.headers };
  }

  if (json.error || json.success === false) {
    const code = json.code || json?.error?.code || 'error';
    return { ok: false, status: res.status === 200 ? 502 : res.status, error: `Puter: ${json.message || json.error?.message || JSON.stringify(json).slice(0, 160)} (${code})`, headers: res.headers };
  }

  const result = json.result !== undefined ? json.result : json;

  const normPuter = normalizeToolCallsInResponse(puterToOpenAIResponse(result, model), ctxTools.reverseMap, ctxTools.tools.length > 0, ctxTools);
  if (normPuter._hallucinatedToolError) {
    return { ok: false, status: 422, error: `Puter: ${normPuter._hallucinatedToolError}`, headers: res.headers };
  }
  return {
    ok: true,
    status: 200,
    stream: false,
    headers: res.headers,
    json: normPuter
  };
}

export async function callChatProvider({ env, provider, model, key, payload, signal }) {
  const meta = getProviderMeta(provider);
  if (!meta) throw new Error(`Unknown provider: ${provider}`);
  const baseCap = Number(payload?._adaptiveToolCap) > 0 ? Math.min(64, Number(payload._adaptiveToolCap)) : 64;
  const effectiveCap = meta.protocol === 'gemini'
    ? baseCap
    : (Number(meta?.maxTools) > 0 ? Number(meta.maxTools) : baseCap);
  const polyfillCap = (!meta.supportsTools || payload._polyfillTools) ? Math.min(effectiveCap, 60) : effectiveCap;
  const rawTools = Array.isArray(payload.tools) && payload.tools.length > polyfillCap && !payload.tools.some(t => Array.isArray(t?.functionDeclarations))
    ? selectToolsForProvider(payload.tools, payload.messages, polyfillCap)
    : payload.tools;
  const toolCtx = normalizeInputTools(rawTools);
  const hasTools = toolCtx.tools.length > 0;
  const sseOpts = {
    hasTools,
    reverseMap: toolCtx.reverseMap,
    allowedNames: toolCtx.allowedNames,
    normalizedLookup: toolCtx.normalizedLookup,
    signal
  };

  if (meta.protocol === 'puter') {
    return await callPuterChat({ model, key, payload, signal, toolCtx });
  }

  if (meta.protocol === 'workers-ai') {
    if (!env?.AI) return { ok: false, status: 503, error: 'Workers AI binding not configured' };
    const usePolyfill = hasTools && Boolean(payload._polyfillTools);
    const cap = Number(payload?._adaptiveToolCap) > 0 ? Math.min(64, Number(payload._adaptiveToolCap)) : 64;
    const workersTools = selectEffectiveTools(toolCtx.tools, payload.messages, meta, cap);
    let cleanMessages = sanitizeMessagesForOpenAI(payload.messages, toolCtx.forwardMap);
    if (usePolyfill) cleanMessages = buildToolPolyfillMessages(cleanMessages, workersTools);
    const aiInput = {
      messages: cleanMessages,
      stream: Boolean(payload.stream),
      // Workers AI defaults to max_tokens=256 when omitted; always forward an explicit budget.
      max_tokens: resolveMaxTokens(payload) ?? 4096
    };
    if (!payload._stripOptional) {
      if (payload.temperature !== undefined) aiInput.temperature = payload.temperature;
    }
    if (!usePolyfill && hasTools) {
      aiInput.tools = workersTools;
    }

    try {
      const raceAbort = (p) => {
        if (!signal) return p;
        if (signal.aborted) {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          return Promise.reject(e);
        }
        return new Promise((resolve, reject) => {
          const onAbort = () => {
            const e = new Error('Aborted');
            e.name = 'AbortError';
            reject(e);
          };
          signal.addEventListener('abort', onAbort, { once: true });
          p.then(
            v => { signal.removeEventListener('abort', onAbort); resolve(v); },
            e => { signal.removeEventListener('abort', onAbort); reject(e); }
          );
        });
      };
      const out = await raceAbort(env.AI.run(model, aiInput));
      if (payload.stream && out instanceof ReadableStream) {
        const verified = await verifyAndNormalizeSSEStream(out, model, provider, sseOpts);
        if (!verified.ok) return verified;
        return {
          ok: true,
          status: 200,
          stream: true,
          body: verified.body
        };
      }
      if (out?.choices) {
        const normWai = normalizeToolCallsInResponse(out, toolCtx.reverseMap, hasTools, toolCtx);
        if (normWai._hallucinatedToolError) return { ok: false, status: 422, error: normWai._hallucinatedToolError };
        return { ok: true, status: 200, stream: false, json: normWai };
      }
      const toolCalls = Array.isArray(out?.tool_calls)
        ? out.tool_calls.map(tc => {
            const rawName = tc.name || tc.function?.name || 'tool';
            return {
              id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`,
              type: 'function',
              function: {
                name: toolCtx.reverseMap.get(rawName) || rawName,
                arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments || {})
              }
            };
          })
        : undefined;
      return {
        ok: true,
        status: 200,
        stream: false,
        json: normalizeToolCallsInResponse({
          id: `chatcmpl-cfai-${Date.now()}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [{
            index: 0,
            message: {
              role: 'assistant',
              content: out?.response ?? null,
              ...(toolCalls?.length ? { tool_calls: toolCalls } : {})
            },
            finish_reason: toolCalls?.length ? 'tool_calls' : 'stop'
          }],
          usage: out?.usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
        }, toolCtx.reverseMap, hasTools)
      };
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      return { ok: false, status: 502, error: err?.message || 'Workers AI execution error' };
    }
  }

  if (meta.protocol === 'gemini') {
    const action = payload.stream ? 'streamGenerateContent?alt=sse&' : 'generateContent?';
    const url = `${meta.baseUrl}/models/${encodeURIComponent(model)}:${action}key=${encodeURIComponent(key)}`;
    const gemBody = openAIToGeminiRequest(payload, toolCtx);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(gemBody),
      signal
    });

    if (!res.ok) {
      const text = await res.text();
      return { ok: false, status: res.status, error: text, headers: res.headers };
    }

    if (payload.stream) {
      const verified = await verifyAndNormalizeSSEStream(geminiSSEToOpenAISSE(res.body, model, toolCtx.reverseMap), model, provider, sseOpts);
      if (!verified.ok) return { ...verified, headers: res.headers };
      return {
        ok: true,
        status: 200,
        stream: true,
        headers: res.headers,
        body: verified.body
      };
    }

    const gemJson = await res.json();
    const gemResp = normalizeToolCallsInResponse(geminiToOpenAIResponse(gemJson, model, toolCtx.reverseMap), toolCtx.reverseMap, hasTools, toolCtx);
    if (gemResp._hallucinatedToolError) {
      return { ok: false, status: 422, error: `Gemini: ${gemResp._hallucinatedToolError}`, headers: res.headers };
    }
    return {
      ok: true,
      status: 200,
      stream: false,
      headers: res.headers,
      json: gemResp
    };
  }

  // OpenAI-compatible protocol
  const headers = {
    'Content-Type': 'application/json',
    ...(meta.extraHeaders || {})
  };
  if (meta.baseUrl?.includes('opencode.ai') && !headers['x-opencode-session']) {
    let h = 0x811c9dc5;
    const seed = String(key || 'gw');
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    const hex = (h >>> 0).toString(16).padStart(8, '0');
    headers['x-opencode-session'] = `${hex}-4000-8000-a000-${hex}0000`;
  }
  // Send auth whenever a real key is in hand; the 'keyless' sentinel (and
  // missing keys) means genuinely unauthenticated keyless access.
  if (key && key !== 'keyless') {
    headers.Authorization = `Bearer ${key}`;
  }

  const body = sanitizeOpenAIPayload(payload, model, meta, toolCtx);
  const res = await fetch(`${meta.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal
  });

  if (!res.ok) {
    const text = await res.text();
    return { ok: false, status: res.status, error: text, headers: res.headers };
  }

  if (payload.stream) {
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      const rawText = await res.text();
      let parsed;
      try { parsed = JSON.parse(rawText); } catch {
        return { ok: false, status: 502, error: `Non-JSON stream response from ${provider}: ${rawText.slice(0, 120)}`, headers: res.headers };
      }
      if (parsed?.error || !Array.isArray(parsed?.choices)) {
        const errMsg = parsed?.error?.message || (typeof parsed?.error === 'string' ? parsed.error : rawText.slice(0, 160));
        return { ok: false, status: 502, error: `${provider} JSON error on stream: ${errMsg}`, headers: res.headers };
      }
      return {
        ok: true,
        status: 200,
        stream: true,
        headers: res.headers,
        body: jsonCompletionToSSEStream(parsed, model, toolCtx.reverseMap, hasTools)
      };
    }
    const verified = await verifyAndNormalizeSSEStream(res.body, model, provider, sseOpts);
    if (!verified.ok) return { ...verified, headers: res.headers };
    return {
      ok: true,
      status: 200,
      stream: true,
      headers: res.headers,
      body: verified.body
    };
  }

  const rawText = await res.text();
  let parsedJson;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      status: 502,
      error: `Non-JSON response from ${provider}: ${rawText.slice(0, 120)}`,
      headers: res.headers
    };
  }
  const json = normalizeToolCallsInResponse(parsedJson, toolCtx.reverseMap, hasTools, toolCtx);
  if (json._hallucinatedToolError) {
    return { ok: false, status: 422, error: `${provider}: ${json._hallucinatedToolError}`, headers: res.headers };
  }
  const replyTxt = String(json?.choices?.[0]?.message?.content || '');
  if (replyTxt.length > 0 && replyTxt.length < 400 && !json?.choices?.[0]?.message?.tool_calls?.length
    && /(insufficient\s+credits|not\s+enough\s+credits|upgrade\s+your\s+plan|top\s*up\s+your\s+(?:account|balance)|credit\s+balance\s+(?:is\s+)?exhausted)/i.test(replyTxt)) {
    return { ok: false, status: 402, error: `${provider}: ${replyTxt.slice(0, 180)}`, headers: res.headers };
  }
  return {
    ok: true,
    status: 200,
    stream: false,
    headers: res.headers,
    json
  };
}

export async function callImageProvider({ env, provider, model, key, prompt, size = '1024x1024', signal }) {
  const meta = getProviderMeta(provider);
  if (!meta) throw new Error(`Unknown image provider: ${provider}`);

  if (meta.protocol === 'workers-ai-image') {
    if (!env?.AI) return { ok: false, status: 503, error: 'Workers AI binding not configured' };
    const [wRaw, hRaw] = String(size).split('x');
    const clampDim = (v) => Math.max(256, Math.min(2048, Number(v) || 1024));
    const width = clampDim(wRaw);
    const height = clampDim(hRaw);
    try {
      let runInput = { prompt };
      if (model.includes('flux-2')) {
        const form = new FormData();
        form.append('prompt', prompt);
        form.append('width', String(width));
        form.append('height', String(height));
        const formReq = new Request('http://internal', { method: 'POST', body: form });
        runInput = {
          multipart: {
            body: formReq.body,
            contentType: formReq.headers.get('content-type')
          }
        };
      }
      const out = await env.AI.run(model, runInput);
      let b64 = null;
      if (out?.image) {
        b64 = out.image;
      } else if (out instanceof ReadableStream) {
        const ab = await new Response(out).arrayBuffer();
        b64 = bytesToBase64(new Uint8Array(ab));
      } else if (out instanceof Uint8Array || out instanceof ArrayBuffer) {
        b64 = bytesToBase64(out instanceof ArrayBuffer ? new Uint8Array(out) : out);
      }
      if (!b64) {
        return { ok: false, status: 502, error: 'Workers AI returned empty image output' };
      }
      return {
        ok: true,
        status: 200,
        json: {
          created: Math.floor(Date.now() / 1000),
          model,
          provider,
          data: [{
            b64_json: b64,
            mime_type: 'image/png',
            revised_prompt: prompt
          }]
        }
      };
    } catch (err) {
      const msg = err?.message || 'Workers AI image generation error';
      // Workers AI enforces a per-account daily free neuron allocation. Report
      // it as a quota error so the router/app can show an honest message and
      // try another provider instead of a generic 502.
      if (/daily free allocation|neurons/i.test(msg)) {
        return {
          ok: false,
          status: 429,
          code: 'free_daily_quota_exhausted',
          error: `Workers AI daily free neuron allocation exhausted: ${msg}`
        };
      }
      return { ok: false, status: 502, error: msg };
    }
  }

  if (meta.protocol === 'gemini-image') {
    const url = `${meta.baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ['IMAGE', 'TEXT'] }
      }),
      signal
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: await res.text(), headers: res.headers };
    }
    const gem = await res.json();
    const parts = gem?.candidates?.[0]?.content?.parts || [];
    const imgPart = parts.find(p => p.inlineData?.data);
    if (!imgPart) {
      return { ok: false, status: 502, error: 'Gemini returned no image data' };
    }
    return {
      ok: true,
      status: 200,
      json: {
        created: Math.floor(Date.now() / 1000),
        model,
        provider,
        data: [{
          b64_json: imgPart.inlineData.data,
          mime_type: imgPart.inlineData.mimeType || 'image/png',
          revised_prompt: prompt
        }]
      }
    };
  }

  if (meta.protocol === 'pollinations-image') {
    const keyed = Boolean(key && key !== 'keyless');
    const [wRaw, hRaw] = String(size).split('x');
    const width = Number(wRaw) || 1024;
    const height = Number(hRaw) || 1024;
    const seed = Math.floor(Math.random() * 1_000_000);

    if (keyed) {
      // Official keyed Pollinations API. `POLLINATIONS_KEYS` + Cloudflare KV
      // key `pollinations`; secret keys are sent only in Authorization.
      const keyedModel = model === 'sana' ? 'black-forest-labs/flux.1-schnell' : model;
      const res = await fetch('https://gen.pollinations.ai/v1/images/generations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: keyedModel,
          prompt,
          size: `${width}x${height}`,
          n: 1,
          response_format: 'b64_json'
        }),
        signal
      });
      if (!res.ok) return { ok: false, status: res.status, error: await res.text(), headers: res.headers };
      const json = await res.json();
      if (json?.error) return { ok: false, status: 502, error: JSON.stringify(json.error).slice(0, 500), headers: res.headers };
      json.model = json.model || keyedModel;
      json.provider = json.provider || 'pollinations_image';
      return { ok: true, status: 200, json };
    }

    // Classic keyless API: one Sana, JPEG + Pollinations logo, at most 768×768
    // total area, 45 s per IP. `model`, `nologo`, `enhance` aren't supported.
    const classicModel = 'sana';
    const imageUrl = `${meta.baseUrl}/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&model=${encodeURIComponent(classicModel)}&seed=${seed}&nologo=true`;
    const res = await fetch(imageUrl, { signal });
    if (!res.ok) return { ok: false, status: res.status, error: await res.text(), headers: res.headers };
    const buf = await res.arrayBuffer();
    const b64 = bytesToBase64(new Uint8Array(buf));
    return {
      ok: true,
      status: 200,
      json: {
        created: Math.floor(Date.now() / 1000),
        model: classicModel,
        provider: 'pollinations_image',
        data: [{
          url: imageUrl,
          b64_json: b64,
          mime_type: res.headers.get('content-type') || 'image/jpeg',
          revised_prompt: prompt
        }]
      }
    };
  }

  return { ok: false, status: 400, error: `Unsupported image protocol: ${meta.protocol}` };
}

export async function callVideoProvider({ provider, model, key, prompt, signal }) {
  const meta = getProviderMeta(provider);
  if (!meta) throw new Error(`Unknown video provider: ${provider}`);

  if (meta.protocol === 'gemini-video') {
    const url = `${meta.baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `Generate a short video clip: ${prompt}` }] }]
      }),
      signal
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: await res.text(), headers: res.headers };
    }
    const json = await res.json();
    const parts = json?.candidates?.[0]?.content?.parts || [];
    const mediaPart = parts.find(p => p.inlineData?.data || p.fileData?.fileUri);
    if (!mediaPart) {
      return {
        ok: false,
        status: 501,
        error: `Model ${model} returned text instead of video output on this tier.`
      };
    }
    return {
      ok: true,
      status: 200,
      json: {
        created: Math.floor(Date.now() / 1000),
        model,
        provider,
        data: [{
          b64_json: mediaPart.inlineData?.data,
          url: mediaPart.fileData?.fileUri,
          mime_type: mediaPart.inlineData?.mimeType || 'video/mp4'
        }]
      }
    };
  }

  return { ok: false, status: 400, error: `Unsupported video protocol: ${meta.protocol}` };
}

export async function callEmbeddingsProvider({ env, provider, model, key, input, signal }) {
  const meta = getProviderMeta(provider);
  if (!meta) throw new Error(`Unknown embedding provider: ${provider}`);
  const texts = Array.isArray(input) ? input.map(String) : [String(input ?? '')];

  if (meta.protocol === 'workers-ai-embed') {
    if (!env?.AI) return { ok: false, status: 503, error: 'Workers AI binding not configured' };
    try {
      const out = await env.AI.run(model, { text: texts });
      const vectors = out?.data || (Array.isArray(out?.embedding) ? [out.embedding] : null);
      if (!Array.isArray(vectors) || !vectors.length) {
        return { ok: false, status: 502, error: 'Workers AI returned empty embeddings' };
      }
      return {
        ok: true,
        status: 200,
        json: {
          object: 'list',
          model,
          data: vectors.map((emb, index) => ({ object: 'embedding', index, embedding: emb })),
          usage: { prompt_tokens: 0, total_tokens: 0 }
        }
      };
    } catch (err) {
      return { ok: false, status: 502, error: err?.message || 'Workers AI embedding error' };
    }
  }

  if (meta.protocol === 'gemini-embed') {
    const vectors = [];
    for (const txt of texts) {
      const url = `${meta.baseUrl}/models/${encodeURIComponent(model)}:embedContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: { parts: [{ text: txt }] } }),
        signal
      });
      if (!res.ok) {
        return { ok: false, status: res.status, error: await res.text(), headers: res.headers };
      }
      const g = await res.json();
      if (!Array.isArray(g?.embedding?.values)) {
        return { ok: false, status: 502, error: 'Gemini returned invalid embedding' };
      }
      vectors.push(g.embedding.values);
    }
    return {
      ok: true,
      status: 200,
      json: {
        object: 'list',
        model,
        data: vectors.map((emb, index) => ({ object: 'embedding', index, embedding: emb })),
        usage: { prompt_tokens: 0, total_tokens: 0 }
      }
    };
  }

  return { ok: false, status: 400, error: `Unsupported embedding protocol: ${meta.protocol}` };
}

export async function callAudioTranscription({ env, provider, model, key, formData, audioBytes, signal }) {
  const meta = getProviderMeta(provider);
  if (!meta) throw new Error(`Unknown audio provider: ${provider}`);

  if (meta.protocol === 'groq-audio') {
    const fd = new FormData();
    const file = formData.get('file');
    if (file) fd.append('file', file);
    fd.append('model', model);
    if (formData.get('language')) fd.append('language', String(formData.get('language')));
    if (formData.get('prompt')) fd.append('prompt', String(formData.get('prompt')));
    const res = await fetch(`${meta.baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: fd,
      signal
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: await res.text(), headers: res.headers };
    }
    return { ok: true, status: 200, json: await res.json() };
  }

  if (meta.protocol === 'workers-ai-audio') {
    if (!env?.AI) return { ok: false, status: 503, error: 'Workers AI binding not configured' };
    try {
      const out = await env.AI.run(model, { audio: [...audioBytes] });
      return {
        ok: true,
        status: 200,
        json: { text: out?.text || '' }
      };
    } catch (err) {
      return { ok: false, status: 502, error: err?.message || 'Workers AI audio error' };
    }
  }

  return { ok: false, status: 400, error: `Unsupported audio protocol: ${meta.protocol}` };
}

function pcmToWav(pcm, rate = 24000) {
  const channels = 1;
  const bits = 16;
  const data = pcm instanceof Uint8Array ? pcm : new Uint8Array(pcm || []);
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const write = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + data.length, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, Math.round(rate * channels * bits / 8), true);
  view.setUint16(32, Math.round(channels * bits / 8), true);
  view.setUint16(34, bits, true);
  write(36, 'data');
  view.setUint32(40, data.length, true);
  const out = new Uint8Array(44 + data.length);
  out.set(new Uint8Array(header), 0);
  out.set(data, 44);
  return out;
}

export async function callTTSProvider({ env, provider, model, key, input, voice = 'autumn', signal }) {
  const meta = getProviderMeta(provider);
  if (!meta) throw new Error(`Unknown TTS provider: ${provider}`);

  if (meta.protocol === 'workers-ai-tts') {
    if (!env?.AI) return { ok: false, status: 503, error: 'Workers AI binding not configured' };
    try {
      const out = await env.AI.run(model, { text: String(input || '') });
      if (out instanceof ReadableStream) {
        return { ok: true, status: 200, body: out, contentType: 'audio/mpeg' };
      }
      if (out instanceof Uint8Array || out instanceof ArrayBuffer) {
        return { ok: true, status: 200, body: out, contentType: 'audio/mpeg' };
      }
      if (out?.audio) {
        const bin = Uint8Array.from(atob(out.audio), c => c.charCodeAt(0));
        return { ok: true, status: 200, body: bin, contentType: 'audio/mpeg' };
      }
      return { ok: false, status: 502, error: 'Workers AI returned empty audio' };
    } catch (err) {
      return { ok: false, status: 502, error: err?.message || 'Workers AI TTS error' };
    }
  }

  if (meta.protocol === 'gemini-tts') {
    const modelName = String(model || '').replace(/^models\//, '');
    const voices = {
      autumn: 'Kore',
      diana: 'Aoede',
      hannah: 'Leda',
      austin: 'Puck',
      daniel: 'Charon',
      troy: 'Orus'
    };
    const voiceName = voices[String(voice || '').toLowerCase()] || 'Kore';
    const res = await fetch(`${meta.baseUrl}/models/${modelName}:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: String(input || '') }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } }
        }
      }),
      signal
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: await res.text() };
    }
    const json = await res.json();
    const part = (json?.candidates?.[0]?.content?.parts || []).find((p) => p?.inlineData?.data);
    if (!part) {
      const blocked = json?.promptFeedback?.blockReason || json?.candidates?.[0]?.finishReason;
      return { ok: false, status: 502, error: `Gemini TTS returned no audio${blocked ? ` (${blocked})` : ''}` };
    }
    const mime = String(part.inlineData.mimeType || 'audio/wav');
    const bytes = Uint8Array.from(atob(part.inlineData.data), (c) => c.charCodeAt(0));
    if (/l16|pcm/i.test(mime)) {
      const rate = Number((mime.match(/rate=(\d+)/) || [])[1] || 24000);
      return { ok: true, status: 200, body: pcmToWav(bytes, rate), contentType: 'audio/wav' };
    }
    return { ok: true, status: 200, body: bytes, contentType: mime || 'audio/wav' };
  }

  if (meta.protocol === 'groq-tts') {
    const res = await fetch(`${meta.baseUrl}/audio/speech`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        input: String(input || ''),
        voice,
        response_format: 'wav'
      }),
      signal
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: await res.text(), headers: res.headers };
    }
    return {
      ok: true,
      status: 200,
      body: res.body,
      contentType: res.headers.get('content-type') || 'audio/wav'
    };
  }

  return { ok: false, status: 400, error: `Unsupported TTS protocol: ${meta.protocol}` };
}
