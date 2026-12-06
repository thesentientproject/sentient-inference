import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Image,
  ImageBackground,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { StatusBar } from "expo-status-bar";
import * as ImagePicker from "expo-image-picker";
import * as Speech from "expo-speech";
import {
  ArrowUp,
  Brain,
  ChevronDown,
  ClipboardList,
  FolderKanban,
  Globe,
  Hammer,
  Image as ImageIcon,
  Menu,
  MessageSquare,
  Palette,
  Paperclip,
  Plug,
  Settings,
  Square,
  Terminal as TerminalIcon,
} from "lucide-react-native";
import {
  AgentMode,
  ChatMessage,
  ChatSession,
  CustomPersonality,
  GlobalContextConfig,
  ProjectItem,
  SkillInfo,
  TerminalEntry,
  ThemeId,
  WorkspaceView,
} from "./src/types";
import { THEME_LIST, getPalette } from "./src/themes";
import {
  BUILTIN_PERSONALITIES,
  CORE_MODELS,
  DEFAULT_GATEWAY_URL,
  buildSystemContext,
  fetchModels,
  fetchSkills,
  generateImage,
  streamChatCompletionXhr,
} from "./src/lib/gateway";
import { runToolAgentTurn } from "./src/lib/agentRunner";
import { buildCompactedApiMessages, estimateMessageTokens } from "./src/lib/contextCompactor";
import { undoCheckpoint } from "./src/lib/terminal";
import { SidebarDrawer, StudioTabId } from "./src/components/SidebarDrawer";
import { MessageBubble } from "./src/components/MessageBubble";
import { StudioSheetModal } from "./src/components/StudioSheetModal";
import { LoginScreen } from "./src/components/LoginScreen";
import { BrowserPane } from "./src/components/BrowserPane";
import { TerminalPane } from "./src/components/TerminalPane";

const K_CHATS = "sentient_rn_chats_v1";
const K_URL = "sentient_rn_url";
const K_TOKEN = "sentient_rn_token";
const K_THEME = "sentient_rn_theme";
const K_PROJ = "sentient_rn_projects";
const K_PERS = "sentient_rn_personalities";
const K_GCTX = "sentient_rn_gctx";

function makeChat(projectId: string | null = null): ChatSession {
  return {
    id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: "New chat",
    model: "auto",
    mode: "build",
    personalityId: "kawaii",
    projectId,
    skill: "auto",
    activeMcps: [],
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

export default function App() {
  return (
    <SafeAreaProvider>
      <SentinelMobileApp />
    </SafeAreaProvider>
  );
}

function SentinelMobileApp() {
  const [baseUrl, setBaseUrl] = useState(DEFAULT_GATEWAY_URL);
  const [token, setToken] = useState("");
  const [themeId, setThemeId] = useState<ThemeId>("claude-dark");
  const [chats, setChats] = useState<ChatSession[]>([makeChat()]);
  const [activeId, setActiveId] = useState("");
  const [models, setModels] = useState<string[]>(CORE_MODELS);
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [personalities, setPersonalities] = useState<CustomPersonality[]>([]);
  const [globalCtx, setGlobalCtx] = useState<GlobalContextConfig>({
    enabled: true,
    aboutUser: "",
    responseStyle: "",
    memoryNotes: "",
  });
  const [projFilter, setProjFilter] = useState<string | null>(null);

  const [input, setInput] = useState("");
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [showLogin, setShowLogin] = useState(true);
  const [studioTab, setStudioTab] = useState<StudioTabId | null>(null);
  const [pickerMode, setPickerMode] = useState<"model" | "skill" | "personality" | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceView>("chat");
  const [browserUrl, setBrowserUrl] = useState("https://duckduckgo.com");
  const [terminalLogs, setTerminalLogs] = useState<TerminalEntry[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const abortRef = useRef<(() => void) | null>(null);
  const approvalResolversRef = useRef<Map<string, (ok: boolean) => void>>(new Map());
  const scrollRef = useRef<ScrollView>(null);

  const palette = useMemo(() => getPalette(themeId), [themeId]);
  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeId) || chats[0],
    [chats, activeId],
  );

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3000);
  }

  // Hydrate persisted state once
  useEffect(() => {
    (async () => {
      try {
        const [u, t, th, ch, pr, ps, gc] = await Promise.all([
          AsyncStorage.getItem(K_URL),
          AsyncStorage.getItem(K_TOKEN),
          AsyncStorage.getItem(K_THEME),
          AsyncStorage.getItem(K_CHATS),
          AsyncStorage.getItem(K_PROJ),
          AsyncStorage.getItem(K_PERS),
          AsyncStorage.getItem(K_GCTX),
        ]);
        if (u) setBaseUrl(u);
        if (t) {
          setToken(t);
          setShowLogin(false);
        }
        if (th && THEME_LIST.some((x) => x.id === th)) setThemeId(th as ThemeId);
        if (ch) {
          const parsed = JSON.parse(ch);
          if (Array.isArray(parsed) && parsed.length) {
            const normalized = parsed.map((c: Partial<ChatSession>) => ({
              ...makeChat(),
              ...c,
              activeMcps: Array.isArray(c?.activeMcps) ? c.activeMcps : [],
              messages: Array.isArray(c?.messages) ? c.messages : [],
            }));
            setChats(normalized);
            setActiveId(normalized[0].id);
          }
        }
        if (pr) setProjects(JSON.parse(pr) || []);
        if (ps) setPersonalities(JSON.parse(ps) || []);
        if (gc) setGlobalCtx((cur) => ({ ...cur, ...JSON.parse(gc) }));
      } catch {
        // ignore hydration errors
      } finally {
        setHydrated(true);
      }
    })();
  }, []);

  useEffect(() => {
    AsyncStorage.setItem(K_CHATS, JSON.stringify(chats.slice(0, 30))).catch(() => {});
  }, [chats]);
  useEffect(() => {
    AsyncStorage.setItem(K_THEME, themeId).catch(() => {});
  }, [themeId]);
  useEffect(() => {
    AsyncStorage.setItem(K_PROJ, JSON.stringify(projects)).catch(() => {});
  }, [projects]);
  useEffect(() => {
    AsyncStorage.setItem(K_PERS, JSON.stringify(personalities)).catch(() => {});
  }, [personalities]);
  useEffect(() => {
    AsyncStorage.setItem(K_GCTX, JSON.stringify(globalCtx)).catch(() => {});
  }, [globalCtx]);

  useEffect(() => {
    if (!token) return;
    fetchModels(baseUrl, token).then(setModels);
    fetchSkills(baseUrl, token).then(setSkills);
  }, [baseUrl, token]);

  function updateChat(cid: string, updater: (c: ChatSession) => ChatSession) {
    setChats((prev) => prev.map((c) => (c.id === cid ? updater(c) : c)));
  }

  function handleNewChat() {
    const pid = projFilter ?? activeChat?.projectId ?? null;
    const proj = pid ? projects.find((p) => p.id === pid) : null;
    const nc = makeChat(pid);
    if (proj?.defaultModel) nc.model = proj.defaultModel;
    if (proj?.defaultSkill) nc.skill = proj.defaultSkill;
    if (proj?.defaultPersonalityId) nc.personalityId = proj.defaultPersonalityId;
    setChats((prev) => [nc, ...prev]);
    setActiveId(nc.id);
    setInput("");
    setPendingImages([]);
  }

  async function pickImage() {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      base64: true,
      quality: 0.75,
    });
    if (!res.canceled && res.assets?.[0]?.base64) {
      const a = res.assets[0];
      const mime = a.mimeType || "image/jpeg";
      setPendingImages((prev) => [...prev, `data:${mime};base64,${a.base64}`]);
    }
  }

  async function handleGenerateImage() {
    if (!token) {
      setShowLogin(true);
      return;
    }
    const prompt = input.trim();
    if (!prompt) {
      notify("Type an image prompt first");
      return;
    }
    setInput("");
    const cid = activeChat.id;
    const uMsg: ChatMessage = { id: `u_${Date.now()}`, role: "user", content: `/img ${prompt}`, createdAt: Date.now() };
    const aId = `a_${Date.now()}`;
    const aMsg: ChatMessage = { id: aId, role: "assistant", content: "Generating image...", createdAt: Date.now() };
    updateChat(cid, (c) => ({ ...c, messages: [...c.messages, uMsg, aMsg], updatedAt: Date.now() }));
    try {
      const pic = await generateImage(baseUrl, token, prompt);
      updateChat(cid, (c) => ({
        ...c,
        messages: c.messages.map((m) =>
          m.id === aId ? { ...m, content: `Generated image for: *${prompt}*`, images: [pic.dataUrl], meta: "FLUX" } : m,
        ),
      }));
    } catch (e) {
      updateChat(cid, (c) => ({
        ...c,
        messages: c.messages.map((m) => (m.id === aId ? { ...m, content: `Error: ${(e as Error).message}` } : m)),
      }));
    }
  }

  async function submitPrompt(overrideText?: string, overrideAgentic?: boolean, overrideMode?: AgentMode) {
    if (!token) {
      setShowLogin(true);
      notify("Sign in with your server endpoint & token first");
      return;
    }
    const raw = (overrideText ?? input).trim();
    const imgs = overrideText ? [] : pendingImages;
    if (!raw && !imgs.length) return;
    if (isStreaming) return;

    if (!overrideText) {
      setInput("");
      setPendingImages([]);
    }

    const cid = activeChat.id;
    const activeMode: AgentMode = overrideMode ?? activeChat.mode ?? "build";
    const useTools = (overrideAgentic ?? activeChat.agentic) && imgs.length === 0;
    const uMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      content: raw || "Analyze attached image.",
      images: imgs.length ? imgs : undefined,
      createdAt: Date.now(),
    };
    const aId = `a_${Date.now()}`;
    const aMsg: ChatMessage = {
      id: aId,
      role: "assistant",
      content: "",
      meta: useTools
        ? `${activeMode === "plan" ? "Plan Mode" : "Build Mode"} · running tools...`
        : "Streaming...",
      createdAt: Date.now(),
    };

    const sysCtx = buildSystemContext(activeChat, projects, personalities, globalCtx);
    const compacted = buildCompactedApiMessages(activeChat.messages, sysCtx, 12000);
    if (compacted.compacted) notify(`ReCAP compacted history (~${compacted.estimatedTokens} tok)`);
    const apiMsgs: Array<{ role: string; content: unknown }> = [
      ...compacted.messages,
      imgs.length
        ? {
            role: "user",
            content: [
              { type: "text", text: raw || "Analyze the attached image." },
              ...imgs.map((url) => ({ type: "image_url", image_url: { url } })),
            ],
          }
        : { role: "user", content: raw },
    ];

    updateChat(cid, (c) => ({
      ...c,
      title: c.title === "New chat" ? (raw || "Image analysis").slice(0, 36) : c.title,
      messages: [...c.messages, uMsg, aMsg],
      updatedAt: Date.now(),
    }));
    setWorkspace("chat");
    setIsStreaming(true);

    try {
      if (imgs.length === 0) {
        const res = await runToolAgentTurn(
          {
            baseUrl,
            token,
            model: activeChat.model,
            persona: activeChat.personalityId === "kawaii" ? "kawaii" : "off",
            skill: activeChat.skill,
            mode: activeMode,
            messages: apiMsgs,
            agentic: useTools,
          },
          {
            onDelta(text, reasoning, meta) {
              updateChat(cid, (c) => ({
                ...c,
                messages: c.messages.map((m) =>
                  m.id === aId ? { ...m, content: text, reasoning, ...(meta ? { meta } : {}) } : m,
                ),
              }));
            },
            onToolTrace(toolTrace) {
              updateChat(cid, (c) => ({
                ...c,
                messages: c.messages.map((m) => (m.id === aId ? { ...m, toolTrace } : m)),
              }));
            },
            onPlan(plan) {
              updateChat(cid, (c) => ({
                ...c,
                messages: c.messages.map((m) => (m.id === aId ? { ...m, plan } : m)),
              }));
            },
            onTerminalLog(entry) {
              setTerminalLogs((prev) => [...prev.slice(-80), entry]);
            },
            onRequestApproval(approval) {
              updateChat(cid, (c) => ({
                ...c,
                messages: c.messages.map((m) => (m.id === aId ? { ...m, pendingApproval: approval } : m)),
              }));
              return new Promise<boolean>((resolve) => {
                approvalResolversRef.current.set(approval.id, resolve);
              });
            },
            onCancelApproval() {
              for (const [aid, fn] of approvalResolversRef.current.entries()) {
                fn(false);
                approvalResolversRef.current.delete(aid);
              }
              updateChat(cid, (c) => ({
                ...c,
                messages: c.messages.map((m) => (m.id === aId ? { ...m, pendingApproval: undefined } : m)),
              }));
            },
            registerAbort(fn) {
              abortRef.current = fn;
            },
          },
        );
        updateChat(cid, (c) => ({
          ...c,
          messages: c.messages.map((m) =>
            m.id === aId
              ? {
                  ...m,
                  content: res.text || (m.plan ? "Review the execution plan below:" : m.content),
                  reasoning: res.reasoning || m.reasoning,
                  meta: res.meta || `${activeMode.toUpperCase()} · Done`,
                }
              : m,
          ),
        }));
      } else {
        const job = streamChatCompletionXhr(
          baseUrl,
          token,
          {
            model: activeChat.model,
            persona: activeChat.personalityId === "kawaii" ? "kawaii" : "off",
            skill: activeChat.skill,
            messages: apiMsgs,
          },
          {
            onMeta(meta) {
              updateChat(cid, (c) => ({
                ...c,
                messages: c.messages.map((m) => (m.id === aId ? { ...m, meta } : m)),
              }));
            },
            onDelta(chunk, think) {
              updateChat(cid, (c) => ({
                ...c,
                messages: c.messages.map((m) =>
                  m.id === aId
                    ? { ...m, content: m.content + chunk, reasoning: (m.reasoning || "") + think }
                    : m,
                ),
              }));
            },
          },
        );
        abortRef.current = job.abort;
        await job.promise;
      }
    } catch (e) {
      updateChat(cid, (c) => ({
        ...c,
        messages: c.messages.map((m) => (m.id === aId ? { ...m, content: `Error: ${(e as Error).message}` } : m)),
      }));
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    }
  }

  useEffect(() => {
    if (!pickerMode) return;
    Keyboard.dismiss();
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setPickerMode(null);
      return true;
    });
    return () => sub.remove();
  }, [pickerMode]);

  const allPersonalities = [...BUILTIN_PERSONALITIES, ...personalities];
  const activePers = allPersonalities.find((p) => p.id === activeChat.personalityId) || allPersonalities[0];
  const activeProj = activeChat.projectId ? projects.find((p) => p.id === activeChat.projectId) : null;

  function cycleTheme() {
    const idx = THEME_LIST.findIndex((t) => t.id === themeId);
    setThemeId(THEME_LIST[(idx + 1) % THEME_LIST.length].id);
  }

  function saveGatewayConnection(url: string, tok: string) {
    const clean = (url || DEFAULT_GATEWAY_URL).trim().replace(/\/+$/, "");
    const cleanTok = tok.trim();
    setBaseUrl(clean);
    setToken(cleanTok);
    AsyncStorage.setItem(K_URL, clean).catch(() => {});
    AsyncStorage.setItem(K_TOKEN, cleanTok).catch(() => {});
  }

  function handleSignOut() {
    setToken("");
    AsyncStorage.removeItem(K_TOKEN).catch(() => {});
    setShowLogin(true);
  }

  if (!hydrated) {
    return (
      <ImageBackground
        source={require("./assets/splash-bg.jpg")}
        style={styles.root}
        resizeMode="cover"
      >
        <StatusBar style="light" />
        <View style={{ flex: 1, backgroundColor: "rgba(4,8,22,0.45)", justifyContent: "center", alignItems: "center" }}>
          <Image source={require("./assets/logo.png")} style={{ width: 96, height: 96, borderRadius: 24 }} />
        </View>
      </ImageBackground>
    );
  }

  if (showLogin) {
    return (
      <>
        <StatusBar style={palette.isDark ? "light" : "dark"} />
        <LoginScreen
          palette={palette}
          initialUrl={baseUrl}
          initialToken={token}
          canReturnToChat={Boolean(token) || chats.some((c) => c.messages.length > 0)}
          onCycleTheme={cycleTheme}
          onConnected={(url, tok, notice) => {
            saveGatewayConnection(url, tok);
            setShowLogin(false);
            if (notice) notify(notice);
          }}
          onSkipOffline={() => setShowLogin(false)}
        />
      </>
    );
  }

  return (
    <SafeAreaView edges={["top", "bottom"]} style={[styles.root, { backgroundColor: palette.bg }]}>
      <StatusBar style={palette.isDark ? "light" : "dark"} />

      {/* Top Navigation Bar matching Claude + ChatGPT */}
      <View style={[styles.topbar, { borderColor: palette.border }]}>
        <View style={styles.topLeft}>
          <Pressable onPress={() => setSidebarOpen(true)} style={styles.iconBtn}>
            <Menu size={20} color={palette.textSoft} />
          </Pressable>
          <Pressable
            onPress={() => setPickerMode("model")}
            style={[styles.modelPill, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Text numberOfLines={1} style={{ color: palette.text, fontSize: 13, fontWeight: "600", maxWidth: 145 }}>
              {activeChat.model === "auto" ? "Sentinel AI Auto" : activeChat.model}
            </Text>
            <ChevronDown size={14} color={palette.muted} />
          </Pressable>
          {activeProj && (
            <Pressable
              onPress={() => setStudioTab("projects")}
              style={[styles.projBadge, { backgroundColor: palette.accentSoft, borderColor: palette.accent }]}
            >
              <FolderKanban size={12} color={palette.accent} />
              <Text numberOfLines={1} style={{ color: palette.accent, fontSize: 11, maxWidth: 80 }}>
                {activeProj.name}
              </Text>
            </Pressable>
          )}
        </View>

        <View style={styles.topRight}>
          <Pressable
            onPress={() => {
              const est = estimateMessageTokens(activeChat.messages);
              notify(`Context usage: ~${est} tok · ReCAP auto-compacts at 12k`);
            }}
            style={[styles.topSquare, { backgroundColor: palette.surface, borderColor: palette.border, paddingHorizontal: 8 }]}
          >
            <Text style={{ color: palette.muted, fontSize: 10.5, fontFamily: "monospace", fontWeight: "700" }}>
              ~{Math.max(0.1, estimateMessageTokens(activeChat.messages) / 1000).toFixed(1)}k
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              const idx = THEME_LIST.findIndex((t) => t.id === themeId);
              setThemeId(THEME_LIST[(idx + 1) % THEME_LIST.length].id);
            }}
            style={[styles.topSquare, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Palette size={16} color={palette.accent} />
          </Pressable>
          <Pressable
            onPress={() => (token ? setStudioTab("connect") : setShowLogin(true))}
            style={[
              styles.topSquare,
              {
                backgroundColor: token ? palette.surface : palette.accent,
                borderColor: token ? palette.border : palette.accent,
              },
            ]}
          >
            <Settings size={16} color={token ? palette.text : palette.accentInk} />
          </Pressable>
        </View>
      </View>

      {toast && (
        <View style={[styles.toast, { backgroundColor: palette.surface, borderColor: palette.accent }]}>
          <Text style={{ color: palette.text, fontSize: 12, fontWeight: "600" }}>{toast}</Text>
        </View>
      )}

      {/* Workspace Switcher: Chat | Browser | Terminal */}
      <View style={[styles.wsBar, { backgroundColor: palette.sidebar, borderColor: palette.border }]}>
        {[
          { id: "chat" as const, label: "Chat", icon: MessageSquare },
          {
            id: "browser" as const,
            label:
              browserUrl && browserUrl !== "https://duckduckgo.com"
                ? browserUrl.replace(/^https?:\/\//, "").split("/")[0].slice(0, 16)
                : "Browser",
            icon: Globe,
          },
          { id: "terminal" as const, label: `Terminal${terminalLogs.length ? ` (${terminalLogs.length})` : ""}`, icon: TerminalIcon },
        ].map((tabItem) => {
          const active = workspace === tabItem.id;
          const IconComp = tabItem.icon;
          return (
            <Pressable
              key={tabItem.id}
              onPress={() => {
                Keyboard.dismiss();
                setWorkspace(tabItem.id);
              }}
              style={[
                styles.wsTab,
                {
                  backgroundColor: active ? palette.accentSoft : "transparent",
                  borderColor: active ? palette.accent : "transparent",
                },
              ]}
            >
              <IconComp size={13} color={active ? palette.accent : palette.muted} />
              <Text style={{ color: active ? palette.accent : palette.textSoft, fontSize: 12, fontWeight: "600" }}>
                {tabItem.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <BrowserPane
        visible={workspace === "browser"}
        palette={palette}
        onUrlChange={setBrowserUrl}
        onAskAboutPage={(url) => {
          setWorkspace("chat");
          setInput(`Inspect the open browser page (${url}) with browser_read_page & browser_console_logs and summarize/audit it.`);
        }}
      />

      <TerminalPane
        visible={workspace === "terminal"}
        palette={palette}
        entries={terminalLogs}
        onAddEntry={(e) => setTerminalLogs((prev) => [...prev.slice(-80), e])}
        onClear={() => setTerminalLogs([])}
      />

      {/* Main Chat / Welcome Body + KeyboardAvoiding Composer */}
      <KeyboardAvoidingView
        style={{ flex: 1, display: workspace === "chat" ? "flex" : "none" }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 10 : 0}
      >
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 14, flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => {
            if (isStreaming) scrollRef.current?.scrollToEnd({ animated: false });
          }}
        >
          {activeChat.messages.length === 0 ? (
            <View style={styles.welcomeWrap}>
              <Image
                source={require("./assets/logo.png")}
                style={{ width: 72, height: 72, borderRadius: 18, marginBottom: 14 }}
              />
              <Text style={[styles.welcomeTitle, { color: palette.text }]}>{getGreeting()}, Creator</Text>
              <Text style={{ color: palette.muted, fontSize: 13, textAlign: "center", marginBottom: 18 }}>
                Sentinel AI — Your Companion. Always.
              </Text>
              <View style={styles.suggGrid}>
                {[
                  { t: "Inbuilt WebSearch", p: "Use web_search to find the latest open-weight AI coding agents on GitHub & arXiv" },
                  { t: "Browser Automation", p: "Open https://news.ycombinator.com in Browser and summarize top stories with @eN refs" },
                  { t: "Terminal & Build", p: "Create a hello.js script in workspace and inspect files via list_files & run_shell" },
                  { t: "Architect Plan", p: "Design a REST API microservice step-by-step", plan: true },
                ].map((s) => (
                  <Pressable
                    key={s.t}
                    onPress={() => {
                      if (s.plan) {
                        updateChat(activeChat.id, (c) => ({ ...c, mode: "plan" }));
                        submitPrompt(s.p, true, "plan");
                      } else {
                        submitPrompt(s.p, true, "build");
                      }
                    }}
                    style={[styles.suggCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    <Text style={{ color: palette.text, fontWeight: "600", fontSize: 13 }}>{s.t}</Text>
                    <Text numberOfLines={2} style={{ color: palette.muted, fontSize: 11, marginTop: 4 }}>
                      {s.p}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            activeChat.messages.map((m) => (
              <MessageBubble
                key={m.id}
                msg={m}
                palette={palette}
                isStreaming={isStreaming}
                onSpeak={(txt) => {
                  Speech.stop();
                  Speech.speak(txt.slice(0, 1400));
                }}
                onApprovePlan={(msgId) => {
                  updateChat(activeChat.id, (c) => ({
                    ...c,
                    mode: "build",
                    messages: c.messages.map((x) =>
                      x.id === msgId && x.plan ? { ...x, plan: { ...x.plan, approved: true } } : x,
                    ),
                  }));
                  submitPrompt("The plan is approved. Proceed in Build Mode to execute it step by step and verify each step.", true, "build");
                }}
                onUndoCheckpoint={async (msgId, snapId, tIdx) => {
                  try {
                    const r = await undoCheckpoint(snapId);
                    updateChat(activeChat.id, (c) => ({
                      ...c,
                      messages: c.messages.map((x) =>
                        x.id === msgId && x.toolTrace
                          ? {
                              ...x,
                              toolTrace: x.toolTrace.map((tr, i) => (i === tIdx ? { ...tr, undone: true } : tr)),
                            }
                          : x,
                      ),
                    }));
                    notify(`↺ Restored ${r.restoredPath.split("/").pop()}`);
                  } catch (e) {
                    notify(`✗ Undo failed: ${(e as Error).message}`);
                  }
                }}
                onDecideApproval={(approvalId, approved) => {
                  const resolver = approvalResolversRef.current.get(approvalId);
                  if (resolver) {
                    approvalResolversRef.current.delete(approvalId);
                    resolver(approved);
                  }
                  updateChat(activeChat.id, (c) => ({
                    ...c,
                    messages: c.messages.map((x) =>
                      x.pendingApproval?.id === approvalId ? { ...x, pendingApproval: undefined } : x,
                    ),
                  }));
                }}
              />
            ))
          )}
        </ScrollView>

        {/* Claude + ChatGPT Rounded Composer */}
        <View style={styles.composerOuter}>
          <View style={[styles.composerCard, { backgroundColor: palette.composer, borderColor: palette.border }]}>
            {pendingImages.length > 0 && (
              <Text style={{ color: palette.accent, fontSize: 11, marginBottom: 6 }}>
                📎 {pendingImages.length} image(s) attached
              </Text>
            )}
            <TextInput
              value={input}
              onChangeText={setInput}
              multiline
              placeholder={
                (activeChat.mode ?? "build") === "plan"
                  ? "Plan Mode (read-only): inspect files/web & plan..."
                  : `Build Mode: message ${activeChat.model === "auto" ? "Sentinel AI" : activeChat.model}...`
              }
              placeholderTextColor={palette.muted}
              style={{ color: palette.text, fontSize: 15, maxHeight: 110, paddingVertical: 4 }}
            />
            <View style={styles.composerBar}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Pressable onPress={pickImage} style={[styles.pillBtn, { borderColor: palette.border }]}>
                    <Paperclip size={13} color={palette.textSoft} />
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      const nextMode: AgentMode = (activeChat.mode ?? "build") === "build" ? "plan" : "build";
                      updateChat(activeChat.id, (c) => ({ ...c, mode: nextMode }));
                      notify(nextMode === "plan" ? "Plan Mode (Read-Only Architect)" : "Build Mode (Full Tool Execution)");
                    }}
                    style={[
                      styles.pillBtn,
                      {
                        backgroundColor: (activeChat.mode ?? "build") === "build" ? palette.accentSoft : palette.surface2,
                        borderColor: (activeChat.mode ?? "build") === "build" ? palette.accent : "#38bdf8",
                      },
                    ]}
                  >
                    {(activeChat.mode ?? "build") === "plan" ? (
                      <ClipboardList size={13} color="#38bdf8" />
                    ) : (
                      <Hammer size={13} color={palette.accent} />
                    )}
                    <Text
                      style={{
                        color: (activeChat.mode ?? "build") === "build" ? palette.accent : "#38bdf8",
                        fontSize: 11,
                        fontWeight: "700",
                      }}
                    >
                      {(activeChat.mode ?? "build") === "plan" ? "Plan" : "Build"}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => updateChat(activeChat.id, (c) => ({ ...c, agentic: !c.agentic }))}
                    style={[
                      styles.pillBtn,
                      {
                        backgroundColor: activeChat.agentic ? palette.accentSoft : palette.surface,
                        borderColor: activeChat.agentic ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Globe size={13} color={activeChat.agentic ? palette.accent : palette.muted} />
                    <Text style={{ color: activeChat.agentic ? palette.accent : palette.muted, fontSize: 11, fontWeight: "600" }}>
                      Tools
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setPickerMode("personality")}
                    style={[styles.pillBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    <Text numberOfLines={1} style={{ color: palette.textSoft, fontSize: 11 }}>
                      {activePers.name}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      Keyboard.dismiss();
                      setStudioTab("projects");
                    }}
                    style={[
                      styles.pillBtn,
                      {
                        backgroundColor: activeProj ? palette.accentSoft : palette.surface,
                        borderColor: activeProj ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Brain size={13} color={activeProj ? palette.accent : palette.textSoft} />
                    <Text style={{ color: activeProj ? palette.accent : palette.textSoft, fontSize: 11 }}>Context</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      Keyboard.dismiss();
                      setPickerMode("skill");
                    }}
                    style={[styles.pillBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    <Text style={{ color: palette.textSoft, fontSize: 11 }}>
                      {activeChat.skill === "auto" ? "Auto Skill" : activeChat.skill}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      Keyboard.dismiss();
                      setStudioTab("extensions");
                    }}
                    style={[styles.pillBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    <Plug size={13} color={palette.textSoft} />
                    <Text style={{ color: palette.textSoft, fontSize: 11 }}>
                      {activeChat.activeMcps.length ? `MCP (${activeChat.activeMcps.length})` : "MCP"}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={handleGenerateImage}
                    style={[styles.pillBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    <ImageIcon size={13} color={palette.textSoft} />
                    <Text style={{ color: palette.textSoft, fontSize: 11 }}>/img</Text>
                  </Pressable>
                </View>
              </ScrollView>

              {isStreaming ? (
                <Pressable
                  onPress={() => abortRef.current?.()}
                  style={[styles.sendBtn, { backgroundColor: palette.surface2 }]}
                >
                  <Square size={14} color={palette.text} />
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => submitPrompt()}
                  style={[styles.sendBtn, { backgroundColor: palette.accent }]}
                >
                  <ArrowUp size={16} color={palette.accentInk} />
                </Pressable>
              )}
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>

      {/* Quick Native Pickers (Model / Skill / Personality) */}
      {pickerMode && (
        <View style={styles.pickerBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPickerMode(null)} />
          <View style={[styles.pickerCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={{ color: palette.text, fontWeight: "700", fontSize: 14, marginBottom: 8 }}>
              {pickerMode === "model" ? "Select Model / Group" : pickerMode === "skill" ? "Select Cloud Skill" : "Select Personality"}
            </Text>
            <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
              {pickerMode === "model" &&
                models.map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => {
                      updateChat(activeChat.id, (c) => ({ ...c, model: m }));
                      setPickerMode(null);
                    }}
                    style={[styles.pickerRow, { borderColor: palette.border }]}
                  >
                    <Text style={{ color: activeChat.model === m ? palette.accent : palette.text, fontSize: 13 }}>{m}</Text>
                  </Pressable>
                ))}
              {pickerMode === "personality" &&
                allPersonalities.map((p) => (
                  <Pressable
                    key={p.id}
                    onPress={() => {
                      updateChat(activeChat.id, (c) => ({ ...c, personalityId: p.id }));
                      setPickerMode(null);
                    }}
                    style={[styles.pickerRow, { borderColor: palette.border }]}
                  >
                    <Text style={{ color: activeChat.personalityId === p.id ? palette.accent : palette.text, fontSize: 13 }}>
                      {p.name}
                    </Text>
                  </Pressable>
                ))}
              {pickerMode === "skill" &&
                [{ id: "auto", name: "Auto Skill" }, ...skills].map((sk) => (
                  <Pressable
                    key={sk.id}
                    onPress={() => {
                      updateChat(activeChat.id, (c) => ({ ...c, skill: sk.id }));
                      setPickerMode(null);
                    }}
                    style={[styles.pickerRow, { borderColor: palette.border }]}
                  >
                    <Text style={{ color: activeChat.skill === sk.id ? palette.accent : palette.text, fontSize: 13 }}>
                      {sk.id}
                    </Text>
                  </Pressable>
                ))}
            </ScrollView>
          </View>
        </View>
      )}

      <SidebarDrawer
        visible={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        palette={palette}
        chats={chats}
        activeId={activeChat.id}
        onSelectChat={setActiveId}
        onNewChat={handleNewChat}
        onDeleteChat={(id) => {
          setChats((prev) => {
            const next = prev.filter((c) => c.id !== id);
            if (!next.length) {
              const fresh = makeChat();
              setActiveId(fresh.id);
              return [fresh];
            }
            if (activeId === id) setActiveId(next[0].id);
            return next;
          });
        }}
        projects={projects}
        selectedProjectId={projFilter}
        onSelectProjectFilter={setProjFilter}
        onCycleTheme={() => {
          const idx = THEME_LIST.findIndex((t) => t.id === themeId);
          setThemeId(THEME_LIST[(idx + 1) % THEME_LIST.length].id);
        }}
        connected={Boolean(token)}
        onOpenStudio={setStudioTab}
      />

      <StudioSheetModal
        openTab={studioTab}
        onClose={() => setStudioTab(null)}
        palette={palette}
        themeId={themeId}
        onSelectTheme={setThemeId}
        baseUrl={baseUrl}
        token={token}
        onSaveConnection={saveGatewayConnection}
        onOpenLogin={() => setShowLogin(true)}
        onSignOut={handleSignOut}
        projects={projects}
        onSaveProject={(p) => setProjects((prev) => [p, ...prev.filter((x) => x.id !== p.id)])}
        onDeleteProject={(id) => setProjects((prev) => prev.filter((p) => p.id !== id))}
        personalities={personalities}
        onSavePersonality={(p) => setPersonalities((prev) => [p, ...prev.filter((x) => x.id !== p.id)])}
        onDeletePersonality={(id) => setPersonalities((prev) => prev.filter((p) => p.id !== id))}
        globalContext={globalCtx}
        onChangeGlobalContext={setGlobalCtx}
        activeChat={activeChat}
        onAssignProject={(pid) => updateChat(activeChat.id, (c) => ({ ...c, projectId: pid }))}
        onSelectPersonality={(pid) => updateChat(activeChat.id, (c) => ({ ...c, personalityId: pid }))}
        onChangeChatContext={(txt) => updateChat(activeChat.id, (c) => ({ ...c, chatContext: txt }))}
        onToggleChatMcp={(id) =>
          updateChat(activeChat.id, (c) => ({
            ...c,
            activeMcps: c.activeMcps.includes(id)
              ? c.activeMcps.filter((x) => x !== id)
              : [...c.activeMcps, id],
          }))
        }
        onSkillsChanged={() => {
          if (token) fetchSkills(baseUrl, token).then(setSkills);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  topLeft: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  topRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconBtn: { padding: 6 },
  modelPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  projBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  topSquare: { borderWidth: 1, borderRadius: 10, padding: 8 },
  wsBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  wsTab: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 6,
  },
  toast: {
    alignSelf: "center",
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
  welcomeWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
  welcomeIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  welcomeTitle: { fontSize: 26, fontWeight: "700", fontFamily: "serif", marginBottom: 6 },
  suggGrid: { width: "100%", flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" },
  suggCard: { width: "47%", borderWidth: 1, borderRadius: 14, padding: 12 },
  composerOuter: { paddingHorizontal: 10, paddingBottom: 10, paddingTop: 4 },
  composerCard: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8 },
  composerBar: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 },
  pillBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  sendBtn: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  pickerBackdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 45,
    elevation: 22,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    padding: 24,
  },
  pickerCard: { borderWidth: 1, borderRadius: 16, padding: 14 },
  pickerRow: { paddingVertical: 10, borderBottomWidth: 1 },
});
