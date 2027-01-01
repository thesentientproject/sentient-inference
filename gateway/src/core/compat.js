/**
 * Universal market API compatibility layer for Sentient Inference Gateway.
 * Translates documented REST/streaming protocols into our canonical OpenAI routeChat() pipeline:
 *  - OpenAI Responses API: POST /v1/responses (JSON + official typed SSE events)
 *  - OpenAI Legacy Completions: POST /v1/completions (JSON + SSE)
 *  - Anthropic Token Count: POST /v1/messages/count_tokens
 *  - Google Gemini v1beta: GET /v1beta/models, GET /v1beta/models/{m},
 *      POST /v1beta/models/{m}:generateContent, :streamGenerateContent (?alt=sse), :countTokens
 *  - Ollama Native REST: GET /api/version, GET /api/tags, POST /api/chat, POST /api/generate (NDJSON)
 *
 * Pure Web-standard ESM; zero runtime dependencies; Cloudflare Workers + Node compatible.
 * All helper names are prefixed `compat` to prevent collisions when flat-bundled by scripts/bundle.mjs.
 */

function compatRandomId(prefix) {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

function compatEstimateTextTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  return Math.max(1, Math.ceil(s.length / 4));
}

export function compatEstimatePayloadTokens(payload = {}) {
  let chars = 0;
  if (typeof payload.system === 'string') chars += payload.system.length;
  else if (Array.isArray(payload.system)) chars += JSON.stringify(payload.system).length;
  if (payload.systemInstruction) chars += JSON.stringify(payload.systemInstruction).length;
  if (typeof payload.instructions === 'string') chars += payload.instructions.length;
  if (Array.isArray(payload.messages)) {
    for (const m of payload.messages) {
      chars += 12; // per-message role/framing overhead
      chars += typeof m?.content === 'string' ? m.content.length : JSON.stringify(m?.content || '').length;
      if (m?.tool_calls) chars += JSON.stringify(m.tool_calls).length;
    }
  }
  if (Array.isArray(payload.contents)) {
    for (const c of payload.contents) {
      chars += 12;
      chars += JSON.stringify(c?.parts || []).length;
    }
  }
  if (typeof payload.input === 'string') chars += payload.input.length;
  else if (Array.isArray(payload.input)) chars += JSON.stringify(payload.input).length;
  if (Array.isArray(payload.tools) && payload.tools.length) chars += JSON.stringify(payload.tools).length;
  return Math.max(1, Math.ceil(chars / 4));
}

function compatFinishToGemini(reason) {
  if (reason === 'length') return 'MAX_TOKENS';
  if (reason === 'content_filter') return 'SAFETY';
  return 'STOP';
}

function compatFinishToOllama(reason) {
  if (reason === 'length') return 'length';
  return 'stop';
}

function compatParseOpenAISseLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return { skip: true };
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === '[DONE]') return { done: true };
  try {
    return { chunk: JSON.parse(payload) };
  } catch {
    return { skip: true };
  }
}

function compatCopyMetaHeaders(sourceResponse, contentType) {
  const headers = new Headers({
    'Content-Type': contentType,
    'Cache-Control': 'no-store'
  });
  for (const h of [
    'x-sentient-provider',
    'x-sentient-model',
    'x-sentient-tier',
    'x-sentient-swapped-from',
    'x-sentient-group'
  ]) {
    const v = sourceResponse.headers.get(h);
    if (v) headers.set(h, v);
  }
  return headers;
}

// ============================================================================
// 1. OpenAI Responses API (/v1/responses)
// ============================================================================

export function compatResponsesToOpenAIRequest(body = {}) {
  const messages = [];
  if (typeof body.instructions === 'string' && body.instructions.trim()) {
    messages.push({ role: 'system', content: body.instructions.trim() });
  }

  const input = body.input;
  if (typeof input === 'string') {
    messages.push({ role: 'user', content: input });
  } else if (Array.isArray(input)) {
    // Buffer consecutive function_call items onto one assistant message
    let pendingToolCalls = [];
    const flushToolCalls = () => {
      if (pendingToolCalls.length) {
        messages.push({ role: 'assistant', content: null, tool_calls: pendingToolCalls });
        pendingToolCalls = [];
      }
    };
    for (const item of input) {
      if (typeof item === 'string') {
        flushToolCalls();
        messages.push({ role: 'user', content: item });
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'function_call') {
        pendingToolCalls.push({
          id: String(item.call_id || item.id || compatRandomId('call')),
          type: 'function',
          function: {
            name: String(item.name || ''),
            arguments: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments || {})
          }
        });
        continue;
      }
      flushToolCalls();
      if (item.type === 'function_call_output') {
        messages.push({
          role: 'tool',
          tool_call_id: String(item.call_id || ''),
          content: typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? '')
        });
        continue;
      }
      if (item.type === 'message' || item.role) {
        const role = item.role === 'developer' ? 'system' : String(item.role || 'user');
        const content = item.content;
        if (typeof content === 'string') {
          messages.push({ role, content });
        } else if (Array.isArray(content)) {
          const parts = [];
          for (const p of content) {
            if (typeof p === 'string') parts.push({ type: 'text', text: p });
            else if (p?.type === 'input_text' || p?.type === 'output_text' || p?.type === 'text') {
              parts.push({ type: 'text', text: String(p.text || '') });
            } else if (p?.type === 'input_image' && p.image_url) {
              const url = typeof p.image_url === 'string' ? p.image_url : p.image_url.url;
              if (url) parts.push({ type: 'image_url', image_url: { url } });
            }
          }
          if (parts.length === 1 && parts[0].type === 'text') {
            messages.push({ role, content: parts[0].text });
          } else if (parts.length) {
            messages.push({ role, content: parts });
          }
        }
      }
    }
    flushToolCalls();
  }

  const out = {
    model: String(body.model || 'auto'),
    messages,
    stream: Boolean(body.stream)
  };
  if (body.max_output_tokens !== undefined) out.max_tokens = Number(body.max_output_tokens);
  if (body.temperature !== undefined) out.temperature = body.temperature;
  if (body.top_p !== undefined) out.top_p = body.top_p;
  if (body.tier !== undefined) out.tier = body.tier;
  if (Array.isArray(body.tools) && body.tools.length) {
    out.tools = body.tools.map(t => {
      if (t?.type === 'function' && t.function) return t;
      if (t?.type === 'function' && t.name) {
        return {
          type: 'function',
          function: {
            name: t.name,
            description: t.description || '',
            parameters: t.parameters || { type: 'object', properties: {} },
            ...(t.strict !== undefined ? { strict: Boolean(t.strict) } : {})
          }
        };
      }
      return t;
    }).filter(Boolean);
  }
  if (body.tool_choice !== undefined) {
    if (typeof body.tool_choice === 'string') out.tool_choice = body.tool_choice;
    else if (body.tool_choice?.type === 'function' && body.tool_choice.name) {
      out.tool_choice = { type: 'function', function: { name: body.tool_choice.name } };
    }
  }
  if (body.text?.format) {
    const fmt = body.text.format;
    if (fmt.type === 'json_object') out.response_format = { type: 'json_object' };
    else if (fmt.type === 'json_schema' && fmt.schema) {
      out.response_format = {
        type: 'json_schema',
        json_schema: { name: fmt.name || 'response', schema: fmt.schema, strict: Boolean(fmt.strict) }
      };
    }
  }
  return out;
}

export function compatOpenAIToResponsesJson(oai = {}, modelFallback = 'auto') {
  const respId = compatRandomId('resp');
  const msgId = compatRandomId('msg');
  const choice = oai?.choices?.[0] || {};
  const msg = choice.message || {};
  const text = typeof msg.content === 'string' ? msg.content : '';
  const output = [];

  if (text || (!Array.isArray(msg.tool_calls) || !msg.tool_calls.length)) {
    output.push({
      id: msgId,
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text, annotations: [] }]
    });
  }
  if (Array.isArray(msg.tool_calls)) {
    for (const tc of msg.tool_calls) {
      output.push({
        id: compatRandomId('fc'),
        type: 'function_call',
        status: 'completed',
        call_id: tc.id || compatRandomId('call'),
        name: tc.function?.name || '',
        arguments: typeof tc.function?.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function?.arguments || {})
      });
    }
  }
  const usage = oai?.usage || {};
  const inTok = Number(usage.prompt_tokens || 0);
  const outTok = Number(usage.completion_tokens || 0);
  return {
    id: respId,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    status: choice.finish_reason === 'length' ? 'incomplete' : 'completed',
    model: oai?.model || modelFallback,
    output,
    output_text: text,
    usage: {
      input_tokens: inTok,
      output_tokens: outTok,
      total_tokens: Number(usage.total_tokens || (inTok + outTok))
    }
  };
}

export function compatOpenAIStreamToResponsesStream(response, modelFallback = 'auto') {
  const respId = compatRandomId('resp');
  const msgId = compatRandomId('msg');
  const createdAt = Math.floor(Date.now() / 1000);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let seq = 0;
  let fullText = '';
  let msgStarted = false;
  let model = modelFallback;
  let finishReason = 'stop';
  let usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  const toolBuffers = new Map();

  const emit = (controller, type, data) => {
    const payload = { type, sequence_number: seq++, ...data };
    controller.enqueue(encoder.encode(`event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`));
  };

  const stream = new ReadableStream({
    async start(controller) {
      emit(controller, 'response.created', {
        response: { id: respId, object: 'response', created_at: createdAt, status: 'in_progress', model, output: [] }
      });
      const reader = response.body?.getReader();
      let buf = '';
      try {
        while (reader) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const parsed = compatParseOpenAISseLine(line);
            if (parsed.skip || parsed.done) continue;
            const c = parsed.chunk;
            if (c.model) model = c.model;
            if (c.usage) usage = c.usage;
            const ch = c.choices?.[0];
            if (!ch) continue;
            if (ch.finish_reason) finishReason = ch.finish_reason;
            const delta = ch.delta || {};
            if (typeof delta.content === 'string' && delta.content.length) {
              if (!msgStarted) {
                msgStarted = true;
                emit(controller, 'response.output_item.added', {
                  output_index: 0,
                  item: { id: msgId, type: 'message', role: 'assistant', status: 'in_progress', content: [] }
                });
                emit(controller, 'response.content_part.added', {
                  item_id: msgId, output_index: 0, content_index: 0,
                  part: { type: 'output_text', text: '', annotations: [] }
                });
              }
              fullText += delta.content;
              emit(controller, 'response.output_text.delta', {
                item_id: msgId, output_index: 0, content_index: 0, delta: delta.content
              });
            }
            if (Array.isArray(delta.tool_calls)) {
              for (const tc of delta.tool_calls) {
                const idx = Number(tc.index ?? 0);
                let tb = toolBuffers.get(idx);
                if (!tb) {
                  tb = {
                    itemId: compatRandomId('fc'),
                    callId: tc.id || compatRandomId('call'),
                    name: tc.function?.name || '',
                    args: '',
                    outputIndex: (msgStarted ? 1 : 0) + idx
                  };
                  toolBuffers.set(idx, tb);
                  emit(controller, 'response.output_item.added', {
                    output_index: tb.outputIndex,
                    item: { id: tb.itemId, type: 'function_call', status: 'in_progress', call_id: tb.callId, name: tb.name, arguments: '' }
                  });
                } else {
                  if (tc.id) tb.callId = tc.id;
                  if (tc.function?.name) tb.name += tc.function.name;
                }
                if (tc.function?.arguments) {
                  tb.args += tc.function.arguments;
                  emit(controller, 'response.function_call_arguments.delta', {
                    item_id: tb.itemId, output_index: tb.outputIndex, delta: tc.function.arguments
                  });
                }
              }
            }
          }
        }
      } finally {
        const finalOutput = [];
        if (msgStarted) {
          emit(controller, 'response.output_text.done', { item_id: msgId, output_index: 0, content_index: 0, text: fullText });
          const msgItem = { id: msgId, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: fullText, annotations: [] }] };
          emit(controller, 'response.output_item.done', { output_index: 0, item: msgItem });
          finalOutput.push(msgItem);
        }
        for (const tb of [...toolBuffers.values()].sort((a, b) => a.outputIndex - b.outputIndex)) {
          emit(controller, 'response.function_call_arguments.done', { item_id: tb.itemId, output_index: tb.outputIndex, arguments: tb.args });
          const fcItem = { id: tb.itemId, type: 'function_call', status: 'completed', call_id: tb.callId, name: tb.name, arguments: tb.args };
          emit(controller, 'response.output_item.done', { output_index: tb.outputIndex, item: fcItem });
          finalOutput.push(fcItem);
        }
        const inTok = Number(usage.prompt_tokens || 0);
        const outTok = Number(usage.completion_tokens || compatEstimateTextTokens(fullText));
        emit(controller, 'response.completed', {
          response: {
            id: respId,
            object: 'response',
            created_at: createdAt,
            status: finishReason === 'length' ? 'incomplete' : 'completed',
            model,
            output: finalOutput,
            output_text: fullText,
            usage: { input_tokens: inTok, output_tokens: outTok, total_tokens: Number(usage.total_tokens || (inTok + outTok)) }
          }
        });
        controller.close();
      }
    }
  });

  return new Response(stream, {
    status: response.status,
    headers: compatCopyMetaHeaders(response, 'text/event-stream; charset=utf-8')
  });
}

// ============================================================================
// 2. OpenAI Legacy Completions (/v1/completions)
// ============================================================================

export function compatCompletionsToOpenAIRequest(body = {}) {
  const promptText = Array.isArray(body.prompt) ? body.prompt.join('\n') : String(body.prompt ?? '');
  return {
    model: String(body.model || 'auto'),
    messages: [{ role: 'user', content: promptText }],
    stream: Boolean(body.stream),
    ...(body.max_tokens !== undefined ? { max_tokens: body.max_tokens } : {}),
    ...(body.temperature !== undefined ? { temperature: body.temperature } : {}),
    ...(body.top_p !== undefined ? { top_p: body.top_p } : {}),
    ...(body.stop !== undefined ? { stop: body.stop } : {}),
    ...(body.tier !== undefined ? { tier: body.tier } : {})
  };
}

export function compatOpenAIToCompletionsJson(oai = {}, modelFallback = 'auto') {
  const choice = oai?.choices?.[0] || {};
  return {
    id: compatRandomId('cmpl'),
    object: 'text_completion',
    created: Math.floor(Date.now() / 1000),
    model: oai?.model || modelFallback,
    choices: [{
      text: typeof choice.message?.content === 'string' ? choice.message.content : '',
      index: 0,
      logprobs: null,
      finish_reason: choice.finish_reason || 'stop'
    }],
    usage: oai?.usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  };
}

export function compatOpenAIStreamToCompletionsStream(response, modelFallback = 'auto') {
  const cmplId = compatRandomId('cmpl');
  const created = Math.floor(Date.now() / 1000);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const stream = new ReadableStream({
    async start(controller) {
      const reader = response.body?.getReader();
      let buf = '';
      try {
        while (reader) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const parsed = compatParseOpenAISseLine(line);
            if (parsed.skip) continue;
            if (parsed.done) {
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              continue;
            }
            const c = parsed.chunk;
            const ch = c.choices?.[0];
            if (!ch) continue;
            const out = {
              id: cmplId,
              object: 'text_completion',
              created,
              model: c.model || modelFallback,
              choices: [{ text: ch.delta?.content || '', index: 0, logprobs: null, finish_reason: ch.finish_reason || null }]
            };
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(out)}\n\n`));
          }
        }
      } finally {
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      }
    }
  });
  return new Response(stream, {
    status: response.status,
    headers: compatCopyMetaHeaders(response, 'text/event-stream; charset=utf-8')
  });
}

// ============================================================================
// 3. Google Gemini REST API (/v1beta/models...)
// ============================================================================

export function compatListGeminiModels(oaiModelsList = {}) {
  const data = Array.isArray(oaiModelsList?.data) ? oaiModelsList.data : [];
  return {
    models: data.map(m => ({
      name: `models/${m.id}`,
      baseModelId: m.id,
      version: '1.0',
      displayName: m.id,
      description: `Served by Sentient Inference Gateway (${m.owned_by || 'auto'}, ${m.tier || 'free'})`,
      inputTokenLimit: m.context_length || 128000,
      outputTokenLimit: 8192,
      supportedGenerationMethods: ['generateContent', 'streamGenerateContent', 'countTokens']
    }))
  };
}

export function compatGeminiToOpenAIRequest(body = {}, modelId = 'auto') {
  const messages = [];
  const sysParts = body.systemInstruction?.parts || body.system_instruction?.parts || [];
  if (Array.isArray(sysParts) && sysParts.length) {
    const sysText = sysParts.map(p => p?.text || '').filter(Boolean).join('\n');
    if (sysText) messages.push({ role: 'system', content: sysText });
  }
  const contents = Array.isArray(body.contents) ? body.contents : [];
  for (const c of contents) {
    const role = c?.role === 'model' ? 'assistant' : 'user';
    const parts = Array.isArray(c?.parts) ? c.parts : [];
    const textAndImg = [];
    const toolCalls = [];
    const toolResponses = [];
    for (const p of parts) {
      if (typeof p?.text === 'string') {
        textAndImg.push({ type: 'text', text: p.text });
      } else if (p?.inlineData?.data && p?.inlineData?.mimeType) {
        textAndImg.push({
          type: 'image_url',
          image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` }
        });
      } else if (p?.functionCall?.name) {
        toolCalls.push({
          id: compatRandomId('call'),
          type: 'function',
          function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args || {}) }
        });
      } else if (p?.functionResponse?.name) {
        toolResponses.push({
          role: 'tool',
          tool_call_id: p.functionResponse.id || p.functionResponse.name,
          content: JSON.stringify(p.functionResponse.response ?? {})
        });
      }
    }
    if (toolResponses.length) {
      messages.push(...toolResponses);
    } else if (toolCalls.length) {
      const txt = textAndImg.filter(x => x.type === 'text').map(x => x.text).join('');
      messages.push({ role: 'assistant', content: txt || null, tool_calls: toolCalls });
    } else if (textAndImg.length === 1 && textAndImg[0].type === 'text') {
      messages.push({ role, content: textAndImg[0].text });
    } else if (textAndImg.length) {
      messages.push({ role, content: textAndImg });
    }
  }

  const gc = body.generationConfig || {};
  const out = { model: modelId || 'auto', messages };
  if (gc.temperature !== undefined) out.temperature = gc.temperature;
  if (gc.topP !== undefined) out.top_p = gc.topP;
  if (gc.maxOutputTokens !== undefined) out.max_tokens = Number(gc.maxOutputTokens);
  if (Array.isArray(gc.stopSequences) && gc.stopSequences.length) out.stop = gc.stopSequences;
  if (gc.responseMimeType === 'application/json') {
    if (gc.responseSchema) {
      out.response_format = { type: 'json_schema', json_schema: { name: 'gemini_schema', schema: gc.responseSchema } };
    } else {
      out.response_format = { type: 'json_object' };
    }
  }
  if (Array.isArray(body.tools)) {
    const decls = body.tools.flatMap(t => Array.isArray(t?.functionDeclarations) ? t.functionDeclarations : []);
    if (decls.length) {
      out.tools = decls.map(d => ({
        type: 'function',
        function: { name: d.name, description: d.description || '', parameters: d.parameters || { type: 'object', properties: {} } }
      }));
    }
  }
  return out;
}

export function compatOpenAIToGeminiJson(oai = {}) {
  const choice = oai?.choices?.[0] || {};
  const msg = choice.message || {};
  const parts = [];
  if (typeof msg.content === 'string' && msg.content.length) {
    parts.push({ text: msg.content });
  }
  if (Array.isArray(msg.tool_calls)) {
    for (const tc of msg.tool_calls) {
      let args = {};
      try { args = JSON.parse(tc.function?.arguments || '{}'); } catch {}
      parts.push({ functionCall: { name: tc.function?.name || '', args } });
    }
  }
  if (!parts.length) parts.push({ text: '' });
  const usage = oai?.usage || {};
  return {
    candidates: [{
      content: { role: 'model', parts },
      finishReason: compatFinishToGemini(choice.finish_reason),
      index: 0
    }],
    usageMetadata: {
      promptTokenCount: Number(usage.prompt_tokens || 0),
      candidatesTokenCount: Number(usage.completion_tokens || 0),
      totalTokenCount: Number(usage.total_tokens || 0)
    }
  };
}

export function compatOpenAIStreamToGeminiStream(response, altSse = true) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  let finishReason = 'stop';

  if (!altSse) {
    const arrStream = new ReadableStream({
      async start(controller) {
        controller.enqueue(encoder.encode('['));
        let first = true;
        const reader = response.body?.getReader();
        let buf = '';
        try {
          while (reader) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split('\n');
            buf = lines.pop() || '';
            for (const line of lines) {
              const parsed = compatParseOpenAISseLine(line);
              if (parsed.skip || parsed.done) continue;
              const c = parsed.chunk;
              if (c.usage) usage = c.usage;
              const ch = c.choices?.[0];
              if (!ch) continue;
              if (ch.finish_reason) finishReason = ch.finish_reason;
              const txt = ch.delta?.content;
              if (typeof txt === 'string' && txt.length) {
                const item = { candidates: [{ content: { role: 'model', parts: [{ text: txt }] }, index: 0 }] };
                controller.enqueue(encoder.encode((first ? '' : ',') + JSON.stringify(item)));
                first = false;
              }
            }
          }
        } finally {
          const finalItem = {
            candidates: [{ content: { role: 'model', parts: [{ text: '' }] }, finishReason: compatFinishToGemini(finishReason), index: 0 }],
            usageMetadata: { promptTokenCount: Number(usage.prompt_tokens || 0), candidatesTokenCount: Number(usage.completion_tokens || 0), totalTokenCount: Number(usage.total_tokens || 0) }
          };
          controller.enqueue(encoder.encode((first ? '' : ',') + JSON.stringify(finalItem) + ']'));
          controller.close();
        }
      }
    });
    return new Response(arrStream, { status: response.status, headers: compatCopyMetaHeaders(response, 'application/json; charset=utf-8') });
  }

  const sseStream = new ReadableStream({
    async start(controller) {
      const reader = response.body?.getReader();
      let buf = '';
      try {
        while (reader) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const parsed = compatParseOpenAISseLine(line);
            if (parsed.skip || parsed.done) continue;
            const c = parsed.chunk;
            if (c.usage) usage = c.usage;
            const ch = c.choices?.[0];
            if (!ch) continue;
            if (ch.finish_reason) finishReason = ch.finish_reason;
            const txt = ch.delta?.content;
            if (typeof txt === 'string' && txt.length) {
              const evt = { candidates: [{ content: { role: 'model', parts: [{ text: txt }] }, index: 0 }] };
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`));
            }
          }
        }
      } finally {
        const finalEvt = {
          candidates: [{ content: { role: 'model', parts: [{ text: '' }] }, finishReason: compatFinishToGemini(finishReason), index: 0 }],
          usageMetadata: { promptTokenCount: Number(usage.prompt_tokens || 0), candidatesTokenCount: Number(usage.completion_tokens || 0), totalTokenCount: Number(usage.total_tokens || 0) }
        };
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(finalEvt)}\n\n`));
        controller.close();
      }
    }
  });
  return new Response(sseStream, { status: response.status, headers: compatCopyMetaHeaders(response, 'text/event-stream; charset=utf-8') });
}

// ============================================================================
// 4. Ollama Native REST API (/api/version, /api/tags, /api/chat, /api/generate)
// ============================================================================

export function compatListOllamaTags(oaiModelsList = {}) {
  const data = Array.isArray(oaiModelsList?.data) ? oaiModelsList.data : [];
  const nowIso = new Date().toISOString();
  return {
    models: data.map(m => ({
      name: m.id,
      model: m.id,
      modified_at: nowIso,
      size: 0,
      digest: `sentient-${m.owned_by || 'auto'}`,
      details: {
        parent_model: '',
        format: 'api',
        family: m.owned_by || 'sentient',
        families: [m.owned_by || 'sentient'],
        parameter_size: 'cloud',
        quantization_level: m.tier || 'free'
      }
    }))
  };
}

export function compatOllamaToOpenAIRequest(body = {}, isGenerate = false) {
  const messages = [];
  if (isGenerate) {
    if (typeof body.system === 'string' && body.system.trim()) {
      messages.push({ role: 'system', content: body.system.trim() });
    }
    if (Array.isArray(body.images) && body.images.length) {
      const parts = [{ type: 'text', text: String(body.prompt ?? '') }];
      for (const img of body.images) {
        parts.push({ type: 'image_url', image_url: { url: String(img).startsWith('data:') ? img : `data:image/png;base64,${img}` } });
      }
      messages.push({ role: 'user', content: parts });
    } else {
      messages.push({ role: 'user', content: String(body.prompt ?? '') });
    }
  } else {
    for (const m of (Array.isArray(body.messages) ? body.messages : [])) {
      if (!m || typeof m !== 'object') continue;
      if (Array.isArray(m.images) && m.images.length) {
        const parts = [{ type: 'text', text: String(m.content ?? '') }];
        for (const img of m.images) {
          parts.push({ type: 'image_url', image_url: { url: String(img).startsWith('data:') ? img : `data:image/png;base64,${img}` } });
        }
        messages.push({ role: m.role || 'user', content: parts });
      } else {
        messages.push({
          role: m.role || 'user',
          content: m.content ?? '',
          ...(m.tool_calls ? { tool_calls: m.tool_calls } : {})
        });
      }
    }
  }

  const opts = body.options || {};
  const out = {
    model: String(body.model || 'auto'),
    messages,
    stream: body.stream !== false
  };
  if (opts.temperature !== undefined) out.temperature = opts.temperature;
  if (opts.top_p !== undefined) out.top_p = opts.top_p;
  if (opts.num_predict !== undefined && Number(opts.num_predict) > 0) out.max_tokens = Number(opts.num_predict);
  if (opts.stop !== undefined) out.stop = opts.stop;
  if (body.format === 'json') out.response_format = { type: 'json_object' };
  else if (body.format && typeof body.format === 'object') {
    out.response_format = { type: 'json_schema', json_schema: { name: 'ollama_schema', schema: body.format } };
  }
  if (Array.isArray(body.tools) && body.tools.length) out.tools = body.tools;
  return out;
}

export function compatOpenAIToOllamaJson(oai = {}, modelFallback = 'auto', isGenerate = false, startedAtMs = Date.now()) {
  const choice = oai?.choices?.[0] || {};
  const msg = choice.message || {};
  const usage = oai?.usage || {};
  const totalNs = Math.max(0, Date.now() - startedAtMs) * 1e6;
  const base = {
    model: oai?.model || modelFallback,
    created_at: new Date().toISOString(),
    done: true,
    done_reason: compatFinishToOllama(choice.finish_reason),
    total_duration: totalNs,
    load_duration: 0,
    prompt_eval_count: Number(usage.prompt_tokens || 0),
    prompt_eval_duration: 0,
    eval_count: Number(usage.completion_tokens || 0),
    eval_duration: totalNs
  };
  if (isGenerate) return { ...base, response: typeof msg.content === 'string' ? msg.content : '' };
  return {
    ...base,
    message: {
      role: 'assistant',
      content: typeof msg.content === 'string' ? msg.content : '',
      ...(Array.isArray(msg.tool_calls) && msg.tool_calls.length ? { tool_calls: msg.tool_calls } : {})
    }
  };
}

export function compatOpenAIStreamToOllamaStream(response, modelFallback = 'auto', isGenerate = false, startedAtMs = Date.now()) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let model = modelFallback;
  let finishReason = 'stop';
  let usage = { prompt_tokens: 0, completion_tokens: 0 };

  const stream = new ReadableStream({
    async start(controller) {
      const reader = response.body?.getReader();
      let buf = '';
      try {
        while (reader) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const parsed = compatParseOpenAISseLine(line);
            if (parsed.skip || parsed.done) continue;
            const c = parsed.chunk;
            if (c.model) model = c.model;
            if (c.usage) usage = c.usage;
            const ch = c.choices?.[0];
            if (!ch) continue;
            if (ch.finish_reason) finishReason = ch.finish_reason;
            const txt = ch.delta?.content;
            if (typeof txt === 'string' && txt.length) {
              const row = isGenerate
                ? { model, created_at: new Date().toISOString(), response: txt, done: false }
                : { model, created_at: new Date().toISOString(), message: { role: 'assistant', content: txt }, done: false };
              controller.enqueue(encoder.encode(JSON.stringify(row) + '\n'));
            }
          }
        }
      } finally {
        const totalNs = Math.max(0, Date.now() - startedAtMs) * 1e6;
        const doneRow = {
          model,
          created_at: new Date().toISOString(),
          ...(isGenerate ? { response: '' } : { message: { role: 'assistant', content: '' } }),
          done: true,
          done_reason: compatFinishToOllama(finishReason),
          total_duration: totalNs,
          load_duration: 0,
          prompt_eval_count: Number(usage.prompt_tokens || 0),
          prompt_eval_duration: 0,
          eval_count: Number(usage.completion_tokens || 0),
          eval_duration: totalNs
        };
        controller.enqueue(encoder.encode(JSON.stringify(doneRow) + '\n'));
        controller.close();
      }
    }
  });

  return new Response(stream, {
    status: response.status,
    headers: compatCopyMetaHeaders(response, 'application/x-ndjson; charset=utf-8')
  });
}
