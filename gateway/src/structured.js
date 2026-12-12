import { routeChatCompletion, computeRouteDeadlineAt } from './router.js';

export function extractJsonString(rawText) {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fence ? fence[1].trim() : trimmed;

  try {
    return { parsed: JSON.parse(candidate), rawJson: candidate };
  } catch {}

  // Attempt substring extraction from first { or [ to matching last } or ]
  const firstObj = candidate.indexOf('{');
  const firstArr = candidate.indexOf('[');
  const start = firstObj === -1 ? firstArr : (firstArr === -1 ? firstObj : Math.min(firstObj, firstArr));
  if (start === -1) return null;

  const lastObj = candidate.lastIndexOf('}');
  const lastArr = candidate.lastIndexOf(']');
  const end = Math.max(lastObj, lastArr);
  if (end <= start) return null;

  const slice = candidate.slice(start, end + 1);
  try {
    return { parsed: JSON.parse(slice), rawJson: slice };
  } catch {
    return null;
  }
}

// Schema validation with actionable feedback (Self-Refine, arXiv:2303.17651):
// `errors` are hard failures that trigger repair; `warnings` are soft schema
// mismatches (declared property types, enums, bounds) reported back to the
// caller and included in repair prompts, but they do not invalidate output
// that satisfies the previous hard rules (root type + required fields).
export function validateAgainstSchema(parsed, schema) {
  const errors = [];
  const warnings = [];
  if (!schema || typeof schema !== 'object') return { valid: true, errors, warnings };

  const typeOf = (v) => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
  const matchesType = (v, t) => {
    switch (t) {
      case 'object': return v !== null && typeof v === 'object' && !Array.isArray(v);
      case 'array': return Array.isArray(v);
      case 'string': return typeof v === 'string';
      case 'number': return typeof v === 'number' && Number.isFinite(v);
      case 'integer': return Number.isInteger(v);
      case 'boolean': return typeof v === 'boolean';
      default: return true;
    }
  };

  const walk = (value, sch, path, hard) => {
    if (!sch || typeof sch !== 'object') return;
    if (typeof sch.type === 'string' && !matchesType(value, sch.type)) {
      (hard ? errors : warnings).push(`${path}: expected ${sch.type}, got ${typeOf(value)}`);
      return;
    }
    if (Array.isArray(sch.enum) && !sch.enum.includes(value)) {
      warnings.push(`${path}: value ${JSON.stringify(value)} is not one of ${JSON.stringify(sch.enum)}`);
    }
    if (typeof value === 'string') {
      if (Number(sch.minLength) > 0 && value.length < sch.minLength) warnings.push(`${path}: shorter than minLength ${sch.minLength}`);
      if (Number(sch.maxLength) > 0 && value.length > sch.maxLength) warnings.push(`${path}: longer than maxLength ${sch.maxLength}`);
    }
    if (typeof value === 'number') {
      if (Number.isFinite(Number(sch.minimum)) && value < sch.minimum) warnings.push(`${path}: ${value} is below minimum ${sch.minimum}`);
      if (Number.isFinite(Number(sch.maximum)) && value > sch.maximum) warnings.push(`${path}: ${value} is above maximum ${sch.maximum}`);
    }
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      if (Array.isArray(sch.required)) {
        const missing = sch.required.filter(k => !(k in value));
        if (missing.length) {
          const msg = `${path}: missing required field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`;
          if (hard) errors.push(msg); else warnings.push(msg);
        }
      }
      if (sch.properties && typeof sch.properties === 'object') {
        for (const [key, propSchema] of Object.entries(sch.properties)) {
          if (key in value) walk(value[key], propSchema, `${path}.${key}`, false);
        }
      }
    }
    if (Array.isArray(value) && sch.items && typeof sch.items === 'object') {
      value.forEach((item, i) => walk(item, sch.items, `${path}[${i}]`, false));
    }
  };

  walk(parsed, schema, '$', true);
  // Preserve the historical messages for root-type failures.
  if (errors.length && schema.type === 'object' && (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))) {
    return { valid: false, errors: ['Expected JSON object'], warnings };
  }
  if (errors.length && schema.type === 'array' && !Array.isArray(parsed)) {
    return { valid: false, errors: ['Expected JSON array'], warnings };
  }
  return { valid: errors.length === 0, errors, warnings };
}

export async function executeStructuredJson({ env, ctx, payload, forcedGroup = null, sessionKey = null, schema = null, deadlineAt = null }) {
  const overallDeadlineAt = deadlineAt || computeRouteDeadlineAt(env);
  const schemaText = schema ? `\nRequired JSON Schema:\n${JSON.stringify(schema)}` : '';
  const systemRule = `You MUST respond ONLY with valid JSON (no markdown fences, no commentary).${schemaText}`;

  const enrichedPayload = {
    ...payload,
    stream: false,
    messages: [
      { role: 'system', content: systemRule },
      ...(payload.messages || [])
    ]
  };

  const first = await routeChatCompletion({ env, ctx, payload: enrichedPayload, forcedGroup, sessionKey, deadlineAt: overallDeadlineAt });
  if (!first.ok) return first;

  const rawContent = first.json?.choices?.[0]?.message?.content || '';
  const extracted = extractJsonString(rawContent);
  let firstErrors = ['Output was not parseable as JSON'];
  if (extracted) {
    const check = validateAgainstSchema(extracted.parsed, schema);
    if (check.valid) {
      return {
        ...first,
        jsonStatus: 'VALIDATED',
        ...(check.warnings?.length ? { jsonWarnings: check.warnings } : {}),
        parsed: extracted.parsed,
        json: {
          ...first.json,
          choices: [{
            ...first.json.choices[0],
            message: { ...first.json.choices[0].message, content: JSON.stringify(extracted.parsed) }
          }]
        }
      };
    }
    if (check.errors?.length) firstErrors = [...check.errors, ...(check.warnings || [])];
  }

  // Bounded feedback-repair loop (max 2): each attempt tells the model exactly
  // which schema rules failed (Self-Refine style) instead of a generic retry.
  let lastRaw = rawContent;
  let lastErrors = firstErrors;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt === 2 && Number.isFinite(overallDeadlineAt) && Date.now() > overallDeadlineAt - 5000) break;
    const repairPayload = {
      ...enrichedPayload,
      temperature: 0,
      messages: [
        ...enrichedPayload.messages,
        { role: 'assistant', content: lastRaw },
        { role: 'user', content: `Your previous output was not valid JSON matching the schema. Errors:\n- ${lastErrors.join('\n- ')}\nOutput ONLY valid raw JSON now, fixing exactly those errors.${schemaText}` }
      ]
    };

    const second = await routeChatCompletion({ env, ctx, payload: repairPayload, forcedGroup: 'agent', sessionKey: null, deadlineAt: overallDeadlineAt });
    if (!second.ok) return first;

    const repairedContent = second.json?.choices?.[0]?.message?.content || '';
    const extracted2 = extractJsonString(repairedContent);
    if (extracted2) {
      const check2 = validateAgainstSchema(extracted2.parsed, schema);
      if (check2.valid) {
        return {
          ...second,
          jsonStatus: 'REPAIRED',
          ...(check2.warnings?.length ? { jsonWarnings: check2.warnings } : {}),
          parsed: extracted2.parsed,
          json: {
            ...second.json,
            choices: [{
              ...second.json.choices[0],
              message: { ...second.json.choices[0].message, content: JSON.stringify(extracted2.parsed) }
            }]
          }
        };
      }
      lastErrors = [...(check2.errors || []), ...(check2.warnings || [])];
      if (!lastErrors.length) lastErrors = ['Output still does not match the schema.'];
    } else {
      lastErrors = ['Output was not parseable as JSON'];
    }
    lastRaw = repairedContent;
  }

  return {
    ok: false,
    status: 422,
    group: first.group,
    error: 'Upstream model output could not be parsed into valid JSON matching schema.',
    jsonErrors: lastErrors
  };
}
