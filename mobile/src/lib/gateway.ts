import {
  ChatSession,
  CustomPersonality,
  GlobalContextConfig,
  NativeBtDevice,
  ProjectItem,
  RemoteMcpInfo,
  SkillInfo,
  SoulPlan,
} from "../types";

type ProcessEnv = { process?: { env?: Record<string, string | undefined> } };
const envGatewayUrl = (globalThis as ProcessEnv).process?.env?.EXPO_PUBLIC_GATEWAY_URL;

export const DEFAULT_GATEWAY_URL =
  envGatewayUrl && /^https?:\/\//i.test(envGatewayUrl)
    ? envGatewayUrl.replace(/\/+$/, "")
    : "https://ai-gateway.shashikantkashyap900.workers.dev";
export const CORE_MODELS = ["auto", "coding", "agent", "assistant", "text"];

export const BUILTIN_PERSONALITIES: CustomPersonality[] = [
  { id: "kawaii", name: "Jarvis ✿ (Warm)", tone: "Warm, playful", instructions: "", builtIn: true },
  { id: "neutral", name: "Neutral Pro", tone: "Direct, concise", instructions: "", builtIn: true },
  {
    id: "architect",
    name: "Systems Architect",
    tone: "Rigorous, technical",
    instructions: "Reason from first principles, check edge cases, and write clean production code.",
    builtIn: true,
  },
  {
    id: "novelist",
    name: "Story Co-Writer",
    tone: "Evocative, pacing-aware",
    instructions: "Prioritize sensory detail, consistent character voice, and sharp subtext.",
    builtIn: true,
  },
];

function authHeaders(token: string) {
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function fetchJsonWithTimeout<T = Record<string, unknown>>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12000,
): Promise<{ res: Response; data: T }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const raw = await res.text();
    let data: unknown = {};
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = { raw };
      }
    }
    return { res, data: data as T };
  } catch (e) {
    if ((e as Error)?.name === "AbortError") {
      throw new Error(`Request timed out (${Math.round(timeoutMs / 1000)}s)`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export function buildSystemContext(
  chat: ChatSession,
  projects: ProjectItem[],
  personalities: CustomPersonality[],
  globalCtx: GlobalContextConfig,
): string {
  const parts: string[] = [];
  if (globalCtx.enabled) {
    const gc: string[] = [];
    if (globalCtx.aboutUser.trim()) gc.push(`About user: ${globalCtx.aboutUser.trim()}`);
    if (globalCtx.responseStyle.trim()) gc.push(`Preferred style: ${globalCtx.responseStyle.trim()}`);
    if (globalCtx.memoryNotes.trim()) gc.push(`Memory:\n${globalCtx.memoryNotes.trim()}`);
    if (gc.length) parts.push(`[Global Context]\n${gc.join("\n")}`);
  }
  const proj = chat.projectId ? projects.find((p) => p.id === chat.projectId) : null;
  if (proj) {
    const p = [`Project: ${proj.name}`];
    if (proj.instructions.trim()) p.push(proj.instructions.trim());
    if (proj.contextDocs.length) {
      p.push(proj.contextDocs.map((d) => `--- ${d.name} ---\n${d.content.slice(0, 4000)}`).join("\n"));
    }
    parts.push(`[Active Project]\n${p.join("\n\n")}`);
  }
  const pers = [...BUILTIN_PERSONALITIES, ...personalities].find((p) => p.id === chat.personalityId);
  if (pers && pers.instructions.trim()) {
    parts.push(`[Personality: ${pers.name}]\n${pers.instructions.trim()}`);
  }
  if (chat.chatContext?.trim()) {
    parts.push(`[Conversation Context]\n${chat.chatContext.trim()}`);
  }
  return parts.join("\n\n");
}

export async function fetchModels(baseUrl: string, token: string): Promise<string[]> {
  if (!token) return CORE_MODELS;
  try {
    const { res, data } = await fetchJsonWithTimeout<{ data?: Array<{ id: string }> }>(
      `${baseUrl.replace(/\/+$/, "")}/v1/models`,
      { headers: authHeaders(token) },
      10000,
    );
    if (!res.ok) return CORE_MODELS;
    const extra = (Array.isArray(data.data) ? data.data : []).map((m) => m.id).filter((id) => id && !CORE_MODELS.includes(id));
    return [...CORE_MODELS, ...extra.slice(0, 60)];
  } catch {
    return CORE_MODELS;
  }
}

export async function fetchSkills(baseUrl: string, token: string): Promise<SkillInfo[]> {
  if (!token) return [];
  try {
    const { res, data } = await fetchJsonWithTimeout<{ skills?: SkillInfo[] }>(
      `${baseUrl.replace(/\/+$/, "")}/v1/skills?all=true`,
      { headers: authHeaders(token) },
      10000,
    );
    if (!res.ok) return [];
    return Array.isArray(data.skills) ? data.skills : [];
  } catch {
    return [];
  }
}

export function streamChatCompletionXhr(
  baseUrl: string,
  token: string,
  payload: {
    model: string;
    persona: "kawaii" | "off";
    skill?: string;
    messages: Array<{ role: string; content: unknown }>;
  },
  handlers: { onDelta: (c: string, r: string) => void; onMeta?: (m: string) => void },
): { promise: Promise<void>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  let aborted = false;

  const promise = new Promise<void>((resolve, reject) => {
    let seenLen = 0;
    let carry = "";

    function consumeChunk(text: string) {
      const combined = carry + text;
      const lines = combined.split("\n");
      carry = lines.pop() || "";
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        try {
          const parsed = JSON.parse(data);
          const delta = parsed?.choices?.[0]?.delta;
          if (!delta) continue;
          const r = delta.reasoning || delta.reasoning_content || "";
          const c = delta.content || "";
          if (r || c) handlers.onDelta(c, r);
        } catch {
          // ignore partial JSON
        }
      }
    }

    xhr.open("POST", `${baseUrl.replace(/\/+$/, "")}/v1/chat/completions`, true);
    xhr.setRequestHeader("Content-Type", "application/json");
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    xhr.onreadystatechange = () => {
      if (xhr.readyState >= 2) {
        const prov = xhr.getResponseHeader("x-gateway-provider");
        const mdl = xhr.getResponseHeader("x-gateway-model");
        if (prov && mdl) handlers.onMeta?.(`${prov} / ${mdl}`);
      }
    };

    xhr.onprogress = () => {
      const next = xhr.responseText.slice(seenLen);
      seenLen = xhr.responseText.length;
      if (next) consumeChunk(next);
    };

    xhr.onload = () => {
      const rem = xhr.responseText.slice(seenLen);
      if (rem) consumeChunk(rem);
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else {
        let msg = `HTTP ${xhr.status}`;
        try {
          msg = JSON.parse(xhr.responseText)?.error?.message || msg;
        } catch {}
        reject(new Error(msg));
      }
    };

    xhr.timeout = 90000;
    xhr.ontimeout = () => {
      if (!aborted) reject(new Error("Stream request timed out (90s)"));
      else resolve();
    };
    xhr.onerror = () => {
      if (!aborted) reject(new Error("Network error reaching gateway"));
      else resolve();
    };
    xhr.onabort = () => resolve();

    xhr.send(
      JSON.stringify({
        model: payload.model || "auto",
        stream: true,
        persona: payload.persona,
        ...(payload.skill && payload.skill !== "auto" ? { skill: payload.skill } : {}),
        messages: payload.messages,
      }),
    );
  });

  return {
    promise,
    abort: () => {
      aborted = true;
      xhr.abort();
    },
  };
}

export async function runAgentLoop(
  baseUrl: string,
  token: string,
  payload: { skill?: string; useMcps?: string[]; messages: Array<{ role: string; content: unknown }> },
) {
  const { res, data } = await fetchJsonWithTimeout<{
    reply?: string;
    provider?: string;
    model?: string;
    steps?: number;
    toolTrace?: Array<{ tool: string; durationMs?: number }>;
    error?: { message?: string };
  }>(
    `${baseUrl.replace(/\/+$/, "")}/v1/agent/run`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({
        messages: payload.messages,
        group: "agent",
        ...(payload.skill && payload.skill !== "auto" ? { skill: payload.skill } : {}),
        ...(payload.useMcps?.length ? { use_mcps: payload.useMcps } : {}),
        max_steps: 5,
      }),
    },
    60000,
  );
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data;
}

export async function generateImage(baseUrl: string, token: string, prompt: string) {
  const { res, data } = await fetchJsonWithTimeout<{
    data?: Array<{ b64_json?: string; mime_type?: string }>;
    error?: { message?: string };
  }>(
    `${baseUrl.replace(/\/+$/, "")}/v1/pics`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({ prompt }),
    },
    60000,
  );
  if (!res.ok || !data?.data?.[0]?.b64_json) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return { dataUrl: `data:${data.data[0].mime_type || "image/png"};base64,${data.data[0].b64_json}` };
}

export async function fetchRemoteMcps(baseUrl: string, token: string) {
  const { res, data } = await fetchJsonWithTimeout<{ mcps?: RemoteMcpInfo[]; error?: { message?: string } }>(
    `${baseUrl.replace(/\/+$/, "")}/v1/admin/mcps`,
    { headers: authHeaders(token) },
    10000,
  );
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return Array.isArray(data.mcps) ? data.mcps : [];
}

export async function saveRemoteMcp(baseUrl: string, token: string, body: Record<string, unknown>) {
  const { res, data } = await fetchJsonWithTimeout<{ mcp?: RemoteMcpInfo; error?: { message?: string } }>(
    `${baseUrl.replace(/\/+$/, "")}/v1/admin/mcps`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify(body),
    },
    12000,
  );
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data.mcp as RemoteMcpInfo;
}

export async function inspectRemoteMcp(baseUrl: string, token: string, id: string) {
  const { res, data } = await fetchJsonWithTimeout<{ mcp?: RemoteMcpInfo; error?: { message?: string } }>(
    `${baseUrl.replace(/\/+$/, "")}/v1/admin/mcps/${encodeURIComponent(id)}/inspect`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: "{}",
    },
    15000,
  );
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data.mcp as RemoteMcpInfo;
}

export async function saveCustomSkill(baseUrl: string, token: string, body: Record<string, unknown>) {
  const { res, data } = await fetchJsonWithTimeout<{ skill?: SkillInfo; error?: { message?: string } }>(
    `${baseUrl.replace(/\/+$/, "")}/v1/skills`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify(body),
    },
    12000,
  );
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data.skill as SkillInfo;
}

export async function fetchSoulRuns(baseUrl: string, token: string) {
  const { res, data } = await fetchJsonWithTimeout<{ runs?: SoulPlan[]; d1Bound?: boolean; error?: { message?: string } }>(
    `${baseUrl.replace(/\/+$/, "")}/v1/soul/runs`,
    { headers: authHeaders(token) },
    12000,
  );
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return { runs: Array.isArray(data.runs) ? data.runs : [], d1Bound: data.d1Bound };
}

export async function executeSoulPlan(baseUrl: string, token: string, goal: string, skillId?: string) {
  const { res, data } = await fetchJsonWithTimeout<{ plan?: SoulPlan; error?: { message?: string } }>(
    `${baseUrl.replace(/\/+$/, "")}/v1/soul/execute`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({ goal, ...(skillId && skillId !== "auto" ? { skillId } : {}) }),
    },
    45000,
  );
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data.plan as SoulPlan;
}

export async function decideSoulApproval(baseUrl: string, token: string, planId: string, stepId: string, decision: "approve" | "deny") {
  const { res, data } = await fetchJsonWithTimeout<{ plan?: SoulPlan; error?: { message?: string } }>(
    `${baseUrl.replace(/\/+$/, "")}/v1/soul/runs/${encodeURIComponent(planId)}/approve`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({ stepId, decision }),
    },
    20000,
  );
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data.plan as SoulPlan;
}

export async function fetchTelemetryAndWatchdog(baseUrl: string, token: string) {
  const [{ res: telRes, data: tel }, { res: wdRes, data: wd }] = await Promise.all([
    fetchJsonWithTimeout<Record<string, unknown>>(`${baseUrl.replace(/\/+$/, "")}/v1/admin/telemetry?render=true&limit=40`, { headers: authHeaders(token) }, 12000),
    fetchJsonWithTimeout<Record<string, unknown>>(`${baseUrl.replace(/\/+$/, "")}/v1/admin/watchdog`, { headers: authHeaders(token) }, 12000),
  ]);
  if (!telRes.ok) throw new Error(`Telemetry HTTP ${telRes.status}`);
  if (!wdRes.ok) throw new Error(`Watchdog HTTP ${wdRes.status}`);
  return { tel: tel as Record<string, any>, wd: wd as Record<string, any> };
}

export async function runWatchdogHeal(baseUrl: string, token: string) {
  const { res, data } = await fetchJsonWithTimeout<Record<string, unknown>>(
    `${baseUrl.replace(/\/+$/, "")}/v1/admin/watchdog/run`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({ trigger: "mobile_rn", withAi: true, withResearch: true }),
    },
    25000,
  );
  if (!res.ok) throw new Error(`Watchdog heal HTTP ${res.status}`);
  return data;
}

export async function fetchBridgeDevices(baseUrl: string, token: string) {
  const { res, data } = await fetchJsonWithTimeout<{ devices?: NativeBtDevice[] }>(
    `${baseUrl.replace(/\/+$/, "")}/v1/bridge/devices`,
    { headers: authHeaders(token) },
    10000,
  );
  if (!res.ok) return [];
  return Array.isArray(data.devices) ? data.devices : [];
}

export async function registerAndroidBridge(baseUrl: string, token: string, bridgeId: string, devices: NativeBtDevice[]) {
  const { res, data } = await fetchJsonWithTimeout<Record<string, unknown>>(
    `${baseUrl.replace(/\/+$/, "")}/v1/bridge/register`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({
        id: bridgeId,
        bridgeId,
        alias: "Android RN Bridge",
        platform: "android",
        transport: "hybrid",
        connected: true,
        supportedCommands: ["status", "paired_list"],
        peripherals: devices.map((d) => ({ ...d, platform: "android" })),
      }),
    },
    12000,
  );
  if (!res.ok) throw new Error(`Bridge register HTTP ${res.status}`);
  return data;
}

export interface GatewayVerifyResult {
  ok: boolean;
  normalizedUrl: string;
  modelsCount?: number;
  statusText?: string;
  error?: string;
}

/** Validate gateway reachability (/health) and Bearer auth (/v1/models). */
export async function verifyGatewayConnection(baseUrl: string, token: string): Promise<GatewayVerifyResult> {
  const cleanUrl = baseUrl.trim().replace(/\/+$/, "");
  const cleanTok = token.trim();
  if (!/^https?:\/\/.+/i.test(cleanUrl)) {
    return { ok: false, normalizedUrl: cleanUrl, error: "Endpoint must start with http:// or https://" };
  }
  if (!cleanTok) {
    return { ok: false, normalizedUrl: cleanUrl, error: "Enter your Gateway Bearer Token." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const healthRes = await fetch(`${cleanUrl}/health`, { signal: controller.signal });
    if (!healthRes.ok) {
      return {
        ok: false,
        normalizedUrl: cleanUrl,
        error: `Health check failed (${healthRes.status}). Check your server endpoint.`,
      };
    }

    const modelsRes = await fetch(`${cleanUrl}/v1/models`, {
      headers: authHeaders(cleanTok),
      signal: controller.signal,
    });
    if (modelsRes.status === 401 || modelsRes.status === 403) {
      return {
        ok: false,
        normalizedUrl: cleanUrl,
        error: "Server reached, but Gateway Token was rejected (401/403).",
      };
    }
    if (!modelsRes.ok) {
      return {
        ok: false,
        normalizedUrl: cleanUrl,
        error: `Models endpoint returned HTTP ${modelsRes.status}.`,
      };
    }
    const payload = (await modelsRes.json()) as { data?: Array<{ id: string }> };
    const count = Array.isArray(payload.data) ? payload.data.length : 0;
    return {
      ok: true,
      normalizedUrl: cleanUrl,
      modelsCount: count,
      statusText: `Connected • ${count || CORE_MODELS.length} models ready`,
    };
  } catch (e) {
    const msg = (e as Error)?.name === "AbortError" ? "Connection timed out (9s)" : (e as Error)?.message || "Network error";
    return { ok: false, normalizedUrl: cleanUrl, error: msg };
  } finally {
    clearTimeout(timer);
  }
}
