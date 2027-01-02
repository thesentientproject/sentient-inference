/**
 * Protocol adapters: OpenAI-compatible, Anthropic Messages and Google Gemini.
 * Uses CanonicalMessage IR (`./canonical.js`) for lossless same-family preservation,
 * safe cross-family signature stripping, deterministic tool IDs, and stream buffering.
 * Zero external deps.
 */
import {
  ANTHROPIC_MAX_STRICT_TOOLS,
  StreamingToolDeltaBuffer,
  anthropicToCanonicalMessages,
  canonicalResponseFromAnthropic,
  canonicalResponseFromGemini,
  canonicalResponseFromOpenAI,
  canonicalTextOf,
  canonicalToAnthropicMessages,
  canonicalToGeminiContents,
  canonicalToOpenAIMessages,
  createToolCallIdMap,
  downgradeStrictSchema,
  isCompleteToolArgsJson,
  normalizeToolCallId,
  openAIToCanonicalMessages
} from './canonical.js';

function trimSlash(url) {
  return String(url || '').replace(/\/+$/, '');
}

export function authHeadersForProvider(provider, secret) {
  const headers = { 'Content-Type': 'application/json', ...(provider.headers || {}) };
  if (provider.protocol === 'anthropic') {
    headers['anthropic-version'] = headers['anthropic-version'] || '2023-06-01';
    if (secret) headers['x-api-key'] = secret;
  } else if (provider.protocol === 'gemini') {
    if (secret) headers['x-goog-api-key'] = secret;
  } else if (secret) {
    headers.Authorization = `Bearer ${secret}`;
  }
  return headers;
}

function resolveMaxTokens(body, fallback = undefined) {
  const raw = body?.max_tokens ?? body?.max_completion_tokens ?? body?.max_output_tokens;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : fallback;
}

function hasToolChoiceNone(choice) {
  return choice === 'none' || (choice && typeof choice === 'object' && choice.type === 'none');
}

export function openAIToAnthropicRequest(body, model) {
  const idMap = createToolCallIdMap();
  const sourceMessages = Array.isArray(body?._canonicalMessages)
    ? body._canonicalMessages
    : (body?.messages || []);
  const canonical = openAIToCanonicalMessages(sourceMessages, { idMap });
  const { system, messages } = canonicalToAnthropicMessages(canonical, { idMap });

  const out = {
    model,
    max_tokens: resolveMaxTokens(body, 1024),
    messages
  };
  if (system) out.system = system;
  if (body.temperature !== undefined && body.temperature !== null) out.temperature = body.temperature;
  if (body.top_p !== undefined && body.top_p !== null) out.top_p = body.top_p;
  if (Array.isArray(body.stop) && body.stop.length) out.stop_sequences = body.stop;
  else if (typeof body.stop === 'string' && body.stop) out.stop_sequences = [body.stop];
  if (body.stream) out.stream = true;

  if (body._canonicalOptions?.thinking) out.thinking = body._canonicalOptions.thinking;
  else if (body.thinking) out.thinking = body.thinking;

  if (body._canonicalOptions?.output_config) out.output_config = body._canonicalOptions.output_config;
  else if (body.output_config) out.output_config = body.output_config;

  if (body.response_format?.type === 'json_schema' && body.response_format.json_schema?.schema) {
    const schemaRes = downgradeStrictSchema(body.response_format.json_schema.schema, 'anthropic', { strict: true });
    out.output_config = {
      ...(out.output_config || {}),
      format: { type: 'json_schema', schema: schemaRes.schema }
    };
  }

  if (Array.isArray(body.tools) && body.tools.length) {
    let strictCount = 0;
    out.tools = body.tools.map(tool => {
      const fn = tool.function || tool;
      const wantsStrict = Boolean(fn.strict || tool.strict) && strictCount < ANTHROPIC_MAX_STRICT_TOOLS;
      const rawSchema = fn.parameters || fn.input_schema || { type: 'object', properties: {} };
      const schemaRes = downgradeStrictSchema(rawSchema, 'anthropic', { strict: wantsStrict });
      const mapped = {
        name: fn.name,
        description: fn.description || '',
        input_schema: schemaRes.schema
      };
      if (wantsStrict && schemaRes.strict) {
        mapped.strict = true;
        strictCount++;
      }
      return mapped;
    });
  }

  if (body.tool_choice !== undefined && body.tool_choice !== null) {
    if (hasToolChoiceNone(body.tool_choice)) out.tool_choice = { type: 'none' };
    else if (body.tool_choice === 'auto') out.tool_choice = { type: 'auto' };
    else if (body.tool_choice === 'required') out.tool_choice = { type: 'any' };
    else if (typeof body.tool_choice === 'object' && body.tool_choice.function?.name) {
      out.tool_choice = { type: 'tool', name: body.tool_choice.function.name };
    }
  }
  return out;
}

export function anthropicToOpenAIRequest(body) {
  const idMap = createToolCallIdMap();
  const canonical = anthropicToCanonicalMessages(body.messages || [], body.system, { idMap });
  const messages = canonicalToOpenAIMessages(canonical, { idMap });

  const out = {
    model: body.model,
    messages,
    max_tokens: resolveMaxTokens(body, 1024)
  };

  const hasAnthropicThinking = canonical.some(m =>
    m.parts.some(p => p.type === 'reasoning' && p.originProvider === 'anthropic')
  );
  if (hasAnthropicThinking) {
    out._canonicalMessages = canonical;
  }
  if (body.thinking || body.output_config) {
    out._canonicalOptions = {
      ...(body.thinking ? { thinking: body.thinking } : {}),
      ...(body.output_config ? { output_config: body.output_config } : {})
    };
  }

  if (body.temperature !== undefined && body.temperature !== null) out.temperature = body.temperature;
  if (body.top_p !== undefined && body.top_p !== null) out.top_p = body.top_p;
  if (Array.isArray(body.stop_sequences) && body.stop_sequences.length) out.stop = body.stop_sequences;
  if (body.stream) out.stream = true;
  if (Array.isArray(body.tools) && body.tools.length) {
    out.tools = body.tools.map(tool => {
      const wantsStrict = Boolean(tool.strict);
      const rawSchema = tool.input_schema || { type: 'object', properties: {} };
      const schemaRes = wantsStrict
        ? downgradeStrictSchema(rawSchema, 'openai', { strict: true })
        : { schema: rawSchema, strict: false };
      const fn = {
        name: tool.name,
        description: tool.description || '',
        parameters: schemaRes.schema
      };
      if (wantsStrict && schemaRes.strict) fn.strict = true;
      return { type: 'function', function: fn };
    });
  }
  if (body.tool_choice) {
    if (hasToolChoiceNone(body.tool_choice)) out.tool_choice = 'none';
    else if (body.tool_choice.type === 'auto') out.tool_choice = 'auto';
    else if (body.tool_choice.type === 'any') out.tool_choice = 'required';
    else if (body.tool_choice.type === 'tool' && body.tool_choice.name) {
      out.tool_choice = { type: 'function', function: { name: body.tool_choice.name } };
    }
  }
  return out;
}

function mapFinishToAnthropic(reason) {
  if (reason === 'length') return 'max_tokens';
  if (reason === 'tool_calls' || reason === 'function_call') return 'tool_use';
  return 'end_turn';
}

function mapFinishFromAnthropic(reason) {
  if (reason === 'max_tokens') return 'length';
  if (reason === 'tool_use') return 'tool_calls';
  return 'stop';
}

export function openAIToAnthropicResponse(oai, model) {
  const canon = canonicalResponseFromOpenAI(oai, model);
  const parts = canon.message.parts || [];
  const content = [];
  for (const part of parts) {
    if (part.type === 'reasoning' && part.originProvider === 'anthropic') {
      if (part.redacted && part.data) {
        content.push({ type: 'redacted_thinking', data: part.data });
      } else if (part.signature) {
        content.push({ type: 'thinking', thinking: part.text || '', signature: part.signature });
      }
    } else if (part.type === 'text' && part.text) {
      content.push({ type: 'text', text: part.text });
    } else if (part.type === 'tool_call') {
      let input = {};
      try { input = JSON.parse(part.argsJson || '{}'); } catch { input = {}; }
      content.push({
        type: 'tool_use',
        id: part.callId || normalizeToolCallId(part.originalId),
        name: part.name || 'tool',
        input
      });
    }
  }
  if (!content.length) content.push({ type: 'text', text: '' });
  return {
    id: oai.id || `msg_${Math.random().toString(36).slice(2)}`,
    type: 'message',
    role: 'assistant',
    model: model || oai.model || '',
    content,
    stop_reason: mapFinishToAnthropic(canon.finishReason),
    stop_sequence: null,
    usage: {
      input_tokens: canon.usage.promptTokens || 0,
      output_tokens: canon.usage.completionTokens || 0
    }
  };
}

export function anthropicToOpenAIResponse(anth, model) {
  const canon = canonicalResponseFromAnthropic(anth, model);
  const messages = canonicalToOpenAIMessages([canon.message], {
    preserveAnthropicMetadata: true
  });
  const message = messages[0] || { role: 'assistant', content: '' };
  return {
    id: anth.id || `chatcmpl-${Math.random().toString(36).slice(2)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: model || anth.model || '',
    choices: [{
      index: 0,
      message,
      finish_reason: mapFinishFromAnthropic(anth.stop_reason)
    }],
    usage: {
      prompt_tokens: canon.usage.promptTokens || 0,
      completion_tokens: canon.usage.completionTokens || 0,
      total_tokens: canon.usage.totalTokens || 0
    }
  };
}

export function openAIToGeminiRequest(body, model) {
  const idMap = createToolCallIdMap();
  const sourceMessages = Array.isArray(body?._canonicalMessages)
    ? body._canonicalMessages
    : (body?.messages || []);
  const canonical = openAIToCanonicalMessages(sourceMessages, { idMap });
  const { systemInstruction, contents } = canonicalToGeminiContents(canonical, { idMap, model });

  const generationConfig = { maxOutputTokens: resolveMaxTokens(body, 1024) };
  if (body.temperature !== undefined && body.temperature !== null) generationConfig.temperature = body.temperature;
  if (body.top_p !== undefined && body.top_p !== null) generationConfig.topP = body.top_p;
  if (body.top_k !== undefined && body.top_k !== null) generationConfig.topK = body.top_k;
  if (body.seed !== undefined && body.seed !== null) generationConfig.seed = body.seed;
  if (body.presence_penalty !== undefined && body.presence_penalty !== null) generationConfig.presencePenalty = body.presence_penalty;
  if (body.frequency_penalty !== undefined && body.frequency_penalty !== null) generationConfig.frequencyPenalty = body.frequency_penalty;
  if (Array.isArray(body.stop) && body.stop.length) generationConfig.stopSequences = body.stop;
  else if (typeof body.stop === 'string' && body.stop) generationConfig.stopSequences = [body.stop];
  if (body.response_format?.type === 'json_object') {
    generationConfig.responseMimeType = 'application/json';
  } else if (body.response_format?.type === 'json_schema' && body.response_format.json_schema?.schema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseJsonSchema = downgradeStrictSchema(
      body.response_format.json_schema.schema,
      'gemini'
    ).schema;
  }

  const out = { contents, generationConfig };
  if (systemInstruction) out.systemInstruction = systemInstruction;
  if (Array.isArray(body.tools) && body.tools.length) {
    out.tools = [{
      functionDeclarations: body.tools.map(tool => {
        const fn = tool.function || tool;
        const rawSchema = fn.parameters || fn.input_schema || { type: 'object', properties: {} };
        return {
          name: fn.name,
          description: fn.description || '',
          // FunctionDeclaration.parameters only accepts the OpenAPI 3.03 Schema subset;
          // parametersJsonSchema is the documented field for full JSON Schema.
          parametersJsonSchema: downgradeStrictSchema(rawSchema, 'gemini').schema
        };
      })
    }];
    if (body.tool_choice !== undefined && body.tool_choice !== null) {
      out.toolConfig = { functionCallingConfig: geminiFunctionCallingConfig(body.tool_choice) };
    }
  }
  return out;
}

function geminiFunctionCallingConfig(choice) {
  if (hasToolChoiceNone(choice)) return { mode: 'NONE' };
  if (choice === 'required' || choice === 'any' || choice?.type === 'any') return { mode: 'ANY' };
  if (choice && typeof choice === 'object') {
    const name = choice.function?.name || choice.name;
    if (name) return { mode: 'ANY', allowedFunctionNames: [name] };
  }
  return { mode: 'AUTO' };
}

const GEMINI_FILTER_REASONS = new Set([
  'SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY'
]);

function geminiFinishToOpenAI(reason) {
  if (reason === 'MAX_TOKENS') return 'length';
  if (GEMINI_FILTER_REASONS.has(String(reason || ''))) return 'content_filter';
  return 'stop';
}

export function geminiToOpenAIResponse(gem, model) {
  const candidate = gem.candidates?.[0] || {};
  const canon = canonicalResponseFromGemini(gem, model);
  const messages = canonicalToOpenAIMessages([canon.message], {
    preserveGeminiMetadata: true
  });
  const message = messages[0] || { role: 'assistant', content: '' };

  // Preserve thought_signature on message-level reasoning if Gemini attached it to text/thought without tool calls
  const reasoningSig = canon.message.parts.find(
    p => p.type === 'reasoning' && p.originProvider === 'gemini' && p.signature
  )?.signature;
  if (reasoningSig && !(message.tool_calls || []).some(tc => tc.extra_content?.google?.thought_signature)) {
    message.extra_content = { google: { thought_signature: reasoningSig } };
  }

  const hasToolCalls = Array.isArray(message.tool_calls) && message.tool_calls.length > 0;
  return {
    id: `chatcmpl-${Math.random().toString(36).slice(2)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: model || model2(gem),
    choices: [{
      index: 0,
      message,
      finish_reason: hasToolCalls ? 'tool_calls' : geminiFinishToOpenAI(candidate.finishReason)
    }],
    usage: {
      prompt_tokens: canon.usage.promptTokens || 0,
      completion_tokens: canon.usage.completionTokens || 0,
      total_tokens: canon.usage.totalTokens || 0
    }
  };
}

function model2(gem) {
  return gem.modelVersion || gem.model || '';
}

function extractSseBlock(block) {
  let event = '';
  const dataLines = [];
  for (const line of String(block).split(/\r?\n/)) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  return { event, data: dataLines.join('\n') };
}

function sseFrame(event, data) {
  const payload = typeof data === 'string' ? data : JSON.stringify(data);
  return `${event ? `event: ${event}\n` : ''}data: ${payload}\n\n`;
}

function transformSseResponse(response, createHandler) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = '';
  return new Response(new ReadableStream({
    async start(controller) {
      const reader = response.body.getReader();
      const handler = createHandler();
      const emit = text => {
        if (text) controller.enqueue(encoder.encode(text));
      };
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            emit(handler.handle(block));
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) emit(handler.handle(buffer));
        emit(handler.end());
      } catch (err) {
        try { controller.error(err); } catch {}
        return;
      }
      try { controller.close(); } catch {}
    }
  }), {
    status: response.status,
    statusText: response.statusText,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    }
  });
}

export function openAIStreamToAnthropicStream(response, model) {
  return transformSseResponse(response, () => {
    const id = `msg_${Math.random().toString(36).slice(2)}`;
    const deltaBuffer = new StreamingToolDeltaBuffer('openai');
    let started = false;
    let finished = false;
    let nextBlockIndex = 0;
    let textBlockIndex = null;

    const start = () => {
      if (started) return '';
      started = true;
      return sseFrame('message_start', {
        type: 'message_start',
        message: {
          id,
          type: 'message',
          role: 'assistant',
          model: model || '',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 0, output_tokens: 0 }
        }
      });
    };
    const closeTextBlock = out => {
      if (textBlockIndex === null) return out;
      out += sseFrame('content_block_stop', { type: 'content_block_stop', index: textBlockIndex });
      textBlockIndex = null;
      return out;
    };
    const finish = (out, stopReason, { aborted = false } = {}) => {
      if (finished) return out;
      out = closeTextBlock(out);
      const finalized = deltaBuffer.finalize({ aborted });
      for (const call of finalized.completeToolCalls) {
        const blockIndex = nextBlockIndex++;
        out += sseFrame('content_block_start', {
          type: 'content_block_start',
          index: blockIndex,
          content_block: { type: 'tool_use', id: call.callId, name: call.name || 'tool', input: {} }
        });
        if (call.argsJson) {
          out += sseFrame('content_block_delta', {
            type: 'content_block_delta',
            index: blockIndex,
            delta: { type: 'input_json_delta', partial_json: call.argsJson }
          });
        }
        out += sseFrame('content_block_stop', { type: 'content_block_stop', index: blockIndex });
      }
      const effectiveStopReason = finalized.completeToolCalls.length === 0 && stopReason === 'tool_use'
        ? 'end_turn'
        : stopReason;
      out += sseFrame('message_delta', {
        type: 'message_delta',
        delta: { stop_reason: effectiveStopReason, stop_sequence: null },
        usage: { output_tokens: finalized.usage.completionTokens || 0 }
      });
      out += sseFrame('message_stop', { type: 'message_stop' });
      finished = true;
      return out;
    };
    return {
      handle(block) {
        const { data } = extractSseBlock(block);
        if (!data) return '';
        if (data === '[DONE]') {
          deltaBuffer.markDone();
          return '';
        }
        let json;
        try { json = JSON.parse(data); } catch { return ''; }
        let out = start();
        deltaBuffer.pushOpenAIChunk(json);
        const choice = json.choices?.[0];
        const delta = choice?.delta || {};
        if (delta.content !== undefined && delta.content !== null) {
          if (textBlockIndex === null) {
            textBlockIndex = nextBlockIndex++;
            out += sseFrame('content_block_start', {
              type: 'content_block_start',
              index: textBlockIndex,
              content_block: { type: 'text', text: '' }
            });
          }
          out += sseFrame('content_block_delta', {
            type: 'content_block_delta',
            index: textBlockIndex,
            delta: { type: 'text_delta', text: String(delta.content) }
          });
        }
        if (choice?.finish_reason) {
          const stopReason = deltaBuffer.toolCalls.size > 0 && choice.finish_reason !== 'length'
            ? 'tool_use'
            : mapFinishToAnthropic(choice.finish_reason);
          out = finish(out, stopReason, { aborted: false });
        }
        return out;
      },
      end() {
        if (finished) return '';
        let out = start();
        const aborted = !deltaBuffer.sawDone && !deltaBuffer.finishReason;
        const stopReason = !aborted && deltaBuffer.toolCalls.size > 0 ? 'tool_use' : 'end_turn';
        return finish(out, stopReason, { aborted });
      }
    };
  });
}

export function anthropicStreamToOpenAIStream(response, model) {
  return transformSseResponse(response, () => {
    const id = `chatcmpl-${Math.random().toString(36).slice(2)}`;
    const created = Math.floor(Date.now() / 1000);
    const idMap = createToolCallIdMap();
    let sentRole = false;
    let finished = false;
    let finishReason = 'stop';
    let inputTokens = 0;
    let outputTokens = 0;
    let sawToolCalls = false;
    let nextToolIndex = 0;
    const toolBlocks = new Map();
    const chunk = (delta, finish = null, usage = undefined) => sseFrame('', {
      id,
      object: 'chat.completion.chunk',
      created,
      model: model || '',
      choices: [{ index: 0, delta, finish_reason: finish }],
      ...(usage ? { usage } : {})
    });
    const finalReason = () => {
      if (!sawToolCalls) return finishReason;
      const allValidAndClosed = [...toolBlocks.values()].every(
        tb => tb.stopped && isCompleteToolArgsJson(tb.argsBuffer)
      );
      if (!allValidAndClosed) return 'stop';
      return finishReason === 'stop' ? 'tool_calls' : finishReason;
    };
    return {
      handle(block) {
        const { event, data } = extractSseBlock(block);
        if (!data || data === '[DONE]') return '';
        let json;
        try { json = JSON.parse(data); } catch { return ''; }
        const type = event || json.type || '';
        let out = '';
        if (type === 'message_start') {
          const msg = json.message || {};
          inputTokens = msg.usage?.input_tokens || 0;
          outputTokens = msg.usage?.output_tokens || 0;
          if (!sentRole) {
            sentRole = true;
            out += chunk({ role: 'assistant' });
          }
        } else if (type === 'content_block_start') {
          const contentBlock = json.content_block || {};
          if (contentBlock.type === 'tool_use') {
            const index = nextToolIndex++;
            const callId = idMap.toCanonical(contentBlock.id, `anth_sse:${index}`);
            toolBlocks.set(json.index ?? 0, {
              index,
              callId,
              argsBuffer: '',
              stopped: false
            });
            sawToolCalls = true;
            out += chunk({
              tool_calls: [{
                index,
                id: callId,
                type: 'function',
                function: { name: contentBlock.name || 'tool', arguments: '' }
              }]
            });
          }
        } else if (type === 'content_block_delta') {
          const delta = json.delta || {};
          if (delta.type === 'text_delta' && delta.text) out += chunk({ content: delta.text });
          else if (delta.type === 'input_json_delta' && delta.partial_json) {
            const tb = toolBlocks.get(json.index ?? 0);
            if (tb) {
              tb.argsBuffer += delta.partial_json;
              out += chunk({ tool_calls: [{ index: tb.index, function: { arguments: delta.partial_json } }] });
            }
          }
        } else if (type === 'content_block_stop') {
          const tb = toolBlocks.get(json.index ?? 0);
          if (tb) tb.stopped = true;
        } else if (type === 'message_delta') {
          finishReason = mapFinishFromAnthropic(json.delta?.stop_reason);
          outputTokens = json.usage?.output_tokens ?? outputTokens;
        } else if (type === 'message_stop') {
          if (!sentRole) { sentRole = true; out += chunk({ role: 'assistant' }); }
          const reason = finalReason();
          out += chunk({}, reason, {
            prompt_tokens: inputTokens,
            completion_tokens: outputTokens,
            total_tokens: inputTokens + outputTokens
          });
          out += 'data: [DONE]\n\n';
          finished = true;
        }
        return out;
      },
      end() {
        if (finished) return '';
        finished = true;
        let out = '';
        if (!sentRole) out += chunk({ role: 'assistant' });
        out += chunk({}, finalReason(), {
          prompt_tokens: inputTokens,
          completion_tokens: outputTokens,
          total_tokens: inputTokens + outputTokens
        });
        out += 'data: [DONE]\n\n';
        return out;
      }
    };
  });
}

export function geminiStreamToOpenAIStream(response, model) {
  return transformSseResponse(response, () => {
    const id = `chatcmpl-${Math.random().toString(36).slice(2)}`;
    const created = Math.floor(Date.now() / 1000);
    const idMap = createToolCallIdMap();
    let sentRole = false;
    let finished = false;
    let finishReason = 'stop';
    let promptTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;
    let sawToolCalls = false;
    let nextToolIndex = 0;
    const chunk = (delta, finish = null, usage = undefined) => sseFrame('', {
      id,
      object: 'chat.completion.chunk',
      created,
      model: model || '',
      choices: [{ index: 0, delta, finish_reason: finish }],
      ...(usage ? { usage } : {})
    });
    const finalReason = () => (sawToolCalls ? 'tool_calls' : finishReason);
    return {
      handle(block) {
        const { data } = extractSseBlock(block);
        if (!data || data === '[DONE]') return '';
        let json;
        try { json = JSON.parse(data); } catch { return ''; }
        const candidate = json.candidates?.[0] || {};
        const parts = candidate.content?.parts || [];
        const usage = json.usageMetadata || {};
        if (usage.promptTokenCount) promptTokens = usage.promptTokenCount;
        if (usage.candidatesTokenCount) completionTokens = usage.candidatesTokenCount;
        if (usage.totalTokenCount) totalTokens = usage.totalTokenCount;
        let out = '';
        if (!sentRole) {
          sentRole = true;
          out += chunk({ role: 'assistant' });
        }
        const delta = {};
        const text = parts.filter(p => p && !p.thought && p.text).map(p => p.text).join('');
        if (text) delta.content = text;
        const toolCalls = [];
        for (const part of parts) {
          if (!part?.functionCall) continue;
          sawToolCalls = true;
          const idx = nextToolIndex++;
          const name = part.functionCall.name || 'tool';
          const callId = idMap.toCanonical(part.functionCall.id, `gem_sse:${idx}:${name}`);
          let args = part.functionCall.args;
          if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
          const tc = {
            index: idx,
            id: callId,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) }
          };
          if (part.thoughtSignature) {
            tc.extra_content = { google: { thought_signature: part.thoughtSignature } };
          }
          toolCalls.push(tc);
        }
        if (toolCalls.length) delta.tool_calls = toolCalls;
        if (Object.keys(delta).length) out += chunk(delta);
        if (candidate.finishReason) {
          finishReason = sawToolCalls ? 'tool_calls' : geminiFinishToOpenAI(candidate.finishReason);
          const finalUsage = (promptTokens || completionTokens)
            ? {
                prompt_tokens: promptTokens,
                completion_tokens: completionTokens,
                total_tokens: totalTokens || promptTokens + completionTokens
              }
            : undefined;
          out += chunk({}, finishReason, finalUsage);
          out += 'data: [DONE]\n\n';
          finished = true;
        }
        return out;
      },
      end() {
        if (finished) return '';
        finished = true;
        let out = '';
        if (!sentRole) out += chunk({ role: 'assistant' });
        out += chunk({}, finalReason());
        out += 'data: [DONE]\n\n';
        return out;
      }
    };
  });
}

function sanitizeOpenAIRequestPayload(body, modelId, stream) {
  const idMap = createToolCallIdMap();
  const sourceMessages = Array.isArray(body?._canonicalMessages)
    ? body._canonicalMessages
    : (body?.messages || []);
  const canonical = openAIToCanonicalMessages(sourceMessages, { idMap });
  const cleanMessages = canonicalToOpenAIMessages(canonical, { idMap, preserveSameFamily: true });

  const payload = { ...body, model: modelId, stream: !!stream, messages: cleanMessages };
  delete payload._canonicalMessages;
  delete payload._canonicalOptions;

  // Reasoning-heavy models (e.g. Nemotron 3.5, DeepSeek R1, QwQ) spend 100+ tokens on
  // hidden reasoning before emitting content; enforce a 512-token floor when a caller
  // sends a tight cap so they don't return empty content:null with finish_reason:"length".
  const isReasoningModel = /(?:nemotron-3\.5|qwen3\.8|flint-v1\.1|deepseek-r1|\bqwq\b|\bo[134](?:-|\b)|reasoning|thinking)/i.test(String(modelId || ''));
  if (isReasoningModel) {
    if (typeof payload.max_tokens === 'number' && payload.max_tokens > 0 && payload.max_tokens < 512) {
      payload.max_tokens = 512;
    }
    if (typeof payload.max_completion_tokens === 'number' && payload.max_completion_tokens > 0 && payload.max_completion_tokens < 512) {
      payload.max_completion_tokens = 512;
    }
  }

  if (Array.isArray(body?.tools) && body.tools.length) {
    payload.tools = body.tools.map(tool => {
      const fn = tool?.function || tool;
      if (!fn || typeof fn !== 'object') return tool;
      const wantsStrict = Boolean(fn.strict);
      const rawSchema = fn.parameters;
      if (!rawSchema) return tool;
      const schemaRes = wantsStrict
        ? downgradeStrictSchema(rawSchema, 'openai', { strict: true })
        : { schema: rawSchema, strict: false };
      const nextFn = { ...fn, parameters: schemaRes.schema };
      if (wantsStrict && !schemaRes.strict) {
        delete nextFn.strict;
      }
      return tool.function ? { ...tool, function: nextFn } : nextFn;
    });
  }

  if (body?.response_format?.type === 'json_schema' && body.response_format.json_schema?.schema) {
    const js = body.response_format.json_schema;
    const wantsStrict = Boolean(js.strict);
    const schemaRes = wantsStrict
      ? downgradeStrictSchema(js.schema, 'openai', { strict: true })
      : { schema: js.schema, strict: false };
    payload.response_format = {
      ...body.response_format,
      json_schema: {
        ...js,
        schema: schemaRes.schema,
        ...(wantsStrict ? { strict: schemaRes.strict } : {})
      }
    };
  }

  return payload;
}

export function buildProviderRequest(provider, key, { body, modelId, stream }) {
  const base = trimSlash(provider.baseUrl);
  const headers = authHeadersForProvider(provider, key?.secret || null);
  if (provider.protocol === 'anthropic') {
    const payload = openAIToAnthropicRequest({ ...body, model: modelId, stream: !!stream }, modelId);
    return {
      url: `${base}/messages`,
      headers,
      payload
    };
  }
  if (provider.protocol === 'gemini') {
    const payload = openAIToGeminiRequest({ ...body, model: modelId, stream: !!stream }, modelId);
    const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    return {
      url: `${base}/models/${encodeURIComponent(modelId)}:${action}`,
      headers,
      payload
    };
  }
  const payload = sanitizeOpenAIRequestPayload(body, modelId, stream);
  // Cohere's OpenAI-compatibility layer rejects stream_options on strict validation.
  if (provider.id === 'cohere') delete payload.stream_options;
  // Groq documents 400 errors for logprobs, logit_bias, top_logprobs, and n != 1.
  if (provider.id === 'groq') {
    delete payload.logprobs;
    delete payload.logit_bias;
    delete payload.top_logprobs;
    if (payload.n !== undefined && payload.n !== 1) payload.n = 1;
  }
  return {
    url: `${base}/chat/completions`,
    headers,
    payload
  };
}

export async function parseProviderJsonResponse(provider, response, modelId) {
  let json = null;
  try { json = await response.json(); } catch {}
  if (provider.protocol === 'anthropic') return anthropicToOpenAIResponse(json || {}, modelId);
  if (provider.protocol === 'gemini') return geminiToOpenAIResponse(json || {}, modelId);
  return json;
}

export function transformProviderStream(provider, response, modelId) {
  if (provider.protocol === 'anthropic') return anthropicStreamToOpenAIStream(response, modelId);
  if (provider.protocol === 'gemini') return geminiStreamToOpenAIStream(response, modelId);
  return response;
}
