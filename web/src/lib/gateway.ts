import type {
  BridgeDeviceInfo,
  PublishPack,
  RemoteMcpInfo,
  ScheduleItem,
  SkillInfo,
  SoulAuditEntry,
  SoulPlan,
  SoulPolicyConfig,
  ThemeOption,
} from "../types";

export const DEFAULT_GATEWAY_URL =
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_GATEWAY_URL?.trim() ||
  "http://127.0.0.1:8787";

export const THEMES: ThemeOption[] = [
  {
    id: "claude-dark",
    label: "Claude Warm",
    dot: "#d97757",
    metaColor: "#191816",
    desc: "Warm charcoal & coral",
  },
  {
    id: "chatgpt-dark",
    label: "ChatGPT Slate",
    dot: "#10a37f",
    metaColor: "#212121",
    desc: "Crisp neutral dark",
  },
  {
    id: "aurora",
    label: "Dark Aurora",
    dot: "#8b5cf6",
    metaColor: "#070B1A",
    desc: "Deep navy, violet → cyan glass",
  },
  {
    id: "sakura",
    label: "Kawaii Sakura",
    dot: "#f472b6",
    metaColor: "#130b1a",
    desc: "Plum dusk & rose",
  },
  {
    id: "daylight",
    label: "Claude Daylight",
    dot: "#c96442",
    metaColor: "#faf9f5",
    desc: "Warm alabaster light",
  },
];

export const CORE_MODEL_IDS = [
  "auto",
  "gateway-coder",
  "gateway-agent",
  "gateway-fast",
  "gateway-assistant",
  "coding",
  "agent",
  "assistant",
  "text",
  "skill:code-review",
  "skill:story-craft",
  "skill:researcher",
  "skill:intent-analyst",
  "skill:deep-analysis",
  "@cf/qwen/qwen3.8-27b",
  "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
];

function authHeaders(token: string) {
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token.trim()}` } : {}),
  };
}

export async function fetchModels(baseUrl: string, token: string): Promise<string[]> {
  if (!token) return CORE_MODEL_IDS;
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/models`, {
      headers: authHeaders(token),
    });
    if (!res.ok) return CORE_MODEL_IDS;
    const j = (await res.json()) as { data?: Array<{ id: string }> };
    const remote = (j.data || []).map((m) => m.id).filter(Boolean);
    const merged = Array.from(new Set([...CORE_MODEL_IDS, ...remote]));
    return merged.slice(0, 150);
  } catch {
    return CORE_MODEL_IDS;
  }
}

export async function fetchSkills(baseUrl: string, token: string, includeDisabled = false): Promise<SkillInfo[]> {
  if (!token) return [];
  try {
    const q = includeDisabled ? "?all=true" : "";
    const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/skills${q}`, {
      headers: authHeaders(token),
    });
    if (!res.ok) return [];
    const j = (await res.json()) as { skills?: SkillInfo[] };
    return j.skills || [];
  } catch {
    return [];
  }
}

export interface StreamHandlers {
  onDelta: (textChunk: string, reasoningChunk: string) => void;
  onMeta?: (meta: string) => void;
}

export async function streamChatCompletion(
  baseUrl: string,
  token: string,
  payload: {
    model: string;
    persona: "kawaii" | "off";
    skill?: string;
    messages: Array<{ role: string; content: unknown }>;
  },
  handlers: StreamHandlers,
  signal?: AbortSignal,
) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/chat/completions`, {
    method: "POST",
    headers: authHeaders(token),
    signal,
    body: JSON.stringify({
      model: payload.model || "auto",
      persona: payload.persona,
      ...(payload.skill && payload.skill !== "auto" ? { skill: payload.skill } : {}),
      stream: true,
      messages: payload.messages,
    }),
  });

  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(
      (errJson as { error?: { message?: string } })?.error?.message ||
        `HTTP ${res.status}`,
    );
  }

  const prov = res.headers.get("x-gateway-provider") || "gateway";
  const mdl = res.headers.get("x-gateway-model") || payload.model || "auto";
  handlers.onMeta?.(`${prov} / ${mdl}`);

  const reader = res.body?.getReader();
  if (!reader) throw new Error("Empty response stream");

  const dec = new TextDecoder();
  let buf = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() || "";
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        const parsed = JSON.parse(data) as {
          choices?: Array<{
            delta?: {
              content?: string;
              reasoning?: string;
              reasoning_content?: string;
            };
          }>;
        };
        const delta = parsed.choices?.[0]?.delta;
        if (!delta) continue;
        const r = delta.reasoning || delta.reasoning_content || "";
        const c = delta.content || "";
        if (r || c) handlers.onDelta(c, r);
      } catch {
        // skip partial JSON chunk
      }
    }
  }
}

export interface PendingApproval {
  id: string;
  tool: string;
  risk: "read" | "reversible" | "consequential" | string;
  args?: Record<string, unknown>;
  args_preview?: string;
  idempotency_key?: string;
  expires_at?: string;
}

export class GatewayError extends Error {
  code?: string;
  status?: number;
  constructor(message: string, code?: string, status?: number) {
    super(message);
    this.name = "GatewayError";
    this.code = code;
    this.status = status;
  }
}

export class ApprovalRequiredError extends Error {
  runId: string;
  approval: PendingApproval;
  constructor(message: string, runId: string, approval: PendingApproval) {
    super(message);
    this.name = "ApprovalRequiredError";
    this.runId = runId;
    this.approval = approval;
  }
}

function isApprovalRequiredPayload(j: unknown): j is { error: { code: string; message?: string }; run_id: string; approval: PendingApproval } {
  const p = j as { error?: { code?: string; message?: string }; run_id?: unknown; approval?: { id?: unknown; tool?: unknown } } | null;
  return Boolean(
    p && p.error?.code === "approval_required" &&
    typeof p.run_id === "string" &&
    typeof p.approval?.id === "string" &&
    typeof p.approval?.tool === "string",
  );
}

export async function runAgentLoop(
  baseUrl: string,
  token: string,
  payload: {
    skill?: string;
    useMcps?: string[];
    messages: Array<{ role: string; content: unknown }>;
  },
  signal?: AbortSignal,
) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/agent/run`, {
    method: "POST",
    headers: authHeaders(token),
    signal,
    body: JSON.stringify({
      messages: payload.messages,
      group: "agent",
      ...(payload.skill && payload.skill !== "auto" ? { skill: payload.skill } : {}),
      ...(Array.isArray(payload.useMcps) && payload.useMcps.length > 0 ? { use_mcps: payload.useMcps } : {}),
      max_steps: 5,
    }),
  });
  const j = await res.json();
  if (res.status === 409 && isApprovalRequiredPayload(j)) {
    throw new ApprovalRequiredError(j.error.message || "Tool requires approval", j.run_id, j.approval);
  }
  if (!res.ok) {
    throw new GatewayError(j?.error?.message || `HTTP ${res.status}`, j?.error?.code, res.status);
  }
  return j as {
    reply?: string;
    provider?: string;
    model?: string;
    steps?: number;
    toolTrace?: Array<{ tool: string; durationMs?: number }>;
  };
}

export async function resumeAgentApproval(
  baseUrl: string,
  token: string,
  payload: {
    runId: string;
    approvalId: string;
    decision: "approve" | "deny";
    editedArgs?: Record<string, unknown>;
  },
  signal?: AbortSignal,
) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/agent/approve`, {
    method: "POST",
    headers: authHeaders(token),
    signal,
    body: JSON.stringify({
      run_id: payload.runId,
      approval_id: payload.approvalId,
      decision: payload.decision,
      ...(payload.editedArgs ? { edited_args: payload.editedArgs } : {}),
    }),
  });
  const j = await res.json();
  if (res.status === 409 && isApprovalRequiredPayload(j)) {
    throw new ApprovalRequiredError(j.error.message || "Tool requires approval", j.run_id, j.approval);
  }
  if (!res.ok) {
    throw new GatewayError(j?.error?.message || `HTTP ${res.status}`, j?.error?.code, res.status);
  }
  // /v1/agent/approve returns the canonical /v1/agent shape, not /v1/agent/run's alias shape.
  return {
    reply: j?.choices?.[0]?.message?.content,
    toolTrace: Array.isArray(j?.gateway_tool_events)
      ? j.gateway_tool_events.map((e: { tool: string; durationMs?: number; ok?: boolean }) => ({
          tool: e.tool,
          durationMs: e.durationMs,
          ok: e.ok,
        }))
      : [],
    provider: j?.gateway_provider,
    model: j?.gateway_model,
    steps: j?.gateway_steps,
  };
}

export async function generateImage(baseUrl: string, token: string, prompt: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/pics`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ prompt }),
  });
  const j = await res.json();
  if (!res.ok || !j?.data?.[0]?.b64_json) {
    throw new Error(j?.error?.message || `HTTP ${res.status}`);
  }
  const mime = j.data[0].mime_type || "image/png";
  const prov = res.headers.get("x-gateway-provider") || "pics";
  const mdl = res.headers.get("x-gateway-model") || "flux";
  return {
    dataUrl: `data:${mime};base64,${j.data[0].b64_json}`,
    meta: `${prov} / ${mdl}`,
  };
}

export async function fetchQuota(baseUrl: string, token: string): Promise<{
  percent: number | null;
  used: number | null;
  limit: number | null;
}> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/quota`, {
    headers: authHeaders(token),
  });
  if (!res.ok) return { percent: null, used: null, limit: null };
  const j = await res.json();
  const groups = Array.isArray(j?.groups) ? j.groups : [];
  let used = 0;
  let limit = 0;
  for (const g of groups) {
    if (typeof g.quotaLimit === "number" && g.quotaLimit > 0) {
      used += Number(g.quotaUsed) || 0;
      limit += g.quotaLimit;
    }
  }
  return {
    percent: limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : null,
    used: limit > 0 ? used : null,
    limit: limit > 0 ? limit : null,
  };
}

export async function fetchStatus(baseUrl: string, token: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/status`, {
    headers: authHeaders(token),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j as Record<string, unknown>;
}

export async function fetchSchedules(baseUrl: string, token: string): Promise<ScheduleItem[]> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/schedules`, {
    headers: authHeaders(token),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.schedules || [];
}

export async function runSchedule(baseUrl: string, token: string, id: string) {
  const res = await fetch(
    `${baseUrl.replace(/\/+$/, "")}/v1/admin/schedules/${encodeURIComponent(id)}/run`,
    { method: "POST", headers: authHeaders(token), body: "{}" },
  );
  return res.json();
}

export async function saveSchedule(
  baseUrl: string,
  token: string,
  sched: Partial<ScheduleItem> & { input?: string; notifyTelegram?: boolean },
) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/schedules`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(sched),
  });
  return res.json();
}

export async function deleteSchedule(baseUrl: string, token: string, id: string) {
  const res = await fetch(
    `${baseUrl.replace(/\/+$/, "")}/v1/admin/schedules/${encodeURIComponent(id)}`,
    { method: "DELETE", headers: authHeaders(token) },
  );
  return res.json();
}

export async function generatePublishPack(
  baseUrl: string,
  token: string,
  payload: {
    chapterNumber?: number | null;
    title: string;
    content: string;
    notifyTelegram?: boolean;
  },
): Promise<PublishPack> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/publish-prep`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(payload),
  });
  const j = await res.json();
  if (!res.ok || !j.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.pack;
}

export async function checkTelegramWebhook(baseUrl: string, token: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/telegram/webhook`, {
    headers: authHeaders(token),
  });
  return res.json();
}

export async function registerTelegramWebhook(baseUrl: string, token: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/telegram/webhook`, {
    method: "POST",
    headers: authHeaders(token),
    body: "{}",
  });
  return res.json();
}

export interface RenderBridgeInfo {
  configured?: boolean;
  enabled?: boolean;
  url?: string;
  keepWarm?: boolean;
  offloadDeepPipelines?: boolean;
  offloadDeepAgents?: boolean;
  warm?: boolean;
  circuitOpen?: boolean;
  lastLatencyMs?: number | null;
}

export async function fetchRenderStatus(
  baseUrl: string,
  token: string,
  ping = false,
): Promise<{ ok: boolean; renderBridge: RenderBridgeInfo }> {
  const q = ping ? "?ping=true" : "";
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/render/status${q}`, {
    headers: authHeaders(token),
  });
  return res.json();
}

export async function saveRenderBridgeConfig(
  baseUrl: string,
  token: string,
  rb: {
    url: string;
    keepWarm?: boolean;
    offloadDeepPipelines?: boolean;
    offloadDeepAgents?: boolean;
  },
) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/manager`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ renderBridge: rb }),
  });
  return res.json();
}

export async function runRenderProbe(baseUrl: string, token: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/render/probe`, {
    method: "POST",
    headers: authHeaders(token),
    body: "{}",
  });
  return res.json();
}

export interface DebugLogEntry {
  id: string;
  ts: string;
  level: "info" | "warn" | "error";
  source: string;
  group?: string;
  provider?: string;
  model?: string;
  status?: number | null;
  latencyMs?: number | null;
  message: string;
  detail?: string | null;
}

export interface TelemetryReport {
  ok: boolean;
  now: string;
  isolateUptimeSec: number;
  telemetry: {
    totalRequests: number;
    ok: number;
    fail: number;
    cacheHits: number;
    promptTokens: number;
    completionTokens: number;
    successRate: number;
    cacheHitRate: number;
  };
  quota?: {
    workersAiNeuronsToday?: number;
    workersAiSoftCap?: number;
    savedTokensEst?: number;
  };
  renderBridge?: RenderBridgeInfo;
  renderMetrics?: {
    uptimeSec?: number;
    memoryMB?: number;
    activeJobs?: number;
    totalJobs?: number;
    loadedProvidersCount?: number;
  } | null;
  activeCooldowns?: Array<{ provider: string; status?: number; reason?: string; retryInSec?: number }>;
  schedulesCount?: number;
  anomaliesCount?: number;
  modelLeaderboard?: Array<{ target: string; ewmaLatencyMs: number; ewmaSuccess: number }>;
  debugLogs?: DebugLogEntry[];
}

export async function fetchTelemetryReport(
  baseUrl: string,
  token: string,
  params?: { level?: string; source?: string; q?: string },
): Promise<TelemetryReport> {
  const sp = new URLSearchParams({ render: "true", limit: "60" });
  if (params?.level && params.level !== "all") sp.set("level", params.level);
  if (params?.source && params.source !== "all") sp.set("source", params.source);
  if (params?.q?.trim()) sp.set("q", params.q.trim());
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/telemetry?${sp.toString()}`, {
    headers: authHeaders(token),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j;
}

export async function triggerFullStackSync(baseUrl: string, token: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/sync/all`, {
    method: "POST",
    headers: authHeaders(token),
    body: "{}",
  });
  return res.json();
}

export async function clearServerLogs(baseUrl: string, token: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/logs`, {
    method: "DELETE",
    headers: authHeaders(token),
  });
  return res.json();
}

export interface SubsystemHeartbeat {
  status: "healthy" | "degraded" | "isolated";
  lastBeatAt: string | null;
  lastLatencyMs: number | null;
  consecutiveErrors: number;
  totalErrors: number;
  isolatedReason: string | null;
}

export interface WatchdogState {
  autopilot: boolean;
  lastHealAt: string | null;
  lastDiagnosis: string | null;
  autoRollbackCount: number;
  healHistory: Array<{
    at: string;
    diagnosis: string | null;
    actions: string[];
    activatedUpgrade?: { kind: string; id: string; name: string } | null;
  }>;
  latestResearch?: {
    fetchedAt?: string;
    arxivPapers?: Array<{ id?: string; title: string; url?: string }>;
    githubUpdates?: Array<{ repo: string; sha?: string; message: string; url?: string }>;
  } | null;
  subsystems: Record<string, SubsystemHeartbeat>;
}

export async function fetchWatchdogState(baseUrl: string, token: string): Promise<WatchdogState> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/watchdog`, {
    headers: authHeaders(token),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.watchdog;
}

export async function runWatchdogHeal(
  baseUrl: string,
  token: string,
  opts?: { trigger?: string; withAi?: boolean; withResearch?: boolean },
) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/watchdog/run`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ trigger: opts?.trigger || "web_ui", withAi: opts?.withAi !== false, withResearch: opts?.withResearch !== false }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j;
}

export async function reviveWatchdogSubsystem(
  baseUrl: string,
  token: string,
  opts: { subsystem?: string; rollback?: boolean },
) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/watchdog/revive`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(opts),
  });
  return res.json();
}

export async function runQuotaCanaryHealer(baseUrl: string, token: string, limit = 4) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/quota/canary`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ limit }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j;
}

export async function saveCustomSkill(
  baseUrl: string,
  token: string,
  input: {
    id: string;
    name?: string;
    version?: string;
    group?: string;
    description?: string;
    triggers?: string;
    requiredPermissions?: string[];
    requiredTools?: string[];
    requiredMcps?: string[];
    executionProcedure?: string;
    validationProcedure?: string;
    securityRestrictions?: string;
    systemPrompt: string;
  },
): Promise<SkillInfo> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/skills`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(input),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.skill;
}

export async function toggleSkillEnabled(baseUrl: string, token: string, id: string, enabled: boolean) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/skills/${encodeURIComponent(id)}/toggle`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ enabled }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.skill as SkillInfo;
}

export async function rollbackCustomSkill(baseUrl: string, token: string, id: string, version?: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/skills/${encodeURIComponent(id)}/rollback`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(version ? { version } : {}),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.skill as SkillInfo;
}

export async function importSkillManifest(baseUrl: string, token: string, rawJson: string) {
  let payload: unknown;
  try {
    payload = JSON.parse(rawJson);
  } catch {
    throw new Error("Invalid JSON skill manifest");
  }
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/skills/import`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(payload),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.imported as SkillInfo[];
}

export async function deleteCustomSkill(baseUrl: string, token: string, id: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/skills/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: authHeaders(token),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j;
}

export async function fetchRemoteMcps(baseUrl: string, token: string): Promise<RemoteMcpInfo[]> {
  if (!token) return [];
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/mcps`, {
    headers: authHeaders(token),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.mcps || [];
}

export async function saveRemoteMcp(
  baseUrl: string,
  token: string,
  input: {
    id: string;
    name?: string;
    url: string;
    bearerToken?: string;
    enabled?: boolean;
    trustTier?: "trusted" | "standard" | "untrusted";
    allowedTools?: string[];
    oauth?: {
      tokenUrl: string;
      clientId: string;
      clientSecret?: string;
      refreshToken?: string;
      scope?: string;
    };
  },
): Promise<RemoteMcpInfo> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/mcps`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(input),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.mcp;
}

export async function inspectRemoteMcp(baseUrl: string, token: string, id: string): Promise<RemoteMcpInfo> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/mcps/${encodeURIComponent(id)}/inspect`, {
    method: "POST",
    headers: authHeaders(token),
    body: "{}",
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.mcp;
}

export async function toggleRemoteMcpEnabled(
  baseUrl: string,
  token: string,
  id: string,
  enabled: boolean,
): Promise<RemoteMcpInfo> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/mcps/${encodeURIComponent(id)}/toggle`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ enabled }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.mcp;
}

export async function refreshRemoteMcpAuth(baseUrl: string, token: string, id: string): Promise<RemoteMcpInfo> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/mcps/${encodeURIComponent(id)}/refresh`, {
    method: "POST",
    headers: authHeaders(token),
    body: "{}",
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.mcp;
}

export async function deleteRemoteMcp(baseUrl: string, token: string, id: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/admin/mcps/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: authHeaders(token),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j;
}

export async function fetchSoulRuns(baseUrl: string, token: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/soul/runs`, {
    headers: authHeaders(token),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j as { runs: SoulPlan[]; pendingApprovals: number; audit: SoulAuditEntry[]; d1Bound?: boolean };
}

export async function executeSoulPlan(
  baseUrl: string,
  token: string,
  input: { goal: string; context?: string; skillId?: string | null },
) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/soul/execute`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(input),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.plan as SoulPlan;
}

export async function decideSoulApproval(
  baseUrl: string,
  token: string,
  planId: string,
  decision: "approve" | "deny",
  stepId?: string,
) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/soul/runs/${encodeURIComponent(planId)}/approve`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ decision, ...(stepId ? { stepId } : {}) }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.plan as SoulPlan;
}

export async function cancelSoulRun(baseUrl: string, token: string, planId: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/soul/runs/${encodeURIComponent(planId)}/cancel`, {
    method: "POST",
    headers: authHeaders(token),
    body: "{}",
  });
  return res.json();
}

export async function fetchSoulPolicies(baseUrl: string, token: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/soul/policies`, {
    headers: authHeaders(token),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.policies as SoulPolicyConfig;
}

export async function saveSoulPolicies(baseUrl: string, token: string, next: Partial<SoulPolicyConfig>) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/soul/policies`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(next),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.policies as SoulPolicyConfig;
}

export async function fetchBridgeDevices(baseUrl: string, token: string) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/bridge/devices`, {
    headers: authHeaders(token),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return (j.devices || []) as BridgeDeviceInfo[];
}

export async function sendBridgeCommand(
  baseUrl: string,
  token: string,
  input: { deviceId: string; command: string; args?: Record<string, unknown> },
) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/bridge/command`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(input),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  return j.command;
}

export async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read image"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image"));
      img.onload = () => {
        const maxSide = 1280;
        let w = img.width;
        let h = img.height;
        if (w > maxSide || h > maxSide) {
          const ratio = maxSide / Math.max(w, h);
          w = Math.round(w * ratio);
          h = Math.round(h * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.84));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
