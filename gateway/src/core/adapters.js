/**
 * Protocol adapters: OpenAI-compatible, Anthropic Messages and Google Gemini.
 * Internal canonical shape is OpenAI chat completions. No external deps.
 */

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

function textOf(content) {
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

function parseDataUrl(url) {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(String(url || ''));
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function mapOpenAIMessageContentToAnthropic(content) {
  if (!Array.isArray(content)) return content ?? '';
  const blocks = [];
  for (const part of content) {
    if (typeof part === 'string') blocks.push({ type: 'text', text: part });
    else if (part?.type === 'text') blocks.push({ type: 'text', text: part.text || '' });
    else if (part?.type === 'image_url') {
      const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
      const data = parseDataUrl(url);
      if (data) blocks.push({ type: 'image', source: { type: 'base64', media_type: data.mimeType, data: data.data } });
      else if (url) blocks.push({ type: 'image', source: { type: 'url', url } });
    }
  }
  return blocks;
}

function normalizeBlocksForMerge(content) {
  if (Array.isArray(content)) return content;
  if (content === undefined || content === null || content === '') return [];
  return [{ type: 'text', text: String(content) }];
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
  const systemParts = [];
  const messages = [];
  const toolNameById = new Map();
  for (const msg of body.messages || []) {
    if (!msg) continue;
    if (msg.role === 'system' || msg.role === 'developer') {
      systemParts.push(textOf(msg.content));
      continue;
    }
    if (msg.role === 'tool') {
      messages.push({
        role: 'user',
        content: [{
          type: 'tool_result',
          tool_use_id: msg.tool_call_id || 'tool_call',
          content: textOf(msg.content)
        }]
      });
      continue;
    }
    if (msg.role === 'assistant') {
      const blocks = [];
      const text = textOf(msg.content);
      if (text) blocks.push({ type: 'text', text });
      for (const call of msg.tool_calls || []) {
        const name = call.function?.name || call.name || 'tool';
        const id = call.id || `toolu_${Math.random().toString(36).slice(2)}`;
        if (id) toolNameById.set(id, name);
        let input = {};
        try { input = JSON.parse(call.function?.arguments || '{}'); } catch { input = {}; }
        blocks.push({ type: 'tool_use', id, name, input });
      }
      messages.push({ role: 'assistant', content: blocks.length ? blocks : '' });
      continue;
    }
    messages.push({
      role: 'user',
      content: mapOpenAIMessageContentToAnthropic(msg.content)
    });
  }

  // Anthropic requires alternating roles; merge adjacent same-role turns.
  const merged = [];
  for (const msg of messages) {
    const last = merged[merged.length - 1];
    if (last && last.role === msg.role) {
      last.content = [...normalizeBlocksForMerge(last.content), ...normalizeBlocksForMerge(msg.content)];
    } else {
      merged.push({ role: msg.role, content: msg.content });
    }
  }

  const out = {
    model,
    max_tokens: resolveMaxTokens(body, 1024),
    messages: merged.map(m => ({
      role: m.role,
      content: Array.isArray(m.content) && m.content.length === 1 && m.content[0].type === 'text'
        ? m.content[0].text
        : m.content
    }))
  };
  if (systemParts.filter(Boolean).length) out.system = systemParts.filter(Boolean).join('\n\n');
  if (body.temperature !== undefined && body.temperature !== null) out.temperature = body.temperature;
  if (body.top_p !== undefined && body.top_p !== null) out.top_p = body.top_p;
  if (Array.isArray(body.stop) && body.stop.length) out.stop_sequences = body.stop;
  else if (typeof body.stop === 'string' && body.stop) out.stop_sequences = [body.stop];
  if (body.stream) out.stream = true;
  if (Array.isArray(body.tools) && body.tools.length) {
    out.tools = body.tools.map(tool => {
      const fn = tool.function || tool;
      return {
        name: fn.name,
        description: fn.description || '',
        input_schema: fn.parameters || fn.input_schema || { type: 'object', properties: {} }
      };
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
  const messages = [];
  const system = textOf(body.system);
  if (system) messages.push({ role: 'system', content: system });
  for (const msg of body.messages || []) {
    if (!msg) continue;
    const role = msg.role === 'assistant' ? 'assistant' : 'user';
    if (typeof msg.content === 'string') {
      messages.push({ role, content: msg.content });
      continue;
    }
    const blocks = Array.isArray(msg.content) ? msg.content : [];
    if (role === 'assistant') {
      let text = '';
      const toolCalls = [];
      for (const block of blocks) {
        if (!block) continue;
        if (block.type === 'text') text += block.text || '';
        else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id || `call_${Math.random().toString(36).slice(2)}`,
            type: 'function',
            function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) }
          });
        }
      }
      const out = { role: 'assistant', content: text || (toolCalls.length ? null : '') };
      if (toolCalls.length) out.tool_calls = toolCalls;
      messages.push(out);
    } else {
      const parts = [];
      const toolResults = [];
      for (const block of blocks) {
        if (!block) continue;
        if (block.type === 'text') {
          parts.push({ type: 'text', text: block.text || '' });
        } else if (block.type === 'image') {
          const source = block.source || {};
          if (source.type === 'base64') {
            parts.push({ type: 'image_url', image_url: `data:${source.media_type || 'image/png'};base64,${source.data || ''}` });
          } else if (source.type === 'url' && source.url) {
            parts.push({ type: 'image_url', image_url: source.url });
          }
        } else if (block.type === 'tool_result') {
          toolResults.push({
            role: 'tool',
            tool_call_id: block.tool_use_id || 'tool_call',
            content: textOf(block.content)
          });
        }
      }
      for (const tr of toolResults) messages.push(tr);
      if (parts.some(p => p.type !== 'text') || parts.length > 1) {
        messages.push({ role: 'user', content: parts });
      } else if (parts.length === 1) {
        messages.push({ role: 'user', content: parts[0].text });
      }
    }
  }
  const out = {
    model: body.model,
    messages,
    max_tokens: resolveMaxTokens(body, 1024)
  };
  if (body.temperature !== undefined && body.temperature !== null) out.temperature = body.temperature;
  if (body.top_p !== undefined && body.top_p !== null) out.top_p = body.top_p;
  if (Array.isArray(body.stop_sequences) && body.stop_sequences.length) out.stop = body.stop_sequences;
  if (body.stream) out.stream = true;
  if (Array.isArray(body.tools) && body.tools.length) {
    out.tools = body.tools.map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description || '',
        parameters: tool.input_schema || { type: 'object', properties: {} }
      }
    }));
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
  const choice = oai.choices?.[0] || {};
  const msg = choice.message || {};
  const content = [];
  if (msg.content) content.push({ type: 'text', text: textOf(msg.content) });
  for (const call of msg.tool_calls || []) {
    let input = {};
    try { input = JSON.parse(call.function?.arguments || '{}'); } catch { input = {}; }
    content.push({
      type: 'tool_use',
      id: call.id || `toolu_${Math.random().toString(36).slice(2)}`,
      name: call.function?.name || 'tool',
      input
    });
  }
  if (!content.length) content.push({ type: 'text', text: '' });
  const usage = oai.usage || {};
  return {
    id: oai.id || `msg_${Math.random().toString(36).slice(2)}`,
    type: 'message',
    role: 'assistant',
    model: model || oai.model || '',
    content,
    stop_reason: mapFinishToAnthropic(choice.finish_reason),
    stop_sequence: null,
    usage: {
      input_tokens: usage.prompt_tokens || 0,
      output_tokens: usage.completion_tokens || 0
    }
  };
}

export function anthropicToOpenAIResponse(anth, model) {
  const blocks = Array.isArray(anth.content) ? anth.content : [];
  let text = '';
  const toolCalls = [];
  for (const block of blocks) {
    if (!block) continue;
    if (block.type === 'text') text += block.text || '';
    else if (block.type === 'tool_use') {
      toolCalls.push({
        id: block.id || `call_${Math.random().toString(36).slice(2)}`,
        type: 'function',
        function: { name: block.name || 'tool', arguments: JSON.stringify(block.input ?? {}) }
      });
    }
  }
  const message = { role: 'assistant', content: text || (toolCalls.length ? null : '') };
  if (toolCalls.length) message.tool_calls = toolCalls;
  const usage = anth.usage || {};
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
      prompt_tokens: usage.input_tokens || 0,
      completion_tokens: usage.output_tokens || 0,
      total_tokens: (usage.input_tokens || 0) + (usage.output_tokens || 0)
    }
  };
}

function geminiContentParts(content) {
  if (typeof content === 'string') return [{ text: content }];
  if (!Array.isArray(content)) return [{ text: textOf(content) }];
  const parts = [];
  for (const part of content) {
    if (typeof part === 'string') parts.push({ text: part });
    else if (part?.type === 'text') parts.push({ text: part.text || '' });
    else if (part?.type === 'image_url') {
      const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
      const data = parseDataUrl(url);
      if (data) parts.push({ inlineData: { mimeType: data.mimeType, data: data.data } });
      else if (url) parts.push({ fileData: { fileUri: url } });
    }
  }
  return parts.length ? parts : [{ text: '' }];
}

export function openAIToGeminiRequest(body, model) {
  const systemParts = [];
  const contents = [];
  const toolNames = new Map();
  for (const msg of body.messages || []) {
    if (!msg) continue;
    if (msg.role === 'system' || msg.role === 'developer') {
      systemParts.push(textOf(msg.content));
      continue;
    }
    if (msg.role === 'tool') {
      const name = msg.name || toolNames.get(msg.tool_call_id) || 'tool';
      contents.push({
        role: 'user',
        parts: [{
          functionResponse: {
            name,
            response: { result: textOf(msg.content) }
          }
        }]
      });
      continue;
    }
    if (msg.role === 'assistant') {
      const parts = [];
      const text = textOf(msg.content);
      if (text) parts.push({ text });
      for (const call of msg.tool_calls || []) {
        const name = call.function?.name || 'tool';
        if (call.id) toolNames.set(call.id, name);
        let args = {};
        try {
          const parsed = JSON.parse(call.function?.arguments || '{}');
          args = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch { args = {}; }
        parts.push({ functionCall: { name, args } });
      }
      contents.push({ role: 'model', parts: parts.length ? parts : [{ text: '' }] });
      continue;
    }
    contents.push({ role: 'user', parts: geminiContentParts(msg.content) });
  }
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
    generationConfig.responseJsonSchema = body.response_format.json_schema.schema;
  }
  const out = { contents, generationConfig };
  if (systemParts.filter(Boolean).length) {
    out.systemInstruction = { parts: [{ text: systemParts.filter(Boolean).join('\n\n') }] };
  }
  if (Array.isArray(body.tools) && body.tools.length) {
    out.tools = [{
      functionDeclarations: body.tools.map(tool => {
        const fn = tool.function || tool;
        return {
          name: fn.name,
          description: fn.description || '',
          // FunctionDeclaration.parameters only accepts the OpenAPI 3.03 Schema subset
          // (it rejects additionalProperties, exclusiveMinimum, $schema, etc.);
          // parametersJsonSchema is the documented field for full JSON Schema.
          parametersJsonSchema: fn.parameters || fn.input_schema || { type: 'object', properties: {} }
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
  const parts = candidate.content?.parts || [];
  let text = '';
  const toolCalls = [];
  for (const part of parts) {
    if (!part) continue;
    if (part.text) text += part.text;
    if (part.functionCall) {
      toolCalls.push({
        id: `call_${Math.random().toString(36).slice(2)}`,
        type: 'function',
        function: {
          name: part.functionCall.name || 'tool',
          arguments: JSON.stringify(part.functionCall.args || {})
        }
      });
    }
  }
  const message = { role: 'assistant', content: text || (toolCalls.length ? null : '') };
  if (toolCalls.length) message.tool_calls = toolCalls;
  const usageMeta = gem.usageMetadata || {};
  const promptTokens = usageMeta.promptTokenCount || 0;
  const completionTokens = usageMeta.candidatesTokenCount || 0;
  return {
    id: `chatcmpl-${Math.random().toString(36).slice(2)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: model || model2(gem),
    choices: [{
      index: 0,
      message,
      finish_reason: toolCalls.length ? 'tool_calls' : geminiFinishToOpenAI(candidate.finishReason)
    }],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: usageMeta.totalTokenCount || promptTokens + completionTokens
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
    let started = false;
    let finished = false;
    let outputTokens = 0;
    let nextBlockIndex = 0;
    let textBlockIndex = null;
    // Buffer streamed tool-call argument fragments so each Anthropic content
    // block is emitted start -> delta -> stop in documented sequence.
    const toolCalls = new Map();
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
    const finish = (out, stopReason) => {
      if (finished) return out;
      out = closeTextBlock(out);
      for (const call of [...toolCalls.values()].sort((a, b) => a.index - b.index)) {
        const blockIndex = nextBlockIndex++;
        out += sseFrame('content_block_start', {
          type: 'content_block_start',
          index: blockIndex,
          content_block: { type: 'tool_use', id: call.id, name: call.name || 'tool', input: {} }
        });
        if (call.arguments) {
          out += sseFrame('content_block_delta', {
            type: 'content_block_delta',
            index: blockIndex,
            delta: { type: 'input_json_delta', partial_json: call.arguments }
          });
        }
        out += sseFrame('content_block_stop', { type: 'content_block_stop', index: blockIndex });
      }
      out += sseFrame('message_delta', {
        type: 'message_delta',
        delta: { stop_reason: stopReason, stop_sequence: null },
        usage: { output_tokens: outputTokens }
      });
      out += sseFrame('message_stop', { type: 'message_stop' });
      finished = true;
      return out;
    };
    return {
      handle(block) {
        const { data } = extractSseBlock(block);
        if (!data || data === '[DONE]') return '';
        let json;
        try { json = JSON.parse(data); } catch { return ''; }
        let out = start();
        const choice = json.choices?.[0];
        const delta = choice?.delta || {};
        if (json.usage?.completion_tokens) outputTokens = json.usage.completion_tokens;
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
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            if (!tc || typeof tc !== 'object') continue;
            const index = Number.isInteger(tc.index) ? tc.index : 0;
            const call = toolCalls.get(index) || {
              index,
              id: tc.id || `toolu_${Math.random().toString(36).slice(2, 10)}`,
              name: '',
              arguments: ''
            };
            if (tc.id) call.id = tc.id;
            if (tc.function?.name) call.name = tc.function.name;
            if (typeof tc.function?.arguments === 'string') call.arguments += tc.function.arguments;
            toolCalls.set(index, call);
          }
        }
        if (choice?.finish_reason) {
          const stopReason = toolCalls.size > 0 && choice.finish_reason !== 'length'
            ? 'tool_use'
            : mapFinishToAnthropic(choice.finish_reason);
          out = finish(out, stopReason);
        }
        return out;
      },
      end() {
        if (finished) return '';
        let out = start();
        return finish(out, toolCalls.size > 0 ? 'tool_use' : 'end_turn');
      }
    };
  });
}

export function anthropicStreamToOpenAIStream(response, model) {
  return transformSseResponse(response, () => {
    const id = `chatcmpl-${Math.random().toString(36).slice(2)}`;
    const created = Math.floor(Date.now() / 1000);
    let sentRole = false;
    let finished = false;
    let finishReason = 'stop';
    let inputTokens = 0;
    let outputTokens = 0;
    let sawToolCalls = false;
    let nextToolIndex = 0;
    const toolIndexByBlock = new Map();
    const chunk = (delta, finish = null, usage = undefined) => sseFrame('', {
      id,
      object: 'chat.completion.chunk',
      created,
      model: model || '',
      choices: [{ index: 0, delta, finish_reason: finish }],
      ...(usage ? { usage } : {})
    });
    const finalReason = () => (sawToolCalls && finishReason === 'stop' ? 'tool_calls' : finishReason);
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
            toolIndexByBlock.set(json.index ?? 0, index);
            sawToolCalls = true;
            out += chunk({
              tool_calls: [{
                index,
                id: contentBlock.id || `call_${index}`,
                type: 'function',
                function: { name: contentBlock.name || 'tool', arguments: '' }
              }]
            });
          }
        } else if (type === 'content_block_delta') {
          const delta = json.delta || {};
          if (delta.type === 'text_delta' && delta.text) out += chunk({ content: delta.text });
          else if (delta.type === 'input_json_delta' && delta.partial_json) {
            const index = toolIndexByBlock.get(json.index ?? 0);
            if (index !== undefined) {
              out += chunk({ tool_calls: [{ index, function: { arguments: delta.partial_json } }] });
            }
          }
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
        const text = parts.map(p => p?.text || '').join('');
        if (text) delta.content = text;
        const toolCalls = [];
        for (const part of parts) {
          if (!part?.functionCall) continue;
          sawToolCalls = true;
          let args = part.functionCall.args;
          if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
          toolCalls.push({
            index: nextToolIndex++,
            id: `call_${Math.random().toString(36).slice(2, 10)}`,
            type: 'function',
            function: { name: part.functionCall.name || 'tool', arguments: JSON.stringify(args) }
          });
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
  const payload = { ...body, model: modelId, stream: !!stream };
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
