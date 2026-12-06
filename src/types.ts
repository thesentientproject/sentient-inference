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

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  images?: string[];
  meta?: string;
  toolTrace?: Array<{ tool: string; durationMs?: number }>;
  createdAt: number;
}

export interface ChatSession {
  id: string;
  title: string;
  model: string;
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
