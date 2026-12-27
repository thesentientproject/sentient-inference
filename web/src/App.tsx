import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  CalendarDays,
  Check,
  Code2,
  Copy,
  Download,
  FolderKanban,
  Menu,
  Palette,
  PanelLeftOpen,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  SquarePen,
  Volume2,
  Wrench,
  Zap,
} from "lucide-react";
import {
  Attachment,
  ChatMessage,
  ChatSession,
  CustomPersonality,
  GlobalContextConfig,
  ProjectItem,
  SkillInfo,
  ThemeId,
} from "./types";
import {
  BUILTIN_PERSONALITIES,
  STORAGE_GLOBAL_CONTEXT,
  STORAGE_PERSONALITIES,
  STORAGE_PROJECTS,
  buildSystemContextBlock,
  loadCustomPersonalities,
  loadGlobalContext,
  loadProjects,
  resolvePersonalityId,
} from "./lib/workspace";
import {
  ApprovalRequiredError,
  CORE_MODEL_IDS,
  DEFAULT_GATEWAY_URL,
  GatewayError,
  THEMES,
  fetchModels,
  fetchQuota,
  fetchSkills,
  generateImage,
  resumeAgentApproval,
  runAgentLoop,
  streamChatCompletion,
} from "./lib/gateway";
import { AccentColors, DEFAULT_ACCENT, applyAccent, clearAccent, loadAccent } from "./lib/theme";
import { Sidebar } from "./components/Sidebar";
import { Composer } from "./components/Composer";
import { MarkdownBody } from "./components/MarkdownBody";
import { StudioModal, StudioTabId } from "./components/StudioModal";

const STORAGE_CHATS = "sentinel_chats_v2";
const STORAGE_URL = "sentinel_gateway_url";
const STORAGE_TOKEN = "gw_token";
const STORAGE_THEME = "sentinel_theme_v2";

function makeChat(): ChatSession {
  return {
    id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: "New chat",
    model: "auto",
    persona: "kawaii",
    skill: "auto",
    agentic: true,
    messages: [],
    updatedAt: Date.now(),
  };
}

function getGreeting() {
  const hr = new Date().getHours();
  if (hr < 12) return "Good morning";
  if (hr < 18) return "Good afternoon";
  return "Good evening";
}

export function App() {
  const [baseUrl, setBaseUrl] = useState<string>(() => {
    return localStorage.getItem(STORAGE_URL) || DEFAULT_GATEWAY_URL;
  });
  const [token, setToken] = useState<string>(() => {
    try {
      const u = new URL(window.location.href);
      const qTok = u.searchParams.get("token");
      if (qTok) {
        localStorage.setItem(STORAGE_TOKEN, qTok.trim());
        u.searchParams.delete("token");
        window.history.replaceState({}, "", u.pathname + u.search + u.hash);
        return qTok.trim();
      }
    } catch {
      // ignore URL parsing error
    }
    return localStorage.getItem(STORAGE_TOKEN) || "";
  });

  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = localStorage.getItem(STORAGE_THEME) as ThemeId | null;
    return THEMES.some((t) => t.id === saved) ? (saved as ThemeId) : "aurora";
  });
  const [accent, setAccent] = useState<AccentColors>(() => loadAccent());

  const [chats, setChats] = useState<ChatSession[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_CHATS) || "[]");
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch {
      // ignore
    }
    return [makeChat()];
  });
  const [activeId, setActiveId] = useState<string>(() => chats[0]?.id || "");
  const [models, setModels] = useState<string[]>(CORE_MODEL_IDS);
  const [quota, setQuota] = useState<{ percent: number | null; used: number | null; limit: number | null }>({ percent: null, used: null, limit: null });
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>(loadProjects);
  const [personalities, setPersonalities] = useState<CustomPersonality[]>(loadCustomPersonalities);
  const [globalContext, setGlobalContext] = useState<GlobalContextConfig>(loadGlobalContext);
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<string | null>(null);

  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [openDesktopSb, setOpenDesktopSb] = useState(true);
  const [openMobileSb, setOpenMobileSb] = useState(false);
  const [studioTab, setStudioTab] = useState<StudioTabId | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<{
    chatId: string;
    messageId: string;
    runId: string;
    approvalId: string;
    tool: string;
    risk: string;
    argsPreview?: string;
    expiresAt?: string;
    approving?: boolean;
    editing?: boolean;
    editText?: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeId) || chats[0],
    [chats, activeId],
  );

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }

  // Persist chats
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CHATS, JSON.stringify(chats.slice(0, 30)));
    } catch {
      // quota exceeded ignore
    }
  }, [chats]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_PROJECTS, JSON.stringify(projects)); } catch {}
  }, [projects]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_PERSONALITIES, JSON.stringify(personalities)); } catch {}
  }, [personalities]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_GLOBAL_CONTEXT, JSON.stringify(globalContext)); } catch {}
  }, [globalContext]);

  // Apply theme & meta theme-color
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(STORAGE_THEME, theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    const opt = THEMES.find((t) => t.id === theme);
    if (meta && opt) meta.setAttribute("content", opt.metaColor);
  }, [theme]);

  // Dynamic accent palette (persisted; default resets to locked Dark Aurora tokens)
  useEffect(() => {
    if (accent.primary === DEFAULT_ACCENT.primary && accent.secondary === DEFAULT_ACCENT.secondary) {
      clearAccent();
    } else {
      applyAccent(accent);
    }
  }, [accent]);

  // Load models & skills when token/baseUrl changes
  useEffect(() => {
    if (!token) return;
    fetchModels(baseUrl, token).then(setModels);
    fetchSkills(baseUrl, token).then(setSkills);
    fetchQuota(baseUrl, token).then(setQuota).catch(() => {});
  }, [baseUrl, token]);

  // Auto-scroll on message update
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [activeChat?.messages?.length, isStreaming]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        handleNewChat();
      }
      if (e.key === "Escape") {
        setOpenMobileSb(false);
        setStudioTab(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function updateChat(chatId: string, updater: (c: ChatSession) => ChatSession) {
    setChats((prev) => prev.map((c) => (c.id === chatId ? updater(c) : c)));
  }

  function handleNewChat() {
    const nc = makeChat();
    const targetProjId = selectedProjectFilter ?? activeChat?.projectId ?? null;
    const proj = targetProjId ? projects.find((p) => p.id === targetProjId) : null;
    if (activeChat) {
      nc.model = proj?.defaultModel || activeChat.model;
      nc.skill = proj?.defaultSkill || activeChat.skill;
      const persId = proj?.defaultPersonalityId || activeChat.personalityId;
      nc.personalityId = persId;
      nc.persona = persId ? (persId === "kawaii" ? "kawaii" : "off") : activeChat.persona;
      nc.projectId = targetProjId;
      nc.agentic = activeChat.agentic;
    }
    setChats((prev) => [nc, ...prev]);
    setActiveId(nc.id);
    setAttachments([]);
    setInput("");
  }

  function handleDeleteChat(id: string) {
    setChats((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (!next.length) {
        const fresh = makeChat();
        setActiveId(fresh.id);
        return [fresh];
      }
      if (id === activeId) setActiveId(next[0].id);
      return next;
    });
  }

  function cycleTheme() {
    const idx = THEMES.findIndex((t) => t.id === theme);
    const next = THEMES[(idx + 1) % THEMES.length];
    setTheme(next.id);
    notify(`Theme: ${next.label}`);
  }

  async function handleGenerateImage(explicitPrompt?: string) {
    if (!token) {
      setStudioTab("connect");
      notify("Connect your Gateway Token first.");
      return;
    }
    const promptText = (explicitPrompt ?? input).trim();
    if (!promptText) {
      notify("Type an image description (e.g. '/img cyber city at dusk'), then tap /img.");
      return;
    }
    if (!explicitPrompt) setInput("");

    const cid = activeChat.id;
    const uMsg: ChatMessage = {
      id: `m_${Date.now()}_u`,
      role: "user",
      content: `/img ${promptText}`,
      createdAt: Date.now(),
    };
    const aMsgId = `m_${Date.now()}_a`;
    const aMsg: ChatMessage = {
      id: aMsgId,
      role: "assistant",
      content: "Generating image...",
      meta: "FLUX",
      createdAt: Date.now(),
    };

    updateChat(cid, (c) => ({
      ...c,
      title: c.title === "New chat" ? `/img ${promptText.slice(0, 28)}` : c.title,
      messages: [...c.messages, uMsg, aMsg],
      updatedAt: Date.now(),
    }));

    try {
      const res = await generateImage(baseUrl, token, promptText);
      updateChat(cid, (c) => ({
        ...c,
        messages: c.messages.map((m) =>
          m.id === aMsgId ? { ...m, content: promptText, images: [res.dataUrl], meta: res.meta } : m,
        ),
      }));
    } catch (e) {
      updateChat(cid, (c) => ({
        ...c,
        messages: c.messages.map((m) =>
          m.id === aMsgId ? { ...m, content: `Image generation failed: ${(e as Error).message}` } : m,
        ),
      }));
    }
  }

  async function submitPrompt(overrideText?: string, overrideAgentic?: boolean) {
    if (!token) {
      setStudioTab("connect");
      notify("Paste your Gateway Token in Settings to start chatting.");
      return;
    }
    const raw = (overrideText ?? input).trim();
    if (!raw && attachments.length === 0) return;

    if (raw.startsWith("/img ")) {
      setInput("");
      await handleGenerateImage(raw.slice(5).trim());
      return;
    }

    const usedAtts = overrideText ? [] : attachments;
    if (!overrideText) {
      setInput("");
      setAttachments([]);
    }

    const fileTextBlock = usedAtts
      .filter((a) => a.type === "text" && a.text)
      .map((a) => `\n\n[File: ${a.name}]\n${a.text}`)
      .join("");
    const imageUrls = usedAtts
      .filter((a) => a.type === "image" && a.dataUrl)
      .map((a) => a.dataUrl as string);
    const displayContent = (raw || "Analyze attached file/image.").trim();
    const apiTextContent = `${raw}${fileTextBlock}`.trim() || "Analyze the attached image.";

    const cid = activeChat.id;
    const useAgent = (overrideAgentic ?? activeChat.agentic) && imageUrls.length === 0;

    const uMsg: ChatMessage = {
      id: `m_${Date.now()}_u`,
      role: "user",
      content: displayContent,
      images: imageUrls.length ? imageUrls : undefined,
      files: usedAtts.filter((a) => a.type === "text").map((a) => ({ name: a.name })),
      createdAt: Date.now(),
    };
    const aMsgId = `m_${Date.now()}_a`;
    const aMsg: ChatMessage = {
      id: aMsgId,
      role: "assistant",
      content: "",
      meta: useAgent ? "Agentic web tools..." : "Connecting...",
      createdAt: Date.now(),
    };

    const systemContext = buildSystemContextBlock({
      chat: activeChat,
      projects,
      personalities,
      globalContext,
    });
    const effectivePersId = resolvePersonalityId(activeChat);

    const apiMessages = [
      ...(systemContext ? [{ role: "system", content: systemContext }] : []),
      ...activeChat.messages.map((m) => {
        if (m.role === "user" && m.images?.length) {
          return {
            role: "user",
            content: [
              { type: "text", text: m.content },
              ...m.images.map((url) => ({ type: "image_url", image_url: { url } })),
            ],
          };
        }
        return { role: m.role, content: m.content };
      }),
      imageUrls.length
        ? {
            role: "user",
            content: [
              { type: "text", text: apiTextContent },
              ...imageUrls.map((url) => ({ type: "image_url", image_url: { url } })),
            ],
          }
        : { role: "user", content: apiTextContent },
    ];

    updateChat(cid, (c) => ({
      ...c,
      title: c.title === "New chat" ? displayContent.slice(0, 38) : c.title,
      messages: [...c.messages, uMsg, aMsg],
      updatedAt: Date.now(),
    }));

    const controller = new AbortController();
    abortRef.current = controller;
    setIsStreaming(true);

    try {
      if (useAgent) {
        const res = await runAgentLoop(
          baseUrl,
          token,
          {
            skill: activeChat.skill,
            useMcps: activeChat.activeMcps,
            messages: apiMessages,
          },
          controller.signal,
        );
        updateChat(cid, (c) => ({
          ...c,
          messages: c.messages.map((m) =>
            m.id === aMsgId
              ? {
                  ...m,
                  content: res.reply || "",
                  toolTrace: res.toolTrace,
                  meta: `${res.provider || "agent"} / ${res.model || "auto"} · ${res.steps || 1} step(s)`,
                }
              : m,
          ),
        }));
      } else {
        await streamChatCompletion(
          baseUrl,
          token,
          {
            model: activeChat.model,
            persona: effectivePersId === "kawaii" ? "kawaii" : "off",
            skill: activeChat.skill,
            messages: apiMessages,
          },
          {
            onMeta(meta) {
              updateChat(cid, (c) => ({
                ...c,
                messages: c.messages.map((m) => (m.id === aMsgId ? { ...m, meta } : m)),
              }));
            },
            onDelta(textChunk, reasoningChunk) {
              updateChat(cid, (c) => ({
                ...c,
                messages: c.messages.map((m) =>
                  m.id === aMsgId
                    ? {
                        ...m,
                        content: m.content + textChunk,
                        reasoning: (m.reasoning || "") + reasoningChunk,
                      }
                    : m,
                ),
              }));
            },
          },
          controller.signal,
        );
      }
    } catch (e) {
      if (useAgent && e instanceof ApprovalRequiredError) {
        setPendingApproval(approvalCardState(e, cid, aMsgId));
      } else if ((e as Error).name !== "AbortError") {
        updateChat(cid, (c) => ({
          ...c,
          messages: c.messages.map((m) =>
            m.id === aMsgId ? { ...m, content: `Error: ${(e as Error).message}` } : m,
          ),
        }));
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
    }
  }

  function approvalCardState(e: ApprovalRequiredError, chatId: string, messageId: string) {
    return {
      chatId,
      messageId,
      runId: e.runId,
      approvalId: e.approval.id,
      tool: e.approval.tool,
      risk: e.approval.risk,
      argsPreview: e.approval.args_preview,
      expiresAt: e.approval.expires_at,
    };
  }

  async function decideApproval(decision: "approve" | "deny", editedArgs?: Record<string, unknown>) {
    if (!pendingApproval || pendingApproval.approving) return;
    const { chatId, messageId, runId, approvalId } = pendingApproval;
    setPendingApproval((p) => (p ? { ...p, approving: true } : p));
    const controller = new AbortController();
    abortRef.current = controller;
    setIsStreaming(true);
    try {
      const res = await resumeAgentApproval(
        baseUrl,
        token,
        { runId, approvalId, decision, editedArgs },
        controller.signal,
      );
      updateChat(chatId, (c) => ({
        ...c,
        messages: c.messages.map((m) =>
          m.id === messageId
            ? {
                ...m,
                content: res.reply || m.content,
                toolTrace: res.toolTrace,
                meta: `${res.provider || "agent"} / ${res.model || "auto"} · ${res.steps || 1} step(s)`,
              }
            : m,
        ),
      }));
      setPendingApproval(null);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      if (e instanceof ApprovalRequiredError) {
        setPendingApproval(approvalCardState(e, chatId, messageId));
      } else if (
        e instanceof GatewayError &&
        ["approval_expired", "run_not_found", "already_claimed", "approval_mismatch", "unknown_outcome"].includes(e.code || "")
      ) {
        updateChat(chatId, (c) => ({
          ...c,
          messages: c.messages.map((m) =>
            m.id === messageId ? { ...m, content: `Approval unavailable: ${e.message}` } : m,
          ),
        }));
        setPendingApproval(null);
      } else {
        notify(`Approval: ${(e as Error).message}`);
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
      setPendingApproval((p) => (p ? { ...p, approving: false } : p));
    }
  }

  function speak(text: string) {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(text.slice(0, 1500)));
    }
  }

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden">
      <Sidebar
        openDesktop={openDesktopSb}
        openMobile={openMobileSb}
        onCloseMobile={() => setOpenMobileSb(false)}
        onToggleDesktop={() => setOpenDesktopSb((v) => !v)}
        chats={chats}
        activeId={activeChat.id}
        onSelectChat={setActiveId}
        onNewChat={handleNewChat}
        onDeleteChat={handleDeleteChat}
        theme={theme}
        onCycleTheme={cycleTheme}
        connected={Boolean(token)}
        onOpenStudio={(t) => setStudioTab(t)}
        projects={projects}
        selectedProjectId={selectedProjectFilter}
        onSelectProjectFilter={setSelectedProjectFilter}
      />

      <main className="flex-1 flex flex-col min-w-0 h-full relative">
        {/* Clean Minimal Top Bar (Claude / ChatGPT rhythm) */}
        <header
          className="compact-topbar flex items-center justify-between px-3 sm:px-5 py-2.5 shrink-0 border-b backdrop-blur-md"
          style={{
            borderColor: "var(--border)",
            paddingTop: "max(10px, env(safe-area-inset-top))",
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setOpenMobileSb(true)}
              className="lg:hidden p-2 rounded-xl hover:bg-[var(--surface-hover)]"
              style={{ color: "var(--text)" }}
              title="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            {!openDesktopSb && (
              <button
                type="button"
                onClick={() => setOpenDesktopSb(true)}
                className="hidden lg:inline-flex p-2 rounded-xl hover:bg-[var(--surface-hover)]"
                style={{ color: "var(--muted)" }}
                title="Expand sidebar"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}

            {/* Model Pill with Quota Ring */}
            <div
              className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-2xl border backdrop-blur-md"
              style={{ background: "var(--surface)", borderColor: "var(--border)" }}
            >
              <Sparkles className="w-4 h-4 shrink-0 text-[var(--accent)]" />
              <select
                value={activeChat.model}
                onChange={(e) =>
                  updateChat(activeChat.id, (c) => ({ ...c, model: e.target.value }))
                }
                className="bg-transparent text-[13.5px] font-medium outline-none max-w-[150px] sm:max-w-[210px] truncate cursor-pointer"
                style={{ color: "var(--text)" }}
                title="Select AI Model or Smart Group"
              >
                {models.map((m) => (
                  <option key={m} value={m} style={{ background: "var(--surface)" }}>
                    {m === "auto" ? "Sentient-1 Pro" : m}
                  </option>
                ))}
              </select>
              <span
                className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
                style={{ background: "rgba(52, 211, 153, 0.14)", color: "var(--ok)" }}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--ok)]" />
                {activeChat.model === "paid" ? "Paid" : "Free"}
              </span>
              <svg width="30" height="30" viewBox="0 0 36 36" className="shrink-0" aria-label="Quota usage">
                <defs>
                  <linearGradient id="quotaGradient" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="var(--accent, #8b5cf6)" />
                    <stop offset="100%" stopColor="var(--accent-cyan, #22d3ee)" />
                  </linearGradient>
                </defs>
                <circle cx="18" cy="18" r="14" fill="none" stroke="var(--border-strong)" strokeWidth="3" />
                <circle
                  cx="18"
                  cy="18"
                  r="14"
                  fill="none"
                  stroke="url(#quotaGradient)"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeDasharray={`${2 * Math.PI * 14}`}
                  strokeDashoffset={`${2 * Math.PI * 14 * (1 - (quota.percent ?? 0) / 100)}`}
                  transform="rotate(-90 18 18)"
                />
                <text
                  x="18"
                  y="21.5"
                  textAnchor="middle"
                  fill="var(--text)"
                  fontSize="9"
                  fontWeight="600"
                >
                  {quota.percent === null ? "--" : `${quota.percent}%`}
                </text>
              </svg>
              {quota.limit !== null && (
                <span className="hidden md:inline text-[11px]" style={{ color: "var(--muted)" }}>
                  {quota.used} / {quota.limit}
                </span>
              )}
            </div>

            {projects.length > 0 && (
              <button
                type="button"
                onClick={() => setStudioTab("projects")}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs max-w-[150px] truncate transition"
                style={{
                  background: activeChat.projectId ? "var(--accent-soft)" : "var(--surface)",
                  borderColor: activeChat.projectId ? "var(--accent)" : "var(--border)",
                  color: activeChat.projectId ? "var(--accent)" : "var(--muted)",
                }}
                title="Project Workspace & Context"
              >
                <FolderKanban className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {projects.find((p) => p.id === activeChat.projectId)?.name || "No Project"}
                </span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-2xl border text-xs font-medium"
              style={{ background: "var(--surface)", borderColor: "var(--border)" }}
              title="Agent runtime status"
            >
              <span
                className={`w-2 h-2 rounded-full ${isStreaming ? "bg-[var(--accent-cyan,#22d3ee)] pulse-glow" : "bg-[var(--ok)]"}`}
              />
              <span style={{ color: "var(--text-soft)" }}>{isStreaming ? "Live" : "Idle"}</span>
            </span>
            <button
              type="button"
              onClick={handleNewChat}
              className="p-2 rounded-xl border sm:hidden"
              style={{
                background: "var(--surface)",
                borderColor: "var(--border)",
                color: "var(--text)",
              }}
              title="New chat"
            >
              <SquarePen className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setStudioTab("telemetry")}
              className="p-2 rounded-xl border hover:opacity-85 transition"
              style={{
                background: "var(--surface)",
                borderColor: "var(--border)",
                color: "var(--text-soft)",
              }}
              title="Telemetry, Debug Logs & Full Sync"
            >
              <Activity className="w-4 h-4" style={{ color: "var(--accent)" }} />
            </button>
            <button
              type="button"
              onClick={cycleTheme}
              className="p-2 rounded-xl border hover:opacity-85 transition"
              style={{
                background: "var(--surface)",
                borderColor: "var(--border)",
                color: "var(--text-soft)",
              }}
              title="Switch Theme"
            >
              <Palette className="w-4 h-4" style={{ color: "var(--accent)" }} />
            </button>
            <button
              type="button"
              onClick={() => setStudioTab("connect")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition hover:opacity-90"
              style={{
                background: token ? "var(--surface)" : "var(--accent)",
                borderColor: token ? "var(--border)" : "transparent",
                color: token ? "var(--text)" : "var(--accent-ink)",
              }}
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{token ? "Studio" : "Connect Token"}</span>
            </button>
          </div>
        </header>

        {/* Non-blocking Toast */}
        {toast && (
          <div className="fixed top-16 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-full border text-xs font-medium shadow-xl"
            style={{
              background: "var(--surface)",
              borderColor: "var(--accent)",
              color: "var(--text)",
            }}
          >
            {toast}
          </div>
        )}

        {/* Messages Scroll Viewport OR Professional Hero */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 sm:px-6">
          {activeChat.messages.length === 0 ? (
            <div className="min-h-full flex flex-col items-center justify-center py-10 max-w-[800px] mx-auto text-center">
              <div
                className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border text-xs font-medium mb-5 backdrop-blur-md"
                style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text-soft)" }}
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                {getGreeting()}
              </div>
              <h1 className="font-semibold text-[2.4rem] sm:text-[3.5rem] tracking-tight mb-3 leading-tight fade-in">
                How can I help you today?
              </h1>
              <p className="text-[15px] mb-9 max-w-[520px] leading-relaxed fade-in" style={{ color: "var(--muted)", animationDelay: "0.1s" }}>
                Your companion for thinking, building and getting things done — powered by the agent you choose.
              </p>

              {/* Suggestion Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 w-full max-w-[860px] fade-in" style={{ animationDelay: "0.2s" }}>
                {[
                  {
                    title: "Plan my week",
                    desc: "Turn goals into a clear schedule.",
                    prompt: "Help me plan my week around my top goals",
                    icon: CalendarDays,
                    tint: "#8b5cf6",
                  },
                  {
                    title: "Research & summarize",
                    desc: "Search the web and distill key points.",
                    prompt: "Research the latest on AI agent runtimes and summarize the key points",
                    icon: Search,
                    tint: "#38bdf8",
                  },
                  {
                    title: "Build something",
                    desc: "Write, code and debug with agents.",
                    prompt: "Build a small todo app and explain the architecture",
                    icon: Code2,
                    tint: "#a78bfa",
                  },
                  {
                    title: "Automate a task",
                    desc: "Let agents handle repetitive steps.",
                    prompt: "Draft an automation plan for triaging my inbox",
                    icon: Zap,
                    tint: "#22d3ee",
                  },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.title}
                      type="button"
                      onClick={() => submitPrompt(card.prompt, true)}
                      className="glass-panel p-4 text-left transition hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)]"
                    >
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center mb-3"
                        style={{ background: `${card.tint}22`, color: card.tint }}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="font-medium text-[13.5px] leading-tight" style={{ color: "var(--text)" }}>
                        {card.title}
                      </div>
                      <div className="text-[12px] leading-snug mt-1" style={{ color: "var(--muted)" }}>
                        {card.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="mx-auto w-full max-w-[780px] py-6 space-y-7">
              {activeChat.messages.map((msg, idx) =>
                msg.role === "user" ? (
                  <div key={msg.id} className="flex justify-end">
                    <div
                      className="max-w-[88%] sm:max-w-[78%] rounded-2xl rounded-br-md px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap break-words"
                      style={{
                        background: "var(--user-pill)",
                        border: "1px solid var(--border)",
                        color: "var(--text)",
                      }}
                    >
                      {msg.images && msg.images.length > 0 && (
                        <div className="flex flex-wrap gap-2 mb-2">
                          {msg.images.map((src, i) => (
                            <img
                              key={i}
                              src={src}
                              alt="Attached"
                              className="max-h-56 rounded-xl border"
                              style={{ borderColor: "var(--border)" }}
                            />
                          ))}
                        </div>
                      )}
                      {msg.files && msg.files.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mb-1.5 text-xs opacity-80">
                          {msg.files.map((f, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded-md border"
                              style={{ borderColor: "var(--border)" }}
                            >
                              📄 {f.name}
                            </span>
                          ))}
                        </div>
                      )}
                      {msg.content}
                    </div>
                  </div>
                ) : (
                  <div key={msg.id} className="flex gap-3 sm:gap-4 items-start">
                    <img
                      src="./assets/logo-mark.png"
                      alt="Sentient"
                      className="w-6 h-6 shrink-0 mt-0.5 drop-shadow-[0_0_10px_rgba(0,180,255,0.3)]"
                    />
                    <div className="flex-1 min-w-0">
                      {/* Agent Process Timeline */}
                      {msg.toolTrace && msg.toolTrace.length > 0 && (
                        <div className="glass-panel mb-3 overflow-hidden" style={{ borderRadius: "var(--card-radius)" }}>
                          <div
                            className="flex items-center justify-between px-4 py-2.5 border-b"
                            style={{ borderColor: "var(--border)" }}
                          >
                            <div className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: "var(--text)" }}>
                              <Sparkles className="w-4 h-4 text-[var(--accent)]" />
                              Agent process
                            </div>
                            <span className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: "var(--muted)" }}>
                              <span className="w-1.5 h-1.5 rounded-full bg-[var(--ok)]" />
                              {isStreaming && idx === activeChat.messages.length - 1 ? "Live" : "Complete"}
                            </span>
                          </div>
                          <div className="divide-y" style={{ borderColor: "var(--border)" }}>
                            {msg.toolTrace.map((t, i) => (
                              <div key={i} className="flex items-center gap-3 px-4 py-2.5 text-[12.5px]">
                                <span
                                  className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                                  style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                                >
                                  <Wrench className="w-3.5 h-3.5" />
                                </span>
                                <span className="font-medium truncate" style={{ color: "var(--text-soft)" }}>
                                  {t.tool}
                                </span>
                                <span className="ml-auto shrink-0" style={{ color: "var(--muted)" }}>
                                  {t.durationMs ? `${t.durationMs}ms` : t.ok === false ? "Failed" : "Done"}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Generated Images */}
                      {msg.images && msg.images.length > 0 && (
                        <div className="space-y-2 mb-3">
                          {msg.images.map((src, i) => (
                            <div key={i} className="relative inline-block">
                              <img
                                src={src}
                                alt={msg.content}
                                className="max-w-full max-h-[420px] rounded-2xl border shadow-lg"
                                style={{ borderColor: "var(--border)" }}
                              />
                              <a
                                href={src}
                                download={`sentinel_${Date.now()}.png`}
                                className="absolute bottom-2.5 right-2.5 p-2 rounded-full bg-black/65 text-white hover:bg-black/85 transition"
                                title="Download image"
                              >
                                <Download className="w-4 h-4" />
                              </a>
                            </div>
                          ))}
                        </div>
                      )}

                      <MarkdownBody content={msg.content} reasoning={msg.reasoning} />

                      {/* Quiet Message Actions */}
                      <div
                        className="flex flex-wrap items-center gap-2 mt-2.5 text-[11.5px]"
                        style={{ color: "var(--muted)" }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(msg.content);
                            setCopiedMsgId(msg.id);
                            setTimeout(() => setCopiedMsgId(null), 1300);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--surface-hover)] transition"
                        >
                          {copiedMsgId === msg.id ? (
                            <Check className="w-3.5 h-3.5 text-[var(--ok)]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedMsgId === msg.id ? "Copied" : "Copy"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => speak(msg.content)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--surface-hover)] transition"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                          <span>Read</span>
                        </button>
                        {idx === activeChat.messages.length - 1 && !isStreaming && (
                          <button
                            type="button"
                            onClick={() => {
                              const prevUser = activeChat.messages[idx - 1];
                              if (prevUser?.role === "user") {
                                updateChat(activeChat.id, (c) => ({
                                  ...c,
                                  messages: c.messages.slice(0, -2),
                                }));
                                submitPrompt(prevUser.content);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-[var(--surface-hover)] transition"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Retry</span>
                          </button>
                        )}
                        {msg.meta && <span className="opacity-70 ml-auto">{msg.meta}</span>}
                      </div>
                    </div>
                  </div>
                ),
              )}
            </div>
          )}

          {pendingApproval && pendingApproval.chatId === activeChat.id && (
            <div
              className="glass-panel mx-auto mt-4 max-w-3xl p-4 space-y-3"
              style={{ borderColor: "color-mix(in srgb, var(--warn) 55%, transparent)", borderRadius: "var(--card-radius)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[var(--warn)]">Approval required</span>
                <span className="text-xs rounded-md px-2 py-0.5 border" style={{ borderColor: "var(--border)" }}>
                  {pendingApproval.tool} · {pendingApproval.risk}
                </span>
              </div>
              {pendingApproval.argsPreview && (
                <pre
                  className="text-xs overflow-x-auto rounded-lg p-2.5 border"
                  style={{ borderColor: "var(--border)", background: "var(--bg)" }}
                >
                  {pendingApproval.argsPreview}
                </pre>
              )}
              {pendingApproval.editing && (
                <textarea
                  value={pendingApproval.editText || ""}
                  onChange={(e) => setPendingApproval((p) => (p ? { ...p, editText: e.target.value } : p))}
                  rows={3}
                  placeholder='Edited tool arguments as JSON, e.g. {"path":"safe.txt"}'
                  className="w-full text-xs rounded-lg p-2.5 border font-mono"
                  style={{ borderColor: "var(--border)", background: "var(--bg)", color: "var(--text)" }}
                />
              )}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  disabled={pendingApproval.approving}
                  onClick={() => {
                    let edited: Record<string, unknown> | undefined;
                    if (pendingApproval.editing && pendingApproval.editText !== pendingApproval.argsPreview) {
                      try {
                        const parsed = JSON.parse(pendingApproval.editText || "{}");
                        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                          notify("Edited args must be a JSON object");
                          return;
                        }
                        edited = parsed as Record<string, unknown>;
                      } catch {
                        notify("Edited args must be valid JSON");
                        return;
                      }
                    }
                    void decideApproval("approve", edited);
                  }}
                  className="px-3 py-1.5 rounded-lg font-medium text-white bg-teal-600 hover:bg-teal-500 disabled:opacity-50"
                >
                  {pendingApproval.approving ? "Working…" : "Approve"}
                </button>
                <button
                  type="button"
                  disabled={pendingApproval.approving}
                  onClick={() => void decideApproval("deny")}
                  className="px-3 py-1.5 rounded-lg font-medium text-white bg-red-600 hover:bg-red-500 disabled:opacity-50"
                >
                  Deny
                </button>
                <button
                  type="button"
                  disabled={pendingApproval.approving}
                  onClick={() => setPendingApproval((p) => (p ? { ...p, editing: !p.editing, editText: p.editText || p.argsPreview || "{}" } : p))}
                  className="px-3 py-1.5 rounded-lg border hover:bg-[var(--surface-hover)] disabled:opacity-50"
                  style={{ borderColor: "var(--border)" }}
                >
                  {pendingApproval.editing ? "Cancel edit" : "Edit args"}
                </button>
                {pendingApproval.expiresAt && (
                  <span className="ml-auto opacity-70">Expires {pendingApproval.expiresAt}</span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Floating Rounded Pill Composer */}
        <Composer
          input={input}
          setInput={setInput}
          attachments={attachments}
          setAttachments={setAttachments}
          isStreaming={isStreaming}
          agentic={activeChat.agentic}
          onToggleAgentic={() =>
            updateChat(activeChat.id, (c) => ({ ...c, agentic: !c.agentic }))
          }
          personalityId={resolvePersonalityId(activeChat)}
          personalities={[...BUILTIN_PERSONALITIES, ...personalities]}
          onChangePersonality={(pid) =>
            updateChat(activeChat.id, (c) => ({
              ...c,
              personalityId: pid,
              persona: pid === "kawaii" ? "kawaii" : "off",
            }))
          }
          hasContextActive={Boolean(
            activeChat.projectId ||
              activeChat.chatContext?.trim() ||
              (globalContext.enabled &&
                (globalContext.aboutUser.trim() ||
                  globalContext.responseStyle.trim() ||
                  globalContext.memoryNotes.trim())),
          )}
          onOpenContext={() => setStudioTab("projects")}
          skill={activeChat.skill}
          onChangeSkill={(s) =>
            updateChat(activeChat.id, (c) => ({ ...c, skill: s }))
          }
          skills={skills}
          pinnedMcpCount={(activeChat.activeMcps || []).length}
          onOpenExtensions={() => setStudioTab("extensions")}
          onSend={() => submitPrompt()}
          onStop={() => abortRef.current?.abort()}
          onGenerateImage={() => handleGenerateImage()}
          onNotify={notify}
        />
      </main>

      <StudioModal
        openTab={studioTab}
        onClose={() => setStudioTab(null)}
        baseUrl={baseUrl}
        token={token}
        onSaveConnection={(url, tok) => {
          const cleanUrl = url || DEFAULT_GATEWAY_URL;
          setBaseUrl(cleanUrl);
          setToken(tok);
          localStorage.setItem(STORAGE_URL, cleanUrl);
          localStorage.setItem(STORAGE_TOKEN, tok);
        }}
        theme={theme}
        onSelectTheme={setTheme}
        accent={accent}
        onChangeAccent={setAccent}
        activeMcps={activeChat.activeMcps || []}
        onToggleChatMcp={(mcpId) =>
          updateChat(activeChat.id, (c) => {
            const cur = c.activeMcps || [];
            return {
              ...c,
              activeMcps: cur.includes(mcpId) ? cur.filter((x) => x !== mcpId) : [...cur, mcpId],
            };
          })
        }
        onExtensionsUpdated={() => {
          if (token) fetchSkills(baseUrl, token).then(setSkills);
        }}
        projects={projects}
        onSaveProject={(proj) =>
          setProjects((prev) => {
            const exists = prev.some((p) => p.id === proj.id);
            return exists ? prev.map((p) => (p.id === proj.id ? proj : p)) : [proj, ...prev];
          })
        }
        onDeleteProject={(pid) => {
          setProjects((prev) => prev.filter((p) => p.id !== pid));
          setChats((prev) =>
            prev.map((c) => (c.projectId === pid ? { ...c, projectId: null } : c)),
          );
          if (selectedProjectFilter === pid) setSelectedProjectFilter(null);
        }}
        personalities={personalities}
        onSavePersonality={(pers) =>
          setPersonalities((prev) => {
            const exists = prev.some((p) => p.id === pers.id);
            return exists ? prev.map((p) => (p.id === pers.id ? pers : p)) : [pers, ...prev];
          })
        }
        onDeletePersonality={(persId) =>
          setPersonalities((prev) => prev.filter((p) => p.id !== persId))
        }
        globalContext={globalContext}
        onChangeGlobalContext={setGlobalContext}
        activeChat={activeChat}
        onAssignProject={(pid) => {
          const proj = pid ? projects.find((p) => p.id === pid) : null;
          updateChat(activeChat.id, (c) => ({
            ...c,
            projectId: pid,
            ...(proj?.defaultModel ? { model: proj.defaultModel } : {}),
            ...(proj?.defaultSkill ? { skill: proj.defaultSkill } : {}),
            ...(proj?.defaultPersonalityId
              ? {
                  personalityId: proj.defaultPersonalityId,
                  persona: proj.defaultPersonalityId === "kawaii" ? "kawaii" : "off",
                }
              : {}),
          }));
        }}
        onSelectPersonality={(pid) =>
          updateChat(activeChat.id, (c) => ({
            ...c,
            personalityId: pid,
            persona: pid === "kawaii" ? "kawaii" : "off",
          }))
        }
        onChangeChatContext={(text) =>
          updateChat(activeChat.id, (c) => ({ ...c, chatContext: text }))
        }
        models={models}
        skills={skills}
        onNotify={notify}
      />
    </div>
  );
}
export default App;
