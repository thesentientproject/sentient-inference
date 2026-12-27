import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Blocks,
  BookOpen,
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  FolderKanban,
  KeyRound,
  Play,
  Plug,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  ChatSession,
  CustomPersonality,
  GlobalContextConfig,
  ProjectItem,
  PublishPack,
  RemoteMcpInfo,
  ScheduleItem,
  SkillInfo,
  ThemeId,
} from "../types";
import { AccentColors, DEFAULT_ACCENT } from "../lib/theme";
import { WorkspaceContextPanel } from "./WorkspaceContextPanel";
import { SoulPlannerPanel } from "./SoulPlannerPanel";
import {
  RenderBridgeInfo,
  THEMES,
  TelemetryReport,
  WatchdogState,
  checkTelegramWebhook,
  clearServerLogs,
  deleteCustomSkill,
  deleteRemoteMcp,
  deleteSchedule,
  fetchRemoteMcps,
  fetchRenderStatus,
  fetchSchedules,
  fetchSkills,
  fetchStatus,
  fetchTelemetryReport,
  fetchWatchdogState,
  generatePublishPack,
  importSkillManifest,
  inspectRemoteMcp,
  refreshRemoteMcpAuth,
  registerTelegramWebhook,
  reviveWatchdogSubsystem,
  rollbackCustomSkill,
  runQuotaCanaryHealer,
  runRenderProbe,
  runSchedule,
  runWatchdogHeal,
  saveCustomSkill,
  saveRemoteMcp,
  saveRenderBridgeConfig,
  saveSchedule,
  toggleRemoteMcpEnabled,
  toggleSkillEnabled,
  triggerFullStackSync,
} from "../lib/gateway";

export type StudioTabId = "connect" | "projects" | "extensions" | "planner" | "telemetry" | "publish" | "cron" | "telegram";

interface StudioModalProps {
  openTab: StudioTabId | null;
  onClose: () => void;
  baseUrl: string;
  token: string;
  onSaveConnection: (url: string, token: string) => void;
  theme: ThemeId;
  onSelectTheme: (t: ThemeId) => void;
  accent: AccentColors;
  onChangeAccent: (a: AccentColors) => void;
  activeMcps?: string[];
  onToggleChatMcp?: (id: string) => void;
  onExtensionsUpdated?: () => void;
  projects: ProjectItem[];
  onSaveProject: (proj: ProjectItem) => void;
  onDeleteProject: (id: string) => void;
  personalities: CustomPersonality[];
  onSavePersonality: (pers: CustomPersonality) => void;
  onDeletePersonality: (id: string) => void;
  globalContext: GlobalContextConfig;
  onChangeGlobalContext: (next: GlobalContextConfig) => void;
  activeChat?: ChatSession;
  onAssignProject?: (projectId: string | null) => void;
  onSelectPersonality?: (personalityId: string) => void;
  onChangeChatContext?: (text: string) => void;
  models: string[];
  skills: SkillInfo[];
  onNotify: (msg: string) => void;
}

export function StudioModal({
  openTab,
  onClose,
  baseUrl,
  token,
  onSaveConnection,
  theme,
  onSelectTheme,
  accent,
  onChangeAccent,
  activeMcps = [],
  onToggleChatMcp,
  onExtensionsUpdated,
  projects,
  onSaveProject,
  onDeleteProject,
  personalities,
  onSavePersonality,
  onDeletePersonality,
  globalContext,
  onChangeGlobalContext,
  activeChat,
  onAssignProject,
  onSelectPersonality,
  onChangeChatContext,
  models,
  skills,
  onNotify,
}: StudioModalProps) {
  const [tab, setTab] = useState<StudioTabId>(openTab || "connect");
  const [draftUrl, setDraftUrl] = useState(baseUrl);
  const [draftTok, setDraftTok] = useState(token);
  const [statusMsg, setStatusMsg] = useState("");

  // Publish state
  const [chNum, setChNum] = useState("");
  const [chTitle, setChTitle] = useState("");
  const [chContent, setChContent] = useState("");
  const [pubPack, setPubPack] = useState<PublishPack | null>(null);
  const [pubLoading, setPubLoading] = useState(false);

  // Cron & Render state
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [scId, setScId] = useState("daily-novel");
  const [scType, setScType] = useState("novel_publish_prep");
  const [scTime, setScTime] = useState("12:00");
  const [scInput, setScInput] = useState("");
  const [rbInfo, setRbInfo] = useState<RenderBridgeInfo>({});
  const [rbUrl, setRbUrl] = useState("");
  const [rbKeepWarm, setRbKeepWarm] = useState(true);
  const [rbOffPipe, setRbOffPipe] = useState(true);
  const [rbOffAgent, setRbOffAgent] = useState(true);
  const [rbMsg, setRbMsg] = useState("");

  // Telegram & Telemetry state
  const [tgInfo, setTgInfo] = useState<string>("");
  const [telReport, setTelReport] = useState<TelemetryReport | null>(null);
  const [watchdog, setWatchdog] = useState<WatchdogState | null>(null);
  const [wdBusy, setWdBusy] = useState(false);
  const [logLevel, setLogLevel] = useState("all");
  const [logSource, setLogSource] = useState("all");
  const [logQuery, setLogQuery] = useState("");
  const [autoPoll, setAutoPoll] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");

  // Custom MCP Connectors & Cloud Skills state
  const [mcpsList, setMcpsList] = useState<RemoteMcpInfo[]>([]);
  const [mcpId, setMcpId] = useState("");
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpBearer, setMcpBearer] = useState("");
  const [mcpTrust, setMcpTrust] = useState<"trusted" | "standard" | "untrusted">("standard");
  const [mcpAllowed, setMcpAllowed] = useState("");
  const [mcpOAuthOpen, setMcpOAuthOpen] = useState(false);
  const [mcpOAuthTokenUrl, setMcpOAuthTokenUrl] = useState("");
  const [mcpOAuthClientId, setMcpOAuthClientId] = useState("");
  const [mcpOAuthRefresh, setMcpOAuthRefresh] = useState("");
  const [inspectedMcpId, setInspectedMcpId] = useState<string | null>(null);
  const [skillsList, setSkillsList] = useState<SkillInfo[]>([]);
  const [skId, setSkId] = useState("");
  const [skName, setSkName] = useState("");
  const [skGroup, setSkGroup] = useState("coding");
  const [skTriggers, setSkTriggers] = useState("");
  const [skPrompt, setSkPrompt] = useState("");
  const [skVer, setSkVer] = useState("");
  const [skPermLevel, setSkPermLevel] = useState<"read" | "reversible" | "consequential">("read");
  const [skReqTools, setSkReqTools] = useState("");
  const [skProcedure, setSkProcedure] = useState("");
  const [skRestrictions, setSkRestrictions] = useState("");
  const [skAdvancedOpen, setSkAdvancedOpen] = useState(false);
  const [skImportOpen, setSkImportOpen] = useState(false);
  const [skImportJson, setSkImportJson] = useState("");
  const [extMsg, setExtMsg] = useState("");
  const [extBusy, setExtBusy] = useState(false);

  const loadExtensions = useCallback(() => {
    if (!token) return;
    fetchRemoteMcps(baseUrl, token).then(setMcpsList).catch(() => {});
    fetchSkills(baseUrl, token, true).then(setSkillsList).catch(() => {});
  }, [baseUrl, token]);

  const loadTelemetry = useCallback(() => {
    if (!token) return;
    fetchTelemetryReport(baseUrl, token, { level: logLevel, source: logSource, q: logQuery })
      .then(setTelReport)
      .catch((e) => setSyncMsg(`✗ ${(e as Error).message}`));
    fetchWatchdogState(baseUrl, token)
      .then(setWatchdog)
      .catch(() => {});
  }, [baseUrl, token, logLevel, logSource, logQuery]);

  useEffect(() => {
    if (openTab) setTab(openTab);
    setDraftUrl(baseUrl);
    setDraftTok(token);
  }, [openTab, baseUrl, token]);

  useEffect(() => {
    if (!openTab || !token) return;
    if (tab === "cron") {
      fetchSchedules(baseUrl, token).then(setSchedules).catch(() => {});
      fetchRenderStatus(baseUrl, token)
        .then((r) => {
          const rb = r.renderBridge || {};
          setRbInfo(rb);
          setRbUrl(rb.url || "");
          setRbKeepWarm(rb.keepWarm !== false);
          setRbOffPipe(rb.offloadDeepPipelines !== false);
          setRbOffAgent(rb.offloadDeepAgents !== false);
        })
        .catch(() => {});
    }
    if (tab === "telemetry") {
      loadTelemetry();
    }
    if (tab === "extensions") {
      loadExtensions();
    }
    if (tab === "telegram") {
      checkTelegramWebhook(baseUrl, token)
        .then((j) => setTgInfo(JSON.stringify(j, null, 2)))
        .catch(() => {});
    }
  }, [openTab, tab, baseUrl, token, loadTelemetry, loadExtensions]);

  useEffect(() => {
    if (!openTab || tab !== "telemetry" || !autoPoll || !token) return;
    const t = setInterval(loadTelemetry, 5000);
    return () => clearInterval(t);
  }, [openTab, tab, autoPoll, token, loadTelemetry]);

  if (!openTab) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4">
      <div
        className="w-full sm:max-w-3xl max-h-[90dvh] rounded-t-3xl sm:rounded-2xl border flex flex-col overflow-hidden shadow-2xl"
        style={{ background: "var(--bg)", borderColor: "var(--border-strong)" }}
      >
        {/* Modal Header */}
        <div
          className="flex items-center justify-between px-5 py-3.5 border-b"
          style={{ borderColor: "var(--border)", background: "var(--sidebar)" }}
        >
          <div className="flex items-center gap-2 font-semibold text-sm">
            <span>Workspace &amp; Gateway Studio</span>
            <a
              href={`${baseUrl.replace(/\/+$/, "")}/dashboard`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border hover:opacity-85"
              style={{
                borderColor: "var(--border)",
                color: "var(--accent)",
                background: "var(--accent-soft)",
              }}
            >
              Full Studio <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[var(--surface-hover)]"
            style={{ color: "var(--muted)" }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-Tabs */}
        <div
          className="flex gap-1.5 px-4 py-2.5 border-b overflow-x-auto no-scrollbar"
          style={{ borderColor: "var(--border)", background: "var(--surface)" }}
        >
          {[
            { id: "connect", label: "Connect & Themes", icon: KeyRound },
            { id: "projects", label: "Projects & Context", icon: FolderKanban },
            { id: "extensions", label: "MCP & Skills", icon: Plug },
            { id: "planner", label: "SOUL Agent", icon: ShieldCheck },
            { id: "telemetry", label: "Telemetry & Logs", icon: Activity },
            { id: "publish", label: "Novel Publish", icon: BookOpen },
            { id: "cron", label: "Cron & Render", icon: CalendarClock },
            { id: "telegram", label: "Telegram Bot", icon: Send },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium shrink-0 border transition"
                style={{
                  background: active ? "var(--accent)" : "transparent",
                  color: active ? "var(--accent-ink)" : "var(--text-soft)",
                  borderColor: active ? "transparent" : "var(--border)",
                }}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-sm">
          {tab === "connect" && (
            <>
              <div className="space-y-3">
                <h3 className="font-semibold">Cloudflare Worker Connection</h3>
                <div>
                  <label className="block text-xs mb-1" style={{ color: "var(--muted)" }}>
                    Gateway Base URL
                  </label>
                  <input
                    value={draftUrl}
                    onChange={(e) => setDraftUrl(e.target.value)}
                    placeholder="https://your-gateway.workers.dev"
                    className="w-full px-3 py-2 rounded-xl border outline-none"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: "var(--muted)" }}>
                    Gateway Bearer Token (saved only in your browser)
                  </label>
                  <input
                    type="password"
                    value={draftTok}
                    onChange={(e) => setDraftTok(e.target.value)}
                    placeholder="Paste GATEWAY_TOKEN..."
                    className="w-full px-3 py-2 rounded-xl border outline-none"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      onSaveConnection(draftUrl.trim(), draftTok.trim());
                      setStatusMsg("Checking connection...");
                      try {
                        const st = await fetchStatus(draftUrl.trim(), draftTok.trim());
                        setStatusMsg(
                          `✓ Connected! Workers AI: ${String(
                            (st.bindings as { workersAI?: boolean })?.workersAI,
                          )}, Synced: ${String(
                            (st.autoUpdate as { syncedAt?: string })?.syncedAt || "ready",
                          )}`,
                        );
                      } catch (e) {
                        setStatusMsg(`✗ ${(e as Error).message}`);
                      }
                    }}
                    className="px-4 py-2 rounded-xl font-medium text-xs"
                    style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                  >
                    Save &amp; Test Connection
                  </button>
                </div>
                {statusMsg && (
                  <div
                    className="p-2.5 rounded-xl border text-xs"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    {statusMsg}
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <h3 className="font-semibold">Modern Themes</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {THEMES.map((t) => {
                    const active = theme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onSelectTheme(t.id)}
                        className="flex items-center justify-between p-3 rounded-xl border text-left transition"
                        style={{
                          background: "var(--surface)",
                          borderColor: active ? "var(--accent)" : "var(--border)",
                        }}
                      >
                        <div className="flex items-center gap-2.5">
                          <span
                            className="w-4 h-4 rounded-full border border-white/20"
                            style={{ background: t.dot }}
                          />
                          <div>
                            <div className="font-medium text-xs">{t.label}</div>
                            <div className="text-[11px]" style={{ color: "var(--muted)" }}>
                              {t.desc}
                            </div>
                          </div>
                        </div>
                        {active && <Check className="w-4 h-4" style={{ color: "var(--accent)" }} />}
                      </button>
                    );
                  })}
                </div>
                <div
                  className="flex flex-wrap items-center gap-3 p-3 rounded-xl border"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  <span className="text-xs font-medium" style={{ color: "var(--text-soft)" }}>
                    Custom accent
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: "var(--muted)" }}>
                    <input
                      type="color"
                      aria-label="Primary accent color"
                      value={accent.primary}
                      onChange={(e) => onChangeAccent({ ...accent, primary: e.target.value })}
                      className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent p-0"
                    />
                    Primary
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: "var(--muted)" }}>
                    <input
                      type="color"
                      aria-label="Secondary accent color"
                      value={accent.secondary}
                      onChange={(e) => onChangeAccent({ ...accent, secondary: e.target.value })}
                      className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent p-0"
                    />
                    Secondary
                  </label>
                  <button
                    type="button"
                    onClick={() => onChangeAccent(DEFAULT_ACCENT)}
                    className="ml-auto text-[11px] px-2 py-1 rounded-lg border hover:opacity-80"
                    style={{ borderColor: "var(--border)", color: "var(--muted)" }}
                  >
                    Reset to Aurora
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === "publish" && (
            <div className="space-y-3">
              <p className="text-xs" style={{ color: "var(--muted)" }}>
                Format &amp; polish chapters into ready-to-paste Royal Road HTML, ScribbleHub HTML,
                Inkstone plain text, and announcement teasers.
              </p>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={chNum}
                  onChange={(e) => setChNum(e.target.value)}
                  placeholder="Ch #"
                  className="w-24 px-3 py-2 rounded-xl border outline-none"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                />
                <input
                  value={chTitle}
                  onChange={(e) => setChTitle(e.target.value)}
                  placeholder="Chapter Title"
                  className="flex-1 px-3 py-2 rounded-xl border outline-none"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                />
              </div>
              <textarea
                rows={5}
                value={chContent}
                onChange={(e) => setChContent(e.target.value)}
                placeholder="Paste chapter draft here..."
                className="w-full px-3 py-2 rounded-xl border outline-none"
                style={{ background: "var(--surface)", borderColor: "var(--border)" }}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={pubLoading || !chContent.trim()}
                  onClick={async () => {
                    setPubLoading(true);
                    try {
                      const p = await generatePublishPack(baseUrl, token, {
                        chapterNumber: Number(chNum) || null,
                        title: chTitle.trim() || "Untitled Chapter",
                        content: chContent.trim(),
                        notifyTelegram: true,
                      });
                      setPubPack(p);
                    } catch (e) {
                      setStatusMsg(`✗ ${(e as Error).message}`);
                    } finally {
                      setPubLoading(false);
                    }
                  }}
                  className="px-4 py-2 rounded-xl font-medium text-xs disabled:opacity-50"
                  style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  {pubLoading ? "Generating..." : "Generate Publish Pack"}
                </button>
                {pubPack?.royalRoadHtml && (
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(pubPack.royalRoadHtml || "")}
                    className="px-3 py-2 rounded-xl border text-xs"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    Copy Royal Road HTML
                  </button>
                )}
                {pubPack?.announcementPost && (
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(pubPack.announcementPost || "")}
                    className="px-3 py-2 rounded-xl border text-xs"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    Copy Teaser
                  </button>
                )}
              </div>
              {pubPack && (
                <pre
                  className="p-3 rounded-xl border text-xs overflow-auto max-h-60 whitespace-pre-wrap"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  {JSON.stringify(pubPack, null, 2)}
                </pre>
              )}
            </div>
          )}

          {tab === "cron" && (
            <div className="space-y-5">
              {/* Render Heavy-Task Bridge */}
              <div
                className="p-3.5 rounded-2xl border space-y-2.5"
                style={{ background: "var(--surface)", borderColor: "var(--border)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-semibold text-xs">
                    Render.com Heavy-Task Bridge (Deep Agents, Pipelines &amp; Web Fetch)
                  </h4>
                  <span
                    className="text-[11px] px-2 py-0.5 rounded-full border"
                    style={{
                      borderColor: "var(--border)",
                      color: rbInfo.configured
                        ? rbInfo.warm
                          ? "var(--ok)"
                          : "var(--accent)"
                        : "var(--muted)",
                    }}
                  >
                    {rbInfo.configured
                      ? rbInfo.warm
                        ? `WARM (${rbInfo.lastLatencyMs ?? 0}ms)`
                        : "CONFIGURED"
                      : "NOT CONNECTED"}
                  </span>
                </div>
                <input
                  value={rbUrl}
                  onChange={(e) => setRbUrl(e.target.value)}
                  placeholder="https://ai-gateway-render.onrender.com"
                  className="w-full px-3 py-2 rounded-xl border outline-none text-xs"
                  style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                />
                <div className="flex flex-wrap gap-3 text-[11.5px]" style={{ color: "var(--text-soft)" }}>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rbKeepWarm}
                      onChange={(e) => setRbKeepWarm(e.target.checked)}
                    />
                    Keep-Warm (10m cron)
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rbOffPipe}
                      onChange={(e) => setRbOffPipe(e.target.checked)}
                    />
                    Offload Pipelines
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rbOffAgent}
                      onChange={(e) => setRbOffAgent(e.target.checked)}
                    />
                    Offload Deep Agents
                  </label>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      setRbMsg("Saving Render Bridge URL...");
                      try {
                        await saveRenderBridgeConfig(baseUrl, token, {
                          url: rbUrl.trim(),
                          keepWarm: rbKeepWarm,
                          offloadDeepPipelines: rbOffPipe,
                          offloadDeepAgents: rbOffAgent,
                        });
                        const st = await fetchRenderStatus(baseUrl, token, true);
                        setRbInfo(st.renderBridge || {});
                        setRbMsg(
                          st.renderBridge?.warm
                            ? `✓ Connected & Warm (${st.renderBridge.lastLatencyMs}ms)`
                            : "✓ Saved to Gateway KV (waking/checking Render /health)",
                        );
                      } catch (e) {
                        setRbMsg(`✗ ${(e as Error).message}`);
                      }
                    }}
                    className="px-3 py-1.5 rounded-xl font-medium text-xs"
                    style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                  >
                    Connect Render URL
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setRbMsg("Pinging Render /health...");
                      const st = await fetchRenderStatus(baseUrl, token, true);
                      setRbInfo(st.renderBridge || {});
                      setRbMsg(JSON.stringify(st.renderBridge));
                    }}
                    className="px-3 py-1.5 rounded-xl border text-xs"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  >
                    Ping /health
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setRbMsg("Running 26-provider probe via Render...");
                      const pr = await runRenderProbe(baseUrl, token);
                      setRbMsg(
                        pr.ok
                          ? `✓ Probe OK via Render in ${pr.latencyMs}ms`
                          : `⚠ ${pr.reason || JSON.stringify(pr)}`,
                      );
                    }}
                    className="px-3 py-1.5 rounded-xl border text-xs"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  >
                    Run 26-Provider Probe
                  </button>
                </div>
                {rbMsg && (
                  <div className="text-[11px] break-all" style={{ color: "var(--muted)" }}>
                    {rbMsg}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  value={scId}
                  onChange={(e) => setScId(e.target.value)}
                  placeholder="Schedule ID"
                  className="px-3 py-2 rounded-xl border outline-none text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                />
                <select
                  value={scType}
                  onChange={(e) => setScType(e.target.value)}
                  className="px-3 py-2 rounded-xl border outline-none text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  <option value="novel_publish_prep">novel_publish_prep</option>
                  <option value="probe_all">probe_all</option>
                  <option value="pipeline">pipeline</option>
                  <option value="agent">agent</option>
                  <option value="evolve_cycle">evolve_cycle</option>
                </select>
                <input
                  value={scTime}
                  onChange={(e) => setScTime(e.target.value)}
                  placeholder="UTC HH:MM (e.g. 12:00)"
                  className="px-3 py-2 rounded-xl border outline-none text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                />
              </div>
              <div className="flex gap-2">
                <input
                  value={scInput}
                  onChange={(e) => setScInput(e.target.value)}
                  placeholder="Chapter prompt / task payload..."
                  className="flex-1 px-3 py-2 rounded-xl border outline-none text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                />
                <button
                  type="button"
                  onClick={async () => {
                    await saveSchedule(baseUrl, token, {
                      id: scId.trim() || `job_${Date.now()}`,
                      name: scId.trim() || "Cron Job",
                      taskType: scType,
                      dailyUtcHHMM: scTime.trim() || undefined,
                      input: scInput.trim(),
                      enabled: true,
                      notifyTelegram: true,
                    });
                    setSchedules(await fetchSchedules(baseUrl, token));
                  }}
                  className="px-3.5 py-2 rounded-xl font-medium text-xs"
                  style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  Add Job
                </button>
              </div>
              <div className="space-y-2">
                {schedules.length === 0 && (
                  <div className="text-xs" style={{ color: "var(--muted)" }}>
                    No active schedules loaded (connect Gateway Token first).
                  </div>
                )}
                {schedules.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl border text-xs"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">
                        {s.id} · <span style={{ color: "var(--accent)" }}>{s.taskType}</span>
                      </div>
                      <div style={{ color: "var(--muted)" }}>
                        {s.dailyUtcHHMM ? `Daily ${s.dailyUtcHHMM} UTC` : `Every ${s.intervalMinutes || 60}m`} ·{" "}
                        {s.lastStatus || "pending"}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          await runSchedule(baseUrl, token, s.id);
                          setSchedules(await fetchSchedules(baseUrl, token));
                        }}
                        className="p-1.5 rounded-lg border"
                        style={{ borderColor: "var(--border)" }}
                        title="Run now"
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteSchedule(baseUrl, token, s.id);
                          setSchedules(await fetchSchedules(baseUrl, token));
                        }}
                        className="p-1.5 rounded-lg border"
                        style={{ borderColor: "var(--border)" }}
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "projects" && (
            <WorkspaceContextPanel
              projects={projects}
              onSaveProject={onSaveProject}
              onDeleteProject={onDeleteProject}
              personalities={personalities}
              onSavePersonality={onSavePersonality}
              onDeletePersonality={onDeletePersonality}
              globalContext={globalContext}
              onChangeGlobalContext={onChangeGlobalContext}
              activeChat={activeChat}
              onAssignProject={onAssignProject}
              onSelectPersonality={onSelectPersonality}
              onChangeChatContext={onChangeChatContext}
              models={models}
              skills={skills}
              onNotify={onNotify}
            />
          )}

          {tab === "planner" && (
            <SoulPlannerPanel
              baseUrl={baseUrl}
              token={token}
              skills={skills}
              onNotify={onNotify}
            />
          )}

          {tab === "extensions" && (
            <div className="space-y-5">
              {/* Gateway's Own Remote MCP Server Endpoint */}
              <div
                className="p-3 rounded-xl border space-y-2"
                style={{ background: "var(--surface)", borderColor: "var(--border)" }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Plug className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                    <span>Gateway Built-in MCP Server Endpoint</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const snippet = JSON.stringify(
                        {
                          mcpServers: {
                            "sentient-gateway": {
                              url: `${baseUrl.replace(/\/+$/, "")}/mcp`,
                              headers: { Authorization: `Bearer ${token || "<GATEWAY_TOKEN>"}` },
                            },
                          },
                        },
                        null,
                        2,
                      );
                      navigator.clipboard?.writeText(snippet);
                      setExtMsg("✓ Copied MCP server JSON snippet to clipboard");
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px]"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <Copy className="w-3 h-3" /> Copy MCP JSON
                  </button>
                </div>
                <div className="text-[11px] font-mono break-all" style={{ color: "var(--muted)" }}>
                  {`${baseUrl.replace(/\/+$/, "")}/mcp`}
                </div>
              </div>

              {extMsg && (
                <div
                  className="text-xs px-3 py-1.5 rounded-lg border"
                  style={{ borderColor: "var(--border)", color: "var(--text-soft)", background: "var(--surface)" }}
                >
                  {extMsg}
                </div>
              )}

              {/* Custom Remote MCP Connectors */}
              <div
                className="p-3.5 rounded-xl border space-y-3"
                style={{ background: "var(--surface)", borderColor: "var(--border)" }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold">Custom MCP Connectors (mcps:v1)</div>
                    <div className="text-[11px]" style={{ color: "var(--muted)" }}>
                      Attach public <code>https://</code> MCP servers for autonomous execution when Web Agent is on.
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={mcpId}
                    onChange={(e) => setMcpId(e.target.value)}
                    placeholder="Connector ID (e.g. docs-mcp)"
                    className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  />
                  <input
                    value={mcpName}
                    onChange={(e) => setMcpName(e.target.value)}
                    placeholder="Display Name (optional)"
                    className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  />
                  <input
                    value={mcpUrl}
                    onChange={(e) => setMcpUrl(e.target.value)}
                    placeholder="Remote URL (https://example.com/mcp)"
                    className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  />
                  <input
                    type="password"
                    value={mcpBearer}
                    onChange={(e) => setMcpBearer(e.target.value)}
                    placeholder="Bearer Token (optional)"
                    className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  />
                  <select
                    value={mcpTrust}
                    onChange={(e) => setMcpTrust(e.target.value as "trusted" | "standard" | "untrusted")}
                    className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  >
                    <option value="standard">Trust: Standard (Sanitized Output)</option>
                    <option value="untrusted">Trust: Untrusted Sandbox</option>
                    <option value="trusted">Trust: Trusted First-Party</option>
                  </select>
                  <input
                    value={mcpAllowed}
                    onChange={(e) => setMcpAllowed(e.target.value)}
                    placeholder="Allowed tools comma list (empty = all)"
                    className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  />
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setMcpOAuthOpen((v) => !v)}
                    className="text-[11px] hover:underline"
                    style={{ color: "var(--accent)" }}
                  >
                    {mcpOAuthOpen ? "▾ Hide OAuth2 Refresh Settings" : "▸ Configure OAuth2 / Auto-Refresh (optional)"}
                  </button>
                  {mcpOAuthOpen && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        value={mcpOAuthTokenUrl}
                        onChange={(e) => setMcpOAuthTokenUrl(e.target.value)}
                        placeholder="OAuth Token URL (https://...)"
                        className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                      />
                      <input
                        value={mcpOAuthClientId}
                        onChange={(e) => setMcpOAuthClientId(e.target.value)}
                        placeholder="Client ID"
                        className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                      />
                      <input
                        type="password"
                        value={mcpOAuthRefresh}
                        onChange={(e) => setMcpOAuthRefresh(e.target.value)}
                        placeholder="Refresh Token"
                        className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                      />
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={extBusy || !mcpId.trim() || !mcpUrl.trim()}
                  onClick={async () => {
                    setExtBusy(true);
                    try {
                      const allowedTools = mcpAllowed
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean);
                      await saveRemoteMcp(baseUrl, token, {
                        id: mcpId.trim(),
                        name: mcpName.trim() || mcpId.trim(),
                        url: mcpUrl.trim(),
                        trustTier: mcpTrust,
                        ...(allowedTools.length ? { allowedTools } : {}),
                        ...(mcpBearer.trim() ? { bearerToken: mcpBearer.trim() } : {}),
                        ...(mcpOAuthTokenUrl.trim() && mcpOAuthClientId.trim()
                          ? {
                              oauth: {
                                tokenUrl: mcpOAuthTokenUrl.trim(),
                                clientId: mcpOAuthClientId.trim(),
                                ...(mcpOAuthRefresh.trim() ? { refreshToken: mcpOAuthRefresh.trim() } : {}),
                              },
                            }
                          : {}),
                      });
                      setMcpId("");
                      setMcpName("");
                      setMcpUrl("");
                      setMcpBearer("");
                      setMcpAllowed("");
                      setMcpOAuthTokenUrl("");
                      setMcpOAuthClientId("");
                      setMcpOAuthRefresh("");
                      setExtMsg("✓ Hardened MCP connector saved");
                      loadExtensions();
                      onExtensionsUpdated?.();
                    } catch (e) {
                      setExtMsg(`✗ ${(e as Error).message}`);
                    } finally {
                      setExtBusy(false);
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-xl font-medium text-xs disabled:opacity-50"
                  style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  Save MCP Connector
                </button>

                <div className="space-y-1.5 pt-1">
                  {mcpsList.length === 0 && (
                    <div className="text-[11px]" style={{ color: "var(--muted)" }}>
                      No external MCP connectors registered yet.
                    </div>
                  )}
                  {mcpsList.map((m) => {
                    const selected = activeMcps.includes(m.id);
                    const state = m.status?.state || (m.enabled ? "idle" : "disabled");
                    const toolsCount = m.capabilities?.tools?.length ?? 0;
                    const expanded = inspectedMcpId === m.id;
                    return (
                      <div
                        key={m.id}
                        className="p-2.5 rounded-lg border text-xs space-y-2"
                        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 font-medium">
                              <span className="truncate">{m.name}</span>
                              <span className="font-mono text-[10px] opacity-65">({m.id})</span>
                              <span
                                className="px-1.5 py-0.5 rounded text-[10px] uppercase font-semibold"
                                style={{
                                  background:
                                    state === "connected"
                                      ? "rgba(34,197,94,.16)"
                                      : state === "degraded"
                                        ? "rgba(239,68,68,.16)"
                                        : "var(--surface)",
                                  color:
                                    state === "connected"
                                      ? "var(--ok)"
                                      : state === "degraded"
                                        ? "var(--bad)"
                                        : "var(--muted)",
                                }}
                              >
                                {state}
                              </span>
                              <span
                                className="px-1.5 py-0.5 rounded text-[10px]"
                                style={{ background: "var(--surface)", color: "var(--muted)" }}
                              >
                                {m.trustTier || "standard"}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono truncate mt-0.5" style={{ color: "var(--muted)" }}>
                              {m.url} · auth:{m.authType || "none"} · tools:{toolsCount}
                              {m.status?.lastLatencyMs != null ? ` · ${m.status.lastLatencyMs}ms` : ""}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              disabled={extBusy || !m.enabled}
                              onClick={async () => {
                                setExtBusy(true);
                                try {
                                  const upd = await inspectRemoteMcp(baseUrl, token, m.id);
                                  setInspectedMcpId(m.id);
                                  setExtMsg(
                                    `✓ Inspected ${m.id}: ${upd.capabilities?.tools?.length ?? 0} tools, ${upd.capabilities?.resources?.length ?? 0} resources`,
                                  );
                                  loadExtensions();
                                } catch (e) {
                                  setExtMsg(`✗ ${(e as Error).message}`);
                                } finally {
                                  setExtBusy(false);
                                }
                              }}
                              className="px-2 py-1 rounded-lg border text-[11px] disabled:opacity-50"
                              style={{ borderColor: "var(--border)" }}
                              title="Handshake & discover tools, schemas, resources, prompts"
                            >
                              {expanded ? "Re-Inspect" : "Inspect"}
                            </button>
                            <button
                              type="button"
                              disabled={extBusy}
                              onClick={async () => {
                                await toggleRemoteMcpEnabled(baseUrl, token, m.id, !m.enabled);
                                setExtMsg(`${m.id} ${!m.enabled ? "enabled" : "disabled"}`);
                                loadExtensions();
                              }}
                              className="px-2 py-1 rounded-lg border text-[11px]"
                              style={{ borderColor: "var(--border)" }}
                            >
                              {m.enabled ? "Disable" : "Enable"}
                            </button>
                            {m.oauthConfigured && (
                              <button
                                type="button"
                                disabled={extBusy}
                                onClick={async () => {
                                  await refreshRemoteMcpAuth(baseUrl, token, m.id);
                                  setExtMsg(`✓ Refreshed OAuth token for ${m.id}`);
                                  loadExtensions();
                                }}
                                className="px-2 py-1 rounded-lg border text-[11px]"
                                style={{ borderColor: "var(--border)" }}
                              >
                                Renew
                              </button>
                            )}
                            {onToggleChatMcp && (
                              <button
                                type="button"
                                onClick={() => onToggleChatMcp(m.id)}
                                className="px-2 py-1 rounded-lg border text-[11px]"
                                style={{
                                  background: selected ? "var(--accent-soft)" : "var(--surface)",
                                  borderColor: selected ? "var(--accent)" : "var(--border)",
                                  color: selected ? "var(--accent)" : "var(--muted)",
                                }}
                                title="Pin this connector to the active chat's Web Agent loop"
                              >
                                {selected ? "Pinned ✓" : "Pin"}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={async () => {
                                await deleteRemoteMcp(baseUrl, token, m.id);
                                setExtMsg(`Deleted MCP connector: ${m.id}`);
                                loadExtensions();
                                onExtensionsUpdated?.();
                              }}
                              className="p-1.5 rounded-lg border hover:bg-red-500/15"
                              style={{ borderColor: "var(--border)" }}
                              title="Delete MCP Connector"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-[var(--bad)]" />
                            </button>
                          </div>
                        </div>

                        {expanded && m.capabilities && (
                          <div
                            className="p-2 rounded-lg border space-y-1.5 text-[11px]"
                            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold">
                                Inspected Capabilities (Tools: {m.capabilities.tools?.length ?? 0} · Resources:{" "}
                                {m.capabilities.resources?.length ?? 0} · Prompts: {m.capabilities.prompts?.length ?? 0})
                              </span>
                              <button
                                type="button"
                                onClick={() => setInspectedMcpId(null)}
                                className="opacity-70 hover:opacity-100"
                              >
                                Hide
                              </button>
                            </div>
                            <div className="max-h-40 overflow-y-auto space-y-1">
                              {(m.capabilities.tools || []).map((t) => (
                                <div key={t.name} className="flex items-center justify-between gap-2">
                                  <span className="font-mono truncate">
                                    {t.name}
                                    {t.description ? ` — ${t.description}` : ""}
                                  </span>
                                  <span
                                    className="px-1.5 py-0.5 rounded text-[10px] shrink-0"
                                    style={{
                                      background:
                                        t.riskLevel === "consequential"
                                          ? "rgba(239,68,68,.16)"
                                          : t.riskLevel === "reversible"
                                            ? "rgba(245,158,11,.16)"
                                            : "rgba(34,197,94,.16)",
                                      color:
                                        t.riskLevel === "consequential"
                                          ? "var(--bad)"
                                          : t.riskLevel === "reversible"
                                            ? "var(--warn)"
                                            : "var(--ok)",
                                    }}
                                  >
                                    {t.riskLevel || "read"}
                                    {t.permitted === false ? " · blocked" : ""}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Custom Cloud Skills */}
              <div
                className="p-3.5 rounded-xl border space-y-3"
                style={{ background: "var(--surface)", borderColor: "var(--border)" }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Blocks className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                    <div className="text-xs font-semibold">Versioned Skills Registry ({skillsList.length})</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSkImportOpen((v) => !v)}
                    className="text-[11px] hover:underline"
                    style={{ color: "var(--accent)" }}
                  >
                    {skImportOpen ? "Hide JSON Import" : "+ Import Skill JSON"}
                  </button>
                </div>

                {skImportOpen && (
                  <div
                    className="p-2.5 rounded-lg border space-y-2"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  >
                    <textarea
                      rows={3}
                      value={skImportJson}
                      onChange={(e) => setSkImportJson(e.target.value)}
                      placeholder='Paste JSON skill manifest: {"id":"audit-lite","name":"Audit Lite","systemPrompt":"..."}'
                      className="w-full px-2.5 py-1.5 rounded-lg border text-[11px] font-mono outline-none"
                      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                    />
                    <button
                      type="button"
                      disabled={extBusy || !skImportJson.trim()}
                      onClick={async () => {
                        setExtBusy(true);
                        try {
                          const list = await importSkillManifest(baseUrl, token, skImportJson);
                          setSkImportJson("");
                          setSkImportOpen(false);
                          setExtMsg(`✓ Imported ${list.length} skill(s) cleanly with capped permissions`);
                          loadExtensions();
                          onExtensionsUpdated?.();
                        } catch (e) {
                          setExtMsg(`✗ ${(e as Error).message}`);
                        } finally {
                          setExtBusy(false);
                        }
                      }}
                      className="px-3 py-1 rounded-lg text-[11px] font-medium disabled:opacity-50"
                      style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                    >
                      Validate &amp; Import
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={skId}
                    onChange={(e) => setSkId(e.target.value)}
                    placeholder="Skill ID (e.g. novel-critic)"
                    className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  />
                  <input
                    value={skName}
                    onChange={(e) => setSkName(e.target.value)}
                    placeholder="Display Name (optional)"
                    className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  />
                  <select
                    value={skGroup}
                    onChange={(e) => setSkGroup(e.target.value)}
                    className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  >
                    <option value="coding">Preferred Group: coding</option>
                    <option value="agent">Preferred Group: agent</option>
                    <option value="assistant">Preferred Group: assistant</option>
                    <option value="text">Preferred Group: text</option>
                  </select>
                  <input
                    value={skTriggers}
                    onChange={(e) => setSkTriggers(e.target.value)}
                    placeholder="Auto-Trigger Regex (optional)"
                    className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                  />
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setSkAdvancedOpen((v) => !v)}
                    className="text-[11px] hover:underline"
                    style={{ color: "var(--accent)" }}
                  >
                    {skAdvancedOpen ? "▾ Hide Version, Permissions & Procedure" : "▸ Version, Permissions, Tools & Procedure"}
                  </button>
                  {skAdvancedOpen && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                      <input
                        value={skVer}
                        onChange={(e) => setSkVer(e.target.value)}
                        placeholder="Semver (auto patch bump if blank)"
                        className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                      />
                      <select
                        value={skPermLevel}
                        onChange={(e) => setSkPermLevel(e.target.value as "read" | "reversible" | "consequential")}
                        className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                      >
                        <option value="read">Max Permission: Level 1 (Read-Only)</option>
                        <option value="reversible">Max Permission: Level 2 (Reversible)</option>
                        <option value="consequential">Max Permission: Level 3 (Consequential)</option>
                      </select>
                      <input
                        value={skReqTools}
                        onChange={(e) => setSkReqTools(e.target.value)}
                        placeholder="Required tools comma list (optional)"
                        className="sm:col-span-2 px-3 py-1.5 rounded-lg border text-xs outline-none"
                        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                      />
                      <input
                        value={skProcedure}
                        onChange={(e) => setSkProcedure(e.target.value)}
                        placeholder="Execution procedure steps (optional)"
                        className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                      />
                      <input
                        value={skRestrictions}
                        onChange={(e) => setSkRestrictions(e.target.value)}
                        placeholder="Security restrictions (optional)"
                        className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                      />
                    </div>
                  )}
                </div>

                <textarea
                  rows={3}
                  value={skPrompt}
                  onChange={(e) => setSkPrompt(e.target.value)}
                  placeholder="System instructions for this skill (up to 8,000 chars)..."
                  className="w-full px-3 py-2 rounded-lg border text-xs outline-none"
                  style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                />

                <button
                  type="button"
                  disabled={extBusy || !skId.trim() || !skPrompt.trim()}
                  onClick={async () => {
                    setExtBusy(true);
                    try {
                      const perms =
                        skPermLevel === "consequential"
                          ? ["read", "reversible", "consequential"]
                          : skPermLevel === "reversible"
                            ? ["read", "reversible"]
                            : ["read"];
                      const reqTools = skReqTools
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean);
                      const saved = await saveCustomSkill(baseUrl, token, {
                        id: skId.trim(),
                        name: skName.trim() || skId.trim(),
                        group: skGroup,
                        ...(skVer.trim() ? { version: skVer.trim() } : {}),
                        requiredPermissions: perms,
                        ...(reqTools.length ? { requiredTools: reqTools } : {}),
                        ...(skProcedure.trim() ? { executionProcedure: skProcedure.trim() } : {}),
                        ...(skRestrictions.trim() ? { securityRestrictions: skRestrictions.trim() } : {}),
                        ...(skTriggers.trim() ? { triggers: skTriggers.trim() } : {}),
                        systemPrompt: skPrompt.trim(),
                      });
                      setSkId("");
                      setSkName("");
                      setSkVer("");
                      setSkTriggers("");
                      setSkReqTools("");
                      setSkProcedure("");
                      setSkRestrictions("");
                      setSkPrompt("");
                      setExtMsg(`✓ Saved ${saved.id} v${saved.version || "1.0.0"}`);
                      loadExtensions();
                      onExtensionsUpdated?.();
                    } catch (e) {
                      setExtMsg(`✗ ${(e as Error).message}`);
                    } finally {
                      setExtBusy(false);
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-xl font-medium text-xs disabled:opacity-50"
                  style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  Save Skill Manifest
                </button>

                <div className="space-y-1.5 max-h-64 overflow-y-auto pt-1">
                  {skillsList.map((sk) => {
                    const isCustom = Boolean(sk.isCustom || sk.updatedAt);
                    const hasHistory = Boolean(sk.versions && sk.versions.length > 0);
                    const maxPerm = sk.requiredPermissions?.includes("consequential")
                      ? "consequential"
                      : sk.requiredPermissions?.includes("reversible")
                        ? "reversible"
                        : "read";
                    return (
                      <div
                        key={sk.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs"
                        style={{
                          background: "var(--bg)",
                          borderColor: "var(--border)",
                          opacity: sk.enabled === false ? 0.55 : 1,
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 font-medium">
                            <span className="truncate">{sk.name || sk.id}</span>
                            <span className="font-mono text-[10px] opacity-65">v{sk.version || "1.0.0"}</span>
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px]"
                              style={{
                                background: isCustom ? "var(--accent-soft)" : "var(--surface)",
                                color: isCustom ? "var(--accent)" : "var(--muted)",
                              }}
                            >
                              {isCustom ? (sk.trustSource === "imported" ? "imported" : "custom") : sk.group || "built-in"}
                            </span>
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px]"
                              style={{ background: "var(--surface)", color: "var(--muted)" }}
                            >
                              {maxPerm}
                            </span>
                            {sk.enabled === false && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-red-500/15 text-[var(--bad)]">
                                disabled
                              </span>
                            )}
                          </div>
                          {sk.description && (
                            <div className="text-[11px] truncate" style={{ color: "var(--muted)" }}>
                              {sk.description}
                            </div>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={async () => {
                              await toggleSkillEnabled(baseUrl, token, sk.id, sk.enabled === false);
                              setExtMsg(`Skill ${sk.id} ${sk.enabled === false ? "enabled" : "disabled"}`);
                              loadExtensions();
                              onExtensionsUpdated?.();
                            }}
                            className="px-2 py-1 rounded-lg border text-[11px]"
                            style={{ borderColor: "var(--border)" }}
                          >
                            {sk.enabled === false ? "Enable" : "Disable"}
                          </button>
                          {hasHistory && (
                            <button
                              type="button"
                              onClick={async () => {
                                const rb = await rollbackCustomSkill(baseUrl, token, sk.id);
                                setExtMsg(`↩ Rolled back ${sk.id} to v${rb.version || "1.0.0"}`);
                                loadExtensions();
                                onExtensionsUpdated?.();
                              }}
                              className="px-2 py-1 rounded-lg border text-[11px]"
                              style={{ borderColor: "var(--border)" }}
                              title="Roll back to prior version snapshot"
                            >
                              Rollback
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSkId(sk.id);
                              setSkName(sk.name || sk.id);
                              setSkVer(sk.version || "");
                              setSkGroup(sk.group || "coding");
                              setSkTriggers(typeof sk.triggers === "string" ? sk.triggers : "");
                              setSkPermLevel(
                                sk.requiredPermissions?.includes("consequential")
                                  ? "consequential"
                                  : sk.requiredPermissions?.includes("reversible")
                                    ? "reversible"
                                    : "read",
                              );
                              setSkReqTools((sk.requiredTools || []).join(", "));
                              setSkProcedure(sk.executionProcedure || "");
                              setSkRestrictions(sk.securityRestrictions || "");
                              setSkPrompt(sk.systemPrompt || "");
                              setSkAdvancedOpen(true);
                            }}
                            className="px-2 py-1 rounded-lg border text-[11px]"
                            style={{ borderColor: "var(--border)" }}
                          >
                            Edit
                          </button>
                          {isCustom && (
                            <button
                              type="button"
                              onClick={async () => {
                                await deleteCustomSkill(baseUrl, token, sk.id);
                                setExtMsg(`Deleted custom skill: ${sk.id}`);
                                loadExtensions();
                                onExtensionsUpdated?.();
                              }}
                              className="p-1.5 rounded-lg border hover:bg-red-500/15"
                              style={{ borderColor: "var(--border)" }}
                              title="Delete custom skill"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-[var(--bad)]" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === "telemetry" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  {
                    k: "Requests / OK",
                    v: `${telReport?.telemetry.totalRequests ?? 0} (${telReport?.telemetry.successRate ?? 100}%)`,
                  },
                  {
                    k: "Cache Hit Rate",
                    v: `${telReport?.telemetry.cacheHits ?? 0} (${telReport?.telemetry.cacheHitRate ?? 0}%)`,
                  },
                  {
                    k: "Workers AI Neurons",
                    v: `${telReport?.quota?.workersAiNeuronsToday ?? 0}/${telReport?.quota?.workersAiSoftCap ?? 8500}`,
                  },
                  {
                    k: "Render Companion",
                    v: telReport?.renderBridge?.configured
                      ? telReport.renderMetrics
                        ? `WARM (${telReport.renderMetrics.memoryMB ?? "-"}MB)`
                        : telReport.renderBridge.warm
                          ? `WARM (${telReport.renderBridge.lastLatencyMs ?? 0}ms)`
                          : "IDLE"
                      : "Edge Only",
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.k}
                    className="p-2.5 rounded-xl border"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    <div className="text-[11px]" style={{ color: "var(--muted)" }}>
                      {kpi.k}
                    </div>
                    <div className="font-semibold text-xs mt-0.5 truncate">{kpi.v}</div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    setSyncMsg("Synchronizing catalog, KV & Render...");
                    try {
                      const r = await triggerFullStackSync(baseUrl, token);
                      setSyncMsg(
                        `✓ Synced at ${r.syncedAt?.slice(11, 19) || "now"} · Evo v${r.evolution?.epoch ?? "-"} · Render: ${r.render?.offloaded ? "reloaded" : r.render?.reason || "edge-only"}`,
                      );
                      loadTelemetry();
                    } catch (e) {
                      setSyncMsg(`✗ ${(e as Error).message}`);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-medium text-xs"
                  style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Sync Full Stack
                </button>
                <button
                  type="button"
                  onClick={loadTelemetry}
                  className="px-3 py-1.5 rounded-xl border text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={() => setAutoPoll((v) => !v)}
                  className="px-3 py-1.5 rounded-xl border text-xs"
                  style={{
                    background: autoPoll ? "var(--accent-soft)" : "var(--surface)",
                    borderColor: autoPoll ? "var(--accent)" : "var(--border)",
                    color: autoPoll ? "var(--accent)" : "var(--text-soft)",
                  }}
                >
                  {autoPoll ? "Live 5s: ON" : "Live 5s: OFF"}
                </button>
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(JSON.stringify(telReport, null, 2))}
                  className="px-3 py-1.5 rounded-xl border text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  Copy JSON
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await clearServerLogs(baseUrl, token);
                    loadTelemetry();
                  }}
                  className="px-3 py-1.5 rounded-xl border text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  Flush Logs
                </button>
              </div>

              {/* Isolated Subsystems Heartbeat + Watcher AI Self-Heal + arXiv/GitHub Auto-Evolve */}
              <div
                className="p-3 rounded-xl border space-y-2.5"
                style={{ background: "var(--surface)", borderColor: "var(--border)" }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <ShieldCheck className="w-4 h-4" style={{ color: "var(--accent)" }} />
                    <span>Watcher AI &amp; Subsystem Heartbeats</span>
                    <span
                      className="px-1.5 py-0.5 rounded text-[10px] font-medium"
                      style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                    >
                      {watchdog?.autopilot ? "Full Autopilot" : "Manual"} · Rollbacks: {watchdog?.autoRollbackCount ?? 0}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={wdBusy}
                      onClick={async () => {
                        setWdBusy(true);
                        setSyncMsg("Running Watcher AI diagnosis & arXiv/GitHub scan...");
                        try {
                          const r = await runWatchdogHeal(baseUrl, token, { trigger: "web_ui", withAi: true, withResearch: true });
                          const acts = Array.isArray(r.actions) && r.actions.length ? r.actions.join(", ") : "steady";
                          setSyncMsg(`🛡 Watchdog (${r.durationMs ?? 0}ms): ${acts}`);
                          loadTelemetry();
                        } catch (e) {
                          setSyncMsg(`✗ ${(e as Error).message}`);
                        } finally {
                          setWdBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium disabled:opacity-60"
                      style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                    >
                      <ShieldCheck className="w-3 h-3" /> {wdBusy ? "Healing..." : "Heal + Evolve"}
                    </button>
                    <button
                      type="button"
                      disabled={wdBusy}
                      onClick={async () => {
                        setWdBusy(true);
                        try {
                          await reviveWatchdogSubsystem(baseUrl, token, { subsystem: "all" });
                          setSyncMsg("♻ All isolated subsystems revived.");
                          loadTelemetry();
                        } finally {
                          setWdBusy(false);
                        }
                      }}
                      className="px-2 py-1 rounded-lg border text-[11px]"
                      style={{ borderColor: "var(--border)" }}
                    >
                      Revive All
                    </button>
                    <button
                      type="button"
                      disabled={wdBusy}
                      onClick={async () => {
                        setWdBusy(true);
                        try {
                          const r = await reviveWatchdogSubsystem(baseUrl, token, { rollback: true });
                          setSyncMsg(r.rolledBack ? "↩ Rolled back to pre-heal checkpoint." : "No rollback checkpoint active.");
                          loadTelemetry();
                        } finally {
                          setWdBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px]"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <RotateCcw className="w-3 h-3" /> Rollback
                    </button>
                    <button
                      type="button"
                      disabled={wdBusy}
                      onClick={async () => {
                        setWdBusy(true);
                        setSyncMsg("Probing parked quota buckets...");
                        try {
                          const r = await runQuotaCanaryHealer(baseUrl, token, 4);
                          const healed = Number(r?.healed ?? 0);
                          setSyncMsg(`✓ Canary Healer probed ${Number(r?.probed ?? 0)} keys, restored ${healed}`);
                          loadTelemetry();
                        } catch (e) {
                          setSyncMsg(`✗ ${(e as Error).message}`);
                        } finally {
                          setWdBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px]"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <RefreshCw className="w-3 h-3" /> Canary Heal
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {Object.entries(watchdog?.subsystems || {}).map(([name, hb]) => (
                    <div
                      key={name}
                      className="px-2 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-[11px]"
                      style={{ borderColor: "var(--border)", background: "var(--bg)" }}
                      title={hb.isolatedReason || hb.lastBeatAt || "idle"}
                    >
                      <span className="truncate font-mono">{name}</span>
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] uppercase font-bold shrink-0"
                        style={{
                          background:
                            hb.status === "isolated"
                              ? "rgba(239,68,68,.18)"
                              : hb.status === "degraded"
                                ? "rgba(245,158,11,.18)"
                                : "rgba(34,197,94,.16)",
                          color:
                            hb.status === "isolated"
                              ? "var(--bad)"
                              : hb.status === "degraded"
                                ? "var(--warn)"
                                : "var(--ok)",
                        }}
                      >
                        {hb.status}
                      </span>
                    </div>
                  ))}
                </div>

                {watchdog?.lastDiagnosis && (
                  <div className="text-[11px]" style={{ color: "var(--text-soft)" }}>
                    <span className="font-semibold">Latest Diagnosis:</span> {watchdog.lastDiagnosis}
                  </div>
                )}

                {((watchdog?.latestResearch?.arxivPapers?.length || 0) > 0 ||
                  (watchdog?.latestResearch?.githubUpdates?.length || 0) > 0) && (
                  <div className="grid sm:grid-cols-2 gap-2 pt-1 border-t" style={{ borderColor: "var(--border)" }}>
                    <div className="space-y-1">
                      <div className="text-[10px] uppercase tracking-wide font-semibold" style={{ color: "var(--muted)" }}>
                        arXiv AI Channel
                      </div>
                      {(watchdog?.latestResearch?.arxivPapers || []).slice(0, 3).map((p, i) => (
                        <a
                          key={i}
                          href={p.url || "#"}
                          target="_blank"
                          rel="noreferrer"
                          className="block text-[11px] truncate hover:underline"
                          style={{ color: "var(--text-soft)" }}
                          title={p.title}
                        >
                          • {p.title}
                        </a>
                      ))}
                    </div>
                    <div className="space-y-1">
                      <div className="text-[10px] uppercase tracking-wide font-semibold" style={{ color: "var(--muted)" }}>
                        GitHub MCP &amp; Model Feeds
                      </div>
                      {(watchdog?.latestResearch?.githubUpdates || []).slice(0, 3).map((g, i) => (
                        <a
                          key={i}
                          href={g.url || "#"}
                          target="_blank"
                          rel="noreferrer"
                          className="block text-[11px] truncate hover:underline"
                          style={{ color: "var(--text-soft)" }}
                          title={`${g.repo}: ${g.message}`}
                        >
                          • [{g.repo.split("/")[1] || g.repo}] {g.message}
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {syncMsg && (
                <div className="text-xs px-2.5 py-1.5 rounded-lg border" style={{ borderColor: "var(--border)", color: "var(--muted)" }}>
                  {syncMsg}
                </div>
              )}

              {/* Filters */}
              <div className="flex flex-wrap gap-2">
                <select
                  value={logLevel}
                  onChange={(e) => setLogLevel(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl border text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  <option value="all">All Levels</option>
                  <option value="error">Errors Only</option>
                  <option value="warn">Warnings</option>
                  <option value="info">Info</option>
                </select>
                <select
                  value={logSource}
                  onChange={(e) => setLogSource(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl border text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  <option value="all">All Sources</option>
                  <option value="edge">Edge</option>
                  <option value="render">Render</option>
                  <option value="cron">Cron</option>
                  <option value="telegram">Telegram</option>
                  <option value="sync">Sync</option>
                  <option value="watchdog">Watchdog</option>
                </select>
                <input
                  value={logQuery}
                  onChange={(e) => setLogQuery(e.target.value)}
                  placeholder="Filter logs by model, provider, error..."
                  className="flex-1 min-w-[160px] px-3 py-1.5 rounded-xl border text-xs outline-none"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                />
              </div>

              {/* Unified Log Stream */}
              <div
                className="rounded-xl border divide-y max-h-72 overflow-y-auto font-mono text-[11.5px]"
                style={{ background: "var(--code-bg)", borderColor: "var(--border)", color: "#e6edf3" }}
              >
                {(!telReport?.debugLogs || telReport.debugLogs.length === 0) && (
                  <div className="p-3 opacity-60">No matching debug logs yet.</div>
                )}
                {(telReport?.debugLogs || []).map((log) => (
                  <div key={log.id} className="p-2.5 border-white/10 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="opacity-55">{(log.ts || "").slice(11, 19)}</span>
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] uppercase font-bold"
                        style={{
                          background:
                            log.level === "error"
                              ? "rgba(239,68,68,.22)"
                              : log.level === "warn"
                                ? "rgba(245,158,11,.22)"
                                : "rgba(34,197,94,.16)",
                          color:
                            log.level === "error"
                              ? "var(--bad)"
                              : log.level === "warn"
                                ? "var(--warn)"
                                : "var(--ok)",
                        }}
                      >
                        {log.level}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] uppercase">
                        {log.source}
                      </span>
                      <span className="opacity-85">
                        {log.group} · {log.provider}/{log.model}
                      </span>
                      {log.latencyMs != null && (
                        <span className="opacity-55 ml-auto">{log.latencyMs}ms</span>
                      )}
                    </div>
                    <div className="break-words">{log.message}</div>
                    {log.detail && (
                      <div className="text-[10.5px] opacity-65 break-all">{log.detail}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "telegram" && (
            <div className="space-y-3">
              <p className="text-xs" style={{ color: "var(--muted)" }}>
                Two-way Telegram bot runs directly on your Cloudflare Worker webhook. Supported
                commands: <code>/start</code>, <code>/model</code>, <code>/persona</code>,{" "}
                <code>/skill</code>, <code>/agent</code>, <code>/img</code>,{" "}
                <code>/publish</code>, <code>/cron</code>, <code>/status</code>,{" "}
                <code>/clear</code>, plus photos, voice notes, documents, and URLs.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const j = await registerTelegramWebhook(baseUrl, token);
                    setTgInfo(JSON.stringify(j, null, 2));
                  }}
                  className="px-3.5 py-2 rounded-xl font-medium text-xs"
                  style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                >
                  Activate / Refresh Webhook
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const j = await checkTelegramWebhook(baseUrl, token);
                    setTgInfo(JSON.stringify(j, null, 2));
                  }}
                  className="px-3.5 py-2 rounded-xl border text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  Check Status
                </button>
              </div>
              {tgInfo && (
                <pre
                  className="p-3 rounded-xl border text-xs overflow-auto max-h-56"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  {tgInfo}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
