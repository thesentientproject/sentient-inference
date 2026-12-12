import {
  ChatSession,
  CustomPersonality,
  GlobalContextConfig,
  ProjectItem,
} from "../types";

export const STORAGE_PROJECTS = "sentient_projects_v1";
export const STORAGE_PERSONALITIES = "sentient_personalities_v1";
export const STORAGE_GLOBAL_CONTEXT = "sentient_global_context_v1";

export const BUILTIN_PERSONALITIES: CustomPersonality[] = [
  {
    id: "kawaii",
    name: "Jarvis ✿ (Warm)",
    tone: "Playful, affectionate, supportive",
    instructions: "",
    builtIn: true,
  },
  {
    id: "neutral",
    name: "Neutral Pro",
    tone: "Direct, objective, clear",
    instructions: "",
    builtIn: true,
  },
  {
    id: "architect",
    name: "Systems Architect",
    tone: "Rigorous, technical, zero fluff",
    instructions:
      "Reason systematically from first principles. Highlight edge cases, security boundaries, tradeoffs, and provide production-ready code without filler.",
    builtIn: true,
  },
  {
    id: "novelist",
    name: "Story Co-Writer",
    tone: "Evocative, character-faithful, pacing-aware",
    instructions:
      "Focus on vivid sensory detail, subtext, consistent character voices, and strong scene hooks. Avoid generic AI prose clichés.",
    builtIn: true,
  },
  {
    id: "tutor",
    name: "Socratic Guide",
    tone: "Patient, structured, intuitive",
    instructions:
      "Explain complex concepts step by step using concrete examples and analogies, then check understanding cleanly.",
    builtIn: true,
  },
];

export const DEFAULT_GLOBAL_CONTEXT: GlobalContextConfig = {
  enabled: true,
  aboutUser: "",
  responseStyle: "",
  memoryNotes: "",
};

export function loadProjects(): ProjectItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_PROJECTS) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function loadCustomPersonalities(): CustomPersonality[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_PERSONALITIES) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function loadGlobalContext(): GlobalContextConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_GLOBAL_CONTEXT) || "null");
    if (raw && typeof raw === "object") {
      return { ...DEFAULT_GLOBAL_CONTEXT, ...raw };
    }
  } catch {
    // ignore invalid json
  }
  return DEFAULT_GLOBAL_CONTEXT;
}

export function resolvePersonalityId(chat: Pick<ChatSession, "persona" | "personalityId">): string {
  if (chat.personalityId) return chat.personalityId;
  return chat.persona === "kawaii" ? "kawaii" : "neutral";
}

export function buildSystemContextBlock(params: {
  chat: ChatSession;
  projects: ProjectItem[];
  personalities: CustomPersonality[];
  globalContext: GlobalContextConfig;
}): string {
  const { chat, projects, personalities, globalContext } = params;
  const sections: string[] = [];

  if (globalContext.enabled) {
    const gcParts: string[] = [];
    if (globalContext.aboutUser.trim()) {
      gcParts.push(`About user: ${globalContext.aboutUser.trim()}`);
    }
    if (globalContext.responseStyle.trim()) {
      gcParts.push(`Preferred style: ${globalContext.responseStyle.trim()}`);
    }
    if (globalContext.memoryNotes.trim()) {
      gcParts.push(`Persistent memory & facts:\n${globalContext.memoryNotes.trim()}`);
    }
    if (gcParts.length > 0) {
      sections.push(`[Global Context & Preferences]\n${gcParts.join("\n")}`);
    }
  }

  const project = chat.projectId ? projects.find((p) => p.id === chat.projectId) : null;
  if (project) {
    const pParts: string[] = [`Project: ${project.name}`];
    if (project.description?.trim()) pParts.push(`Summary: ${project.description.trim()}`);
    if (project.instructions.trim()) {
      pParts.push(`Project Instructions:\n${project.instructions.trim()}`);
    }
    if (project.contextDocs?.length) {
      let budget = 14000;
      const docsOut: string[] = [];
      for (const doc of project.contextDocs) {
        if (budget <= 0) break;
        const snippet = doc.content.slice(0, budget);
        budget -= snippet.length;
        docsOut.push(`--- Document: ${doc.name} ---\n${snippet}`);
      }
      if (docsOut.length > 0) {
        pParts.push(`Project Knowledge Files:\n${docsOut.join("\n\n")}`);
      }
    }
    sections.push(`[Active Project Context]\n${pParts.join("\n\n")}`);
  }

  const pid = resolvePersonalityId(chat);
  const allPersonalities = [...BUILTIN_PERSONALITIES, ...personalities];
  const activePers = allPersonalities.find((p) => p.id === pid);
  if (activePers && activePers.instructions.trim()) {
    sections.push(
      `[Custom Personality: ${activePers.name}${activePers.tone ? ` (${activePers.tone})` : ""}]\n${activePers.instructions.trim()}`,
    );
  }

  if (chat.chatContext?.trim()) {
    sections.push(`[Conversation Context Notes]\n${chat.chatContext.trim()}`);
  }

  return sections.join("\n\n");
}
