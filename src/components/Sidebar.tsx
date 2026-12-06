import { useMemo, useState } from "react";
import {
  Activity,
  BookOpen,
  CalendarClock,
  FolderKanban,
  MessageSquare,
  Palette,
  PanelLeftClose,
  Plug,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ChatSession, ProjectItem, ThemeId } from "../types";
import { THEMES } from "../lib/gateway";
import { StudioTabId } from "./StudioModal";

interface SidebarProps {
  openDesktop: boolean;
  openMobile: boolean;
  onCloseMobile: () => void;
  onToggleDesktop: () => void;
  chats: ChatSession[];
  activeId: string;
  onSelectChat: (id: string) => void;
  onNewChat: () => void;
  onDeleteChat: (id: string) => void;
  theme: ThemeId;
  onCycleTheme: () => void;
  connected: boolean;
  onOpenStudio: (tab: StudioTabId) => void;
  projects: ProjectItem[];
  selectedProjectId: string | null;
  onSelectProjectFilter: (id: string | null) => void;
}

export function Sidebar({
  openDesktop,
  openMobile,
  onCloseMobile,
  onToggleDesktop,
  chats,
  activeId,
  onSelectChat,
  onNewChat,
  onDeleteChat,
  theme,
  onCycleTheme,
  connected,
  onOpenStudio,
  projects,
  selectedProjectId,
  onSelectProjectFilter,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const currentTheme = THEMES.find((t) => t.id === theme) || THEMES[0];

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const scoped = selectedProjectId
      ? chats.filter((c) => c.projectId === selectedProjectId)
      : chats;
    const list = q
      ? scoped.filter((c) => c.title.toLowerCase().includes(q))
      : scoped;
    const now = Date.now();
    const dayMs = 86400_000;
    const today: ChatSession[] = [];
    const recent: ChatSession[] = [];
    for (const c of list) {
      if (now - c.updatedAt < dayMs) today.push(c);
      else recent.push(c);
    }
    return { today, recent };
  }, [chats, query]);

  const inner = (
    <div
      className="flex flex-col h-full w-[272px] border-r select-none"
      style={{
        background: "var(--sidebar)",
        borderColor: "var(--border)",
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "max(10px, env(safe-area-inset-bottom))",
      }}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 pt-3 pb-2 gap-2">
        <div className="flex items-center gap-2 font-semibold text-[15px]">
          <span
            className="w-7 h-7 rounded-lg flex items-center justify-center"
            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
          >
            <Sparkles className="w-4 h-4" />
          </span>
          <span className="font-serif text-[17px] tracking-tight">Sentient</span>
        </div>
        <button
          type="button"
          onClick={() => {
            onCloseMobile();
            onToggleDesktop();
          }}
          className="p-1.5 rounded-lg hover:bg-white/5 transition"
          style={{ color: "var(--muted)" }}
          title="Toggle sidebar"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* New Chat Button */}
      <div className="px-3 py-1.5 space-y-2">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[13.5px] font-medium border transition hover:opacity-90"
          style={{
            background: "var(--surface)",
            borderColor: "var(--border)",
            color: "var(--text)",
          }}
        >
          <Plus className="w-4 h-4" style={{ color: "var(--accent)" }} />
          New chat
        </button>

        {chats.length > 4 && (
          <div
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs"
            style={{
              background: "var(--bg)",
              borderColor: "var(--border)",
              color: "var(--muted)",
            }}
          >
            <Search className="w-3.5 h-3.5 shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats..."
              className="w-full bg-transparent outline-none text-xs"
              style={{ color: "var(--text)" }}
            />
          </div>
        )}
      </div>

      {/* Chat List */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-4">
        {projects.length > 0 && (
          <div className="px-1 space-y-1.5">
            <div className="flex items-center justify-between px-1.5">
              <span
                className="text-[11px] font-medium uppercase tracking-wider"
                style={{ color: "var(--muted)" }}
              >
                Projects
              </span>
              <button
                type="button"
                onClick={() => {
                  onOpenStudio("projects");
                  onCloseMobile();
                }}
                className="text-[11px] hover:underline"
                style={{ color: "var(--accent)" }}
              >
                Manage
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => onSelectProjectFilter(null)}
                className="px-2 py-0.5 rounded-lg border text-[11px] transition"
                style={{
                  background: !selectedProjectId ? "var(--accent-soft)" : "var(--bg)",
                  borderColor: !selectedProjectId ? "var(--accent)" : "var(--border)",
                  color: !selectedProjectId ? "var(--accent)" : "var(--text-soft)",
                }}
              >
                All
              </button>
              {projects.map((p) => {
                const active = selectedProjectId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectProjectFilter(active ? null : p.id)}
                    className="px-2 py-0.5 rounded-lg border text-[11px] truncate max-w-[140px] transition"
                    style={{
                      background: active ? "var(--accent-soft)" : "var(--bg)",
                      borderColor: active ? "var(--accent)" : "var(--border)",
                      color: active ? "var(--accent)" : "var(--text-soft)",
                    }}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {[
          { label: "Today", items: grouped.today },
          { label: "Previous", items: grouped.recent },
        ].map(
          (sec) =>
            sec.items.length > 0 && (
              <div key={sec.label}>
                <div
                  className="px-2.5 mb-1 text-[11px] font-medium uppercase tracking-wider"
                  style={{ color: "var(--muted)" }}
                >
                  {sec.label}
                </div>
                <div className="space-y-0.5">
                  {sec.items.map((c) => {
                    const active = c.id === activeId;
                    return (
                      <div
                        key={c.id}
                        onClick={() => {
                          onSelectChat(c.id);
                          onCloseMobile();
                        }}
                        className="group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl cursor-pointer text-[13px] transition"
                        style={{
                          background: active ? "var(--surface-hover)" : "transparent",
                          color: active ? "var(--text)" : "var(--text-soft)",
                        }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <MessageSquare
                            className="w-3.5 h-3.5 shrink-0 opacity-60"
                            style={{
                              color: active ? "var(--accent)" : "var(--muted)",
                            }}
                          />
                          <span className="truncate">{c.title || "New chat"}</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteChat(c.id);
                          }}
                          className="opacity-70 lg:opacity-0 lg:group-hover:opacity-80 hover:opacity-100 p-1 rounded hover:bg-black/20 transition"
                          style={{ color: "var(--muted)" }}
                          title="Delete chat"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ),
        )}
      </div>

      {/* Footer Quick Tools & Connection */}
      <div
        className="px-3 pt-2.5 border-t space-y-1.5"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              onOpenStudio("publish");
              onCloseMobile();
            }}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs border transition hover:opacity-90"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border)",
              color: "var(--text-soft)",
            }}
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
            <span className="truncate">Publish</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenStudio("cron");
              onCloseMobile();
            }}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs border transition hover:opacity-90"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border)",
              color: "var(--text-soft)",
            }}
          >
            <CalendarClock className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
            <span className="truncate">Cron &amp; Render</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              onOpenStudio("extensions");
              onCloseMobile();
            }}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs border transition hover:opacity-90"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border)",
              color: "var(--text-soft)",
            }}
          >
            <Plug className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
            <span className="truncate">MCP &amp; Skills</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenStudio("telemetry");
              onCloseMobile();
            }}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs border transition hover:opacity-90"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border)",
              color: "var(--text-soft)",
            }}
          >
            <Activity className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
            <span className="truncate">Telemetry</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              onOpenStudio("projects");
              onCloseMobile();
            }}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs border transition hover:opacity-90"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border)",
              color: "var(--text-soft)",
            }}
          >
            <FolderKanban className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
            <span className="truncate">Projects</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenStudio("planner");
              onCloseMobile();
            }}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs border transition hover:opacity-90"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border)",
              color: "var(--text-soft)",
            }}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
            <span className="truncate">SOUL Agent</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onCycleTheme}
            className="flex-1 flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs border transition hover:opacity-90 min-w-0"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border)",
              color: "var(--text)",
            }}
            title="Cycle theme"
          >
            <Palette className="w-3.5 h-3.5 shrink-0" style={{ color: currentTheme.dot }} />
            <span className="truncate">{currentTheme.label}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenStudio("connect");
              onCloseMobile();
            }}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs border transition hover:opacity-90"
            style={{
              background: "var(--surface)",
              borderColor: connected ? "var(--border)" : "var(--accent)",
              color: connected ? "var(--text)" : "var(--accent)",
            }}
            title="Gateway Settings & Token"
          >
            <span
              className="w-2 h-2 rounded-full"
              style={{ background: connected ? "var(--ok)" : "var(--bad)" }}
            />
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop / Wide Landscape docked sidebar */}
      <aside
        className={`hidden lg:block h-full shrink-0 overflow-hidden transition-all duration-200 ${
          openDesktop ? "w-[272px]" : "w-0"
        }`}
      >
        {openDesktop && inner}
      </aside>

      {/* Tablet / Phone slide-over drawer */}
      {openMobile && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-[2px]"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full shadow-2xl">{inner}</div>
        </div>
      )}
    </>
  );
}
