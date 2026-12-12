export type ThemeId =
  | "claude-dark"
  | "chatgpt-dark"
  | "aurora"
  | "sakura"
  | "daylight";

export interface ThemeOption {
  id: ThemeId;
  label: string;
  dot: string;
  metaColor: string;
  desc: string;
}

export interface Attachment {
  id: string;
  type: "image" | "text";
  name: string;
  dataUrl?: string;
  text?: string;
}

export interface ToolTraceItem {
  tool: string;
  durationMs?: number;
  ok?: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  images?: string[];
  files?: { name: string }[];
  meta?: string;
  toolTrace?: ToolTraceItem[];
  createdAt: number;
}

export interface ChatSession {
  id: string;
  title: string;
  model: string;
  persona: "kawaii" | "off";
  personalityId?: string;
  projectId?: string | null;
  chatContext?: string;
  skill: string;
  activeMcps?: string[];
  agentic: boolean;
  messages: ChatMessage[];
  updatedAt: number;
}

export interface ProjectContextDoc {
  id: string;
  name: string;
  content: string;
  updatedAt: number;
}

export interface ProjectItem {
  id: string;
  name: string;
  description?: string;
  instructions: string;
  contextDocs: ProjectContextDoc[];
  defaultModel?: string;
  defaultSkill?: string;
  defaultPersonalityId?: string;
  updatedAt: number;
}

export interface CustomPersonality {
  id: string;
  name: string;
  tone?: string;
  instructions: string;
  builtIn?: boolean;
  updatedAt?: number;
}

export interface GlobalContextConfig {
  enabled: boolean;
  aboutUser: string;
  responseStyle: string;
  memoryNotes: string;
}

export interface SkillInfo {
  id: string;
  name: string;
  version?: string;
  enabled?: boolean;
  isCustom?: boolean;
  trustSource?: string;
  group?: string;
  description?: string;
  triggers?: string;
  requiredPermissions?: string[];
  requiredMcps?: string[];
  requiredTools?: string[];
  dependencies?: string[];
  executionProcedure?: string;
  validationProcedure?: string;
  securityRestrictions?: string;
  systemPrompt?: string;
  versions?: Array<{ version: string; savedAt: string }>;
  updatedAt?: string;
}

export interface McpToolCap {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  riskLevel?: "read" | "reversible" | "consequential";
  permitted?: boolean;
}

export interface RemoteMcpInfo {
  id: string;
  name: string;
  url: string;
  transport?: "streamable_http" | "sse_http";
  enabled: boolean;
  trustTier?: "trusted" | "standard" | "untrusted";
  allowedTools?: string[];
  blockedTools?: string[];
  authType?: "none" | "bearer" | "headers" | "oauth2";
  hasAuthHeader?: boolean;
  oauthConfigured?: boolean;
  oauthExpiresAt?: string | null;
  status?: {
    state?: "idle" | "connected" | "degraded" | "disabled";
    consecutiveFailures?: number;
    lastLatencyMs?: number | null;
    lastError?: string | null;
    lastCheckedAt?: string | null;
    reconnectCount?: number;
  };
  capabilities?: {
    discoveredAt?: string | null;
    protocolVersion?: string | null;
    tools?: McpToolCap[];
    resources?: Array<{ uri: string; name: string; mimeType?: string }>;
    prompts?: Array<{ name: string; description?: string }>;
  };
  updatedAt?: string;
}

export interface ScheduleItem {
  id: string;
  name?: string;
  taskType: string;
  dailyUtcHHMM?: string;
  intervalMinutes?: number;
  enabled?: boolean;
  lastStatus?: string;
  lastRunAt?: string;
}

export interface PublishPack {
  chapterNumber?: number | null;
  title?: string;
  tags?: string[];
  royalRoadHtml?: string;
  scribbleHubHtml?: string;
  inkstoneText?: string;
  announcementPost?: string;
  durationMs?: number;
}

export interface SoulStep {
  id: string;
  title: string;
  kind: "tool_call" | "llm_reason";
  toolName: string;
  args: Record<string, unknown>;
  dependsOn: string[];
  condition: "always" | "on_previous_success";
  riskLevel: 1 | 2 | 3;
  status: string;
  approvalStatus?: string;
  evidence?: string | null;
  error?: string | null;
  durationMs?: number | null;
}

export interface SoulPlan {
  id: string;
  title: string;
  goal: string;
  skillId?: string | null;
  status: string;
  steps: SoulStep[];
  summary?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SoulPolicyConfig {
  autoApproveLevel1: boolean;
  autoApproveLevel2: boolean;
  autoApproveLevel3: boolean;
  maxStepsPerPlan: number;
  stepTimeoutMs: number;
}

export interface SoulAuditEntry {
  id: string;
  planId?: string | null;
  stepId?: string | null;
  actor: string;
  action: string;
  riskLevel: number;
  ok: boolean;
  evidence: string;
  createdAt: string;
}

export interface BridgeDeviceInfo {
  id: string;
  bridgeId: string;
  alias: string;
  platform: string;
  transport: string;
  paired: boolean;
  connected: boolean;
  batteryPct?: number | null;
  rssi?: number | null;
  supportedServices?: string[];
  supportedCommands: string[];
  limitations?: string[];
  permissions?: string[];
  status: string;
  lastSeenAt: string;
}
