export type ThemeId =
  | "claude-dark"
  | "chatgpt-dark"
  | "aurora"
  | "sakura"
  | "daylight";

export interface ThemePalette {
  id: ThemeId;
  label: string;
  desc: string;
  bg: string;
  sidebar: string;
  surface: string;
  surface2: string;
  userPill: string;
  composer: string;
  codeBg: string;
  border: string;
  text: string;
  textSoft: string;
  muted: string;
  accent: string;
  accentSoft: string;
  accentInk: string;
  ok: string;
  bad: string;
  isDark: boolean;
}

export type AgentMode = "plan" | "build";
export type WorkspaceView = "chat" | "browser" | "terminal";

export interface ToolTraceItem {
  id?: string;
  tool: string;
  argsSummary?: string;
  status?: "running" | "done" | "error" | "blocked" | "awaiting_approval" | "denied";
  risk?: "L1" | "L2" | "L3";
  outputPreview?: string;
  diff?: string;
  snapshotId?: string;
  undone?: boolean;
  durationMs?: number;
}

export interface ExecutionPlanData {
  title: string;
  summary: string;
  steps: Array<{ title: string; detail?: string; risk?: "L1" | "L2" | "L3" }>;
  approved?: boolean;
}

export interface PendingToolApproval {
  id: string;
  toolName: string;
  argsSummary: string;
  reason: string;
}

export interface TerminalEntry {
  id: string;
  cmd: string;
  cwd: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  at: number;
}

export interface BrowserLogEntry {
  level: "log" | "warn" | "error";
  text: string;
  at: number;
}

export interface BrowserNetworkEntry {
  method: string;
  url: string;
  status?: number;
  at: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  images?: string[];
  meta?: string;
  toolTrace?: ToolTraceItem[];
  plan?: ExecutionPlanData;
  pendingApproval?: PendingToolApproval;
  createdAt: number;
}

export interface ChatSession {
  id: string;
  title: string;
  model: string;
  mode?: AgentMode;
  personalityId: string;
  projectId: string | null;
  chatContext?: string;
  skill: string;
  activeMcps: string[];
  agentic: boolean;
  messages: ChatMessage[];
  updatedAt: number;
}

export interface ProjectItem {
  id: string;
  name: string;
  description?: string;
  instructions: string;
  contextDocs: Array<{ id: string; name: string; content: string }>;
  defaultModel?: string;
  defaultSkill?: string;
  defaultPersonalityId?: string;
}

export interface CustomPersonality {
  id: string;
  name: string;
  tone?: string;
  instructions: string;
  builtIn?: boolean;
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
  group?: string;
  description?: string;
  requiredPermissions?: string[];
  systemPrompt?: string;
  versions?: Array<{ version: string; savedAt: string }>;
}

export interface RemoteMcpInfo {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  trustTier?: string;
  authType?: string;
  status?: { state?: string; lastLatencyMs?: number | null };
  capabilities?: {
    tools?: Array<{ name: string; description?: string; riskLevel?: string }>;
    resources?: Array<{ uri: string; name: string }>;
    prompts?: Array<{ name: string }>;
  };
}

export interface SoulStep {
  id: string;
  title: string;
  toolName: string;
  riskLevel: 1 | 2 | 3;
  status: string;
  evidence?: string | null;
  error?: string | null;
}

export interface SoulPlan {
  id: string;
  title: string;
  goal: string;
  status: string;
  steps: SoulStep[];
  summary?: string | null;
  createdAt: string;
}

export interface NativeBtDevice {
  id: string;
  address?: string;
  alias: string;
  transport: string;
  paired: boolean;
  connected: boolean;
  rssi?: number;
  batteryPct?: number | null;
  supportedCommands: string[];
  limitations?: string[];
}
