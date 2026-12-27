import { useRef, useState } from "react";
import { Brain, FileText, FolderKanban, Plus, Sparkles, Trash2, Upload } from "lucide-react";
import {
  ChatSession,
  CustomPersonality,
  GlobalContextConfig,
  ProjectContextDoc,
  ProjectItem,
  SkillInfo,
} from "../types";
import { BUILTIN_PERSONALITIES, resolvePersonalityId } from "../lib/workspace";

interface WorkspaceContextPanelProps {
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

export function WorkspaceContextPanel({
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
}: WorkspaceContextPanelProps) {
  const [sub, setSub] = useState<"projects" | "personalities" | "context">("projects");
  const docFileRef = useRef<HTMLInputElement>(null);

  // Project draft
  const [pEditId, setPEditId] = useState<string | null>(null);
  const [pName, setPName] = useState("");
  const [pDesc, setPDesc] = useState("");
  const [pInstr, setPInstr] = useState("");
  const [pModel, setPModel] = useState("auto");
  const [pSkill, setPSkill] = useState("auto");
  const [pPersId, setPPersId] = useState("");
  const [pDocs, setPDocs] = useState<ProjectContextDoc[]>([]);
  const [docTitle, setDocTitle] = useState("");
  const [docBody, setDocBody] = useState("");

  // Personality draft
  const [persEditId, setPersEditId] = useState<string | null>(null);
  const [persName, setPersName] = useState("");
  const [persTone, setPersTone] = useState("");
  const [persInstr, setPersInstr] = useState("");

  const allPersonalities = [...BUILTIN_PERSONALITIES, ...personalities];
  const activePersId = activeChat ? resolvePersonalityId(activeChat) : "kawaii";

  function loadProjectIntoForm(p: ProjectItem) {
    setPEditId(p.id);
    setPName(p.name);
    setPDesc(p.description || "");
    setPInstr(p.instructions);
    setPModel(p.defaultModel || "auto");
    setPSkill(p.defaultSkill || "auto");
    setPPersId(p.defaultPersonalityId || "");
    setPDocs(p.contextDocs || []);
  }

  function resetProjectForm() {
    setPEditId(null);
    setPName("");
    setPDesc("");
    setPInstr("");
    setPModel("auto");
    setPSkill("auto");
    setPPersId("");
    setPDocs([]);
  }

  async function handleDocUpload(files: FileList | null) {
    if (!files) return;
    const added: ProjectContextDoc[] = [];
    for (const file of Array.from(files)) {
      if (file.size > 200_000) {
        onNotify(`Skipped ${file.name} (max 200KB per knowledge file)`);
        continue;
      }
      const txt = await file.text();
      added.push({
        id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        content: txt.slice(0, 30_000),
        updatedAt: Date.now(),
      });
    }
    if (added.length) {
      setPDocs((prev) => [...prev, ...added]);
      onNotify(`Added ${added.length} knowledge file(s) to draft`);
    }
  }

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5">
        {[
          { id: "projects" as const, label: `Projects (${projects.length})`, icon: FolderKanban },
          { id: "personalities" as const, label: `Personalities (${allPersonalities.length})`, icon: Sparkles },
          { id: "context" as const, label: "Global & Chat Context", icon: Brain },
        ].map((item) => {
          const Icon = item.icon;
          const active = sub === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSub(item.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition"
              style={{
                background: active ? "var(--accent-soft)" : "var(--surface)",
                borderColor: active ? "var(--accent)" : "var(--border)",
                color: active ? "var(--accent)" : "var(--text-soft)",
              }}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* PROJECTS */}
      {sub === "projects" && (
        <div className="space-y-4">
          <div
            className="p-3.5 rounded-xl border space-y-2.5"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold">
                {pEditId ? "Edit Project Workspace" : "Create New Project"}
              </div>
              {pEditId && (
                <button
                  type="button"
                  onClick={resetProjectForm}
                  className="text-[11px] hover:underline"
                  style={{ color: "var(--muted)" }}
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                placeholder="Project Name (e.g. Novel Book 2, SaaS API)"
                className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                style={{ background: "var(--bg)", borderColor: "var(--border)" }}
              />
              <input
                value={pDesc}
                onChange={(e) => setPDesc(e.target.value)}
                placeholder="Short description (optional)"
                className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                style={{ background: "var(--bg)", borderColor: "var(--border)" }}
              />
              <select
                value={pModel}
                onChange={(e) => setPModel(e.target.value)}
                className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                style={{ background: "var(--bg)", borderColor: "var(--border)" }}
              >
                {models.map((m) => (
                  <option key={m} value={m}>
                    Default Model: {m}
                  </option>
                ))}
              </select>
              <select
                value={pPersId}
                onChange={(e) => setPPersId(e.target.value)}
                className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                style={{ background: "var(--bg)", borderColor: "var(--border)" }}
              >
                <option value="">Default Personality: Keep Current</option>
                {allPersonalities.map((pers) => (
                  <option key={pers.id} value={pers.id}>
                    Personality: {pers.name}
                  </option>
                ))}
              </select>
            </div>

            {skills.length > 0 && (
              <select
                value={pSkill}
                onChange={(e) => setPSkill(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border text-xs outline-none"
                style={{ background: "var(--bg)", borderColor: "var(--border)" }}
              >
                <option value="auto">Default Cloud Skill: auto</option>
                {skills.map((s) => (
                  <option key={s.id} value={s.id}>
                    Default Skill: {s.id}
                  </option>
                ))}
              </select>
            )}

            <textarea
              rows={3}
              value={pInstr}
              onChange={(e) => setPInstr(e.target.value)}
              placeholder="Project custom instructions (applied automatically to every chat inside this project)..."
              className="w-full px-3 py-2 rounded-lg border text-xs outline-none"
              style={{ background: "var(--bg)", borderColor: "var(--border)" }}
            />

            {/* Project Knowledge Files / Snippets */}
            <div className="p-2.5 rounded-lg border space-y-2" style={{ borderColor: "var(--border)", background: "var(--bg)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium">
                  Project Knowledge Docs ({pDocs.length})
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={docFileRef}
                    type="file"
                    multiple
                    accept=".txt,.md,.json,.csv,.js,.ts,.tsx,.py,.yml,.yaml"
                    className="hidden"
                    onChange={(e) => {
                      handleDocUpload(e.target.files);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => docFileRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px]"
                    style={{ borderColor: "var(--border)" }}
                  >
                    <Upload className="w-3 h-3" /> Upload Text File
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                <input
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder="Doc title (e.g. lore-bible.md)"
                  className="px-2.5 py-1 rounded-lg border text-[11px] outline-none"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                />
                <input
                  value={docBody}
                  onChange={(e) => setDocBody(e.target.value)}
                  placeholder="Paste context snippet..."
                  className="sm:col-span-2 px-2.5 py-1 rounded-lg border text-[11px] outline-none"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                />
              </div>
              {docTitle.trim() && docBody.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setPDocs((prev) => [
                      ...prev,
                      {
                        id: `doc_${Date.now()}`,
                        name: docTitle.trim(),
                        content: docBody.trim(),
                        updatedAt: Date.now(),
                      },
                    ]);
                    setDocTitle("");
                    setDocBody("");
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px]"
                  style={{ borderColor: "var(--accent)", color: "var(--accent)" }}
                >
                  <Plus className="w-3 h-3" /> Attach Snippet to Project
                </button>
              )}

              {pDocs.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {pDocs.map((d) => (
                    <span
                      key={d.id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px]"
                      style={{ borderColor: "var(--border)", background: "var(--surface)" }}
                    >
                      <FileText className="w-3 h-3" style={{ color: "var(--accent)" }} />
                      <span className="max-w-[140px] truncate">{d.name}</span>
                      <button
                        type="button"
                        onClick={() => setPDocs((prev) => prev.filter((x) => x.id !== d.id))}
                        className="opacity-65 hover:opacity-100"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={!pName.trim()}
              onClick={() => {
                const proj: ProjectItem = {
                  id: pEditId || `proj_${Date.now().toString(36)}`,
                  name: pName.trim(),
                  description: pDesc.trim(),
                  instructions: pInstr.trim(),
                  contextDocs: pDocs,
                  defaultModel: pModel || "auto",
                  defaultSkill: pSkill || "auto",
                  defaultPersonalityId: pPersId || undefined,
                  updatedAt: Date.now(),
                };
                onSaveProject(proj);
                if (!pEditId && onAssignProject) {
                  onAssignProject(proj.id);
                }
                resetProjectForm();
                onNotify(`✓ Project "${proj.name}" saved`);
              }}
              className="px-3.5 py-1.5 rounded-xl font-medium text-xs disabled:opacity-50"
              style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
            >
              {pEditId ? "Update Project" : "Save Project"}
            </button>
          </div>

          <div className="space-y-1.5">
            {projects.length === 0 && (
              <div className="text-xs px-1" style={{ color: "var(--muted)" }}>
                No projects yet. Create one above to keep instructions, files, and chats organized.
              </div>
            )}
            {projects.map((p) => {
              const attached = activeChat?.projectId === p.id;
              return (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate">{p.name}</div>
                    <div className="text-[11px] truncate" style={{ color: "var(--muted)" }}>
                      {p.description || `${p.contextDocs?.length || 0} knowledge doc(s)`} · Model:{" "}
                      {p.defaultModel || "auto"}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {onAssignProject && (
                      <button
                        type="button"
                        onClick={() => onAssignProject(attached ? null : p.id)}
                        className="px-2.5 py-1 rounded-lg border text-[11px]"
                        style={{
                          background: attached ? "var(--accent-soft)" : "var(--bg)",
                          borderColor: attached ? "var(--accent)" : "var(--border)",
                          color: attached ? "var(--accent)" : "var(--text-soft)",
                        }}
                      >
                        {attached ? "Active in Chat ✓" : "Attach to Chat"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => loadProjectIntoForm(p)}
                      className="px-2 py-1 rounded-lg border text-[11px]"
                      style={{ borderColor: "var(--border)" }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteProject(p.id);
                        if (pEditId === p.id) resetProjectForm();
                      }}
                      className="p-1.5 rounded-lg border hover:bg-red-500/15"
                      style={{ borderColor: "var(--border)" }}
                      title="Delete project"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-[var(--bad)]" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* CUSTOM PERSONALITIES */}
      {sub === "personalities" && (
        <div className="space-y-4">
          <div
            className="p-3.5 rounded-xl border space-y-2.5"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold">
                {persEditId ? "Edit Custom Personality" : "Create Custom Personality"}
              </div>
              {persEditId && (
                <button
                  type="button"
                  onClick={() => {
                    setPersEditId(null);
                    setPersName("");
                    setPersTone("");
                    setPersInstr("");
                  }}
                  className="text-[11px] hover:underline"
                  style={{ color: "var(--muted)" }}
                >
                  Cancel
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                value={persName}
                onChange={(e) => setPersName(e.target.value)}
                placeholder="Name (e.g. Blunt Code Reviewer, Gentle Mentor)"
                className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                style={{ background: "var(--bg)", borderColor: "var(--border)" }}
              />
              <input
                value={persTone}
                onChange={(e) => setPersTone(e.target.value)}
                placeholder="Tone tags (e.g. Direct, Socratic, Warm)"
                className="px-3 py-1.5 rounded-lg border text-xs outline-none"
                style={{ background: "var(--bg)", borderColor: "var(--border)" }}
              />
            </div>

            <textarea
              rows={3}
              value={persInstr}
              onChange={(e) => setPersInstr(e.target.value)}
              placeholder="Voice, style, rules, and formatting preferences for this personality..."
              className="w-full px-3 py-2 rounded-lg border text-xs outline-none"
              style={{ background: "var(--bg)", borderColor: "var(--border)" }}
            />

            <button
              type="button"
              disabled={!persName.trim() || !persInstr.trim()}
              onClick={() => {
                const pers: CustomPersonality = {
                  id: persEditId || `pers_${Date.now().toString(36)}`,
                  name: persName.trim(),
                  tone: persTone.trim(),
                  instructions: persInstr.trim(),
                  builtIn: false,
                  updatedAt: Date.now(),
                };
                onSavePersonality(pers);
                onSelectPersonality?.(pers.id);
                setPersEditId(null);
                setPersName("");
                setPersTone("");
                setPersInstr("");
                onNotify(`✓ Personality "${pers.name}" saved & activated`);
              }}
              className="px-3.5 py-1.5 rounded-xl font-medium text-xs disabled:opacity-50"
              style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
            >
              {persEditId ? "Update Personality" : "Save & Use Personality"}
            </button>
          </div>

          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {allPersonalities.map((p) => {
              const active = activePersId === p.id;
              return (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 font-medium truncate">
                      <span>{p.name}</span>
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px]"
                        style={{ background: "var(--bg)", color: "var(--muted)" }}
                      >
                        {p.builtIn ? "preset" : "custom"}
                      </span>
                    </div>
                    <div className="text-[11px] truncate" style={{ color: "var(--muted)" }}>
                      {p.tone || p.instructions}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {onSelectPersonality && (
                      <button
                        type="button"
                        onClick={() => onSelectPersonality(p.id)}
                        className="px-2.5 py-1 rounded-lg border text-[11px]"
                        style={{
                          background: active ? "var(--accent-soft)" : "var(--bg)",
                          borderColor: active ? "var(--accent)" : "var(--border)",
                          color: active ? "var(--accent)" : "var(--text-soft)",
                        }}
                      >
                        {active ? "Active ✓" : "Use"}
                      </button>
                    )}
                    {!p.builtIn && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setPersEditId(p.id);
                            setPersName(p.name);
                            setPersTone(p.tone || "");
                            setPersInstr(p.instructions);
                          }}
                          className="px-2 py-1 rounded-lg border text-[11px]"
                          style={{ borderColor: "var(--border)" }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeletePersonality(p.id)}
                          className="p-1.5 rounded-lg border hover:bg-red-500/15"
                          style={{ borderColor: "var(--border)" }}
                          title="Delete custom personality"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-[var(--bad)]" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* GLOBAL & CHAT CONTEXT */}
      {sub === "context" && (
        <div className="space-y-4">
          <div
            className="p-3.5 rounded-xl border space-y-2.5"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold">Global Custom Instructions &amp; Memory</div>
                <div className="text-[11px]" style={{ color: "var(--muted)" }}>
                  Applied across all conversations and agent loops automatically.
                </div>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={globalContext.enabled}
                  onChange={(e) =>
                    onChangeGlobalContext({ ...globalContext, enabled: e.target.checked })
                  }
                />
                <span>Enabled</span>
              </label>
            </div>

            <textarea
              rows={2}
              value={globalContext.aboutUser}
              onChange={(e) =>
                onChangeGlobalContext({ ...globalContext, aboutUser: e.target.value })
              }
              placeholder="What should Sentient know about you? (role, tech stack, language, timezone...)"
              className="w-full px-3 py-2 rounded-lg border text-xs outline-none"
              style={{ background: "var(--bg)", borderColor: "var(--border)" }}
            />
            <textarea
              rows={2}
              value={globalContext.responseStyle}
              onChange={(e) =>
                onChangeGlobalContext({ ...globalContext, responseStyle: e.target.value })
              }
              placeholder="How should it respond by default? (concise answers, pnpm over npm, structured examples...)"
              className="w-full px-3 py-2 rounded-lg border text-xs outline-none"
              style={{ background: "var(--bg)", borderColor: "var(--border)" }}
            />
            <textarea
              rows={3}
              value={globalContext.memoryNotes}
              onChange={(e) =>
                onChangeGlobalContext({ ...globalContext, memoryNotes: e.target.value })
              }
              placeholder="Standing context / memory facts (ongoing goals, project links, style rules...)"
              className="w-full px-3 py-2 rounded-lg border text-xs outline-none"
              style={{ background: "var(--bg)", borderColor: "var(--border)" }}
            />
          </div>

          {activeChat && onChangeChatContext && (
            <div
              className="p-3.5 rounded-xl border space-y-2"
              style={{ background: "var(--surface)", borderColor: "var(--border)" }}
            >
              <div className="text-xs font-semibold">
                Current Chat Context Override ({activeChat.title || "Current chat"})
              </div>
              <textarea
                rows={3}
                value={activeChat.chatContext || ""}
                onChange={(e) => onChangeChatContext(e.target.value)}
                placeholder="Extra background notes, constraints, or temporary context specific to just this chat..."
                className="w-full px-3 py-2 rounded-lg border text-xs outline-none"
                style={{ background: "var(--bg)", borderColor: "var(--border)" }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
