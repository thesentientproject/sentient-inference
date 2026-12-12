import React, { useRef, useState } from "react";
import {
  ArrowUp,
  Brain,
  FileText,
  Globe,
  Image as ImageIcon,
  Mic,
  MicOff,
  Paperclip,
  Plug,
  Square,
  X,
} from "lucide-react";
import { Attachment, CustomPersonality, SkillInfo } from "../types";
import { compressImageFile } from "../lib/gateway";

interface ComposerProps {
  input: string;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  attachments: Attachment[];
  setAttachments: React.Dispatch<React.SetStateAction<Attachment[]>>;
  isStreaming: boolean;
  agentic: boolean;
  onToggleAgentic: () => void;
  personalityId: string;
  personalities: CustomPersonality[];
  onChangePersonality: (id: string) => void;
  hasContextActive: boolean;
  onOpenContext: () => void;
  skill: string;
  onChangeSkill: (s: string) => void;
  skills: SkillInfo[];
  pinnedMcpCount?: number;
  onOpenExtensions?: () => void;
  onSend: () => void;
  onStop: () => void;
  onGenerateImage: () => void;
  onNotify: (msg: string) => void;
}

export function Composer({
  input,
  setInput,
  attachments,
  setAttachments,
  isStreaming,
  agentic,
  onToggleAgentic,
  personalityId,
  personalities,
  onChangePersonality,
  hasContextActive,
  onOpenContext,
  skill,
  onChangeSkill,
  skills,
  pinnedMcpCount = 0,
  onOpenExtensions,
  onSend,
  onStop,
  onGenerateImage,
  onNotify,
}: ComposerProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recRef = useRef<{ stop: () => void } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [listening, setListening] = useState(false);

  async function processFiles(files: FileList | File[] | null) {
    if (!files) return;
    const next: Attachment[] = [];
    for (const file of Array.from(files)) {
      if (file.type.startsWith("image/")) {
        try {
          const dataUrl = await compressImageFile(file);
          next.push({
            id: `${Date.now()}_${Math.random()}`,
            type: "image",
            name: file.name || "image.jpg",
            dataUrl,
          });
        } catch {
          onNotify("Could not process attached image.");
        }
      } else if (file.size < 300_000) {
        const text = await file.text();
        next.push({
          id: `${Date.now()}_${Math.random()}`,
          type: "text",
          name: file.name || "notes.txt",
          text: text.slice(0, 20_000),
        });
      } else {
        onNotify(`Skipped ${file.name} (file larger than 300KB).`);
      }
    }
    if (next.length) setAttachments((prev) => [...prev, ...next]);
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items || [];
    const imgs: File[] = [];
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) imgs.push(f);
      }
    }
    if (imgs.length) processFiles(imgs);
  }

  function toggleVoice() {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      onNotify("Voice input isn't supported in this browser.");
      return;
    }
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = "en-US";
    rec.onresult = (ev) => {
      const t = ev.results?.[0]?.[0]?.transcript || "";
      if (t) setInput((prev) => (prev ? `${prev} ${t}` : t));
    };
    rec.onend = () => {
      setListening(false);
      recRef.current = null;
    };
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  function autoResize(el: HTMLTextAreaElement) {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }

  const canSend = input.trim().length > 0 || attachments.length > 0;

  return (
    <div
      className="compact-composer shrink-0 px-3 sm:px-6 pt-2"
      style={{ paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}
    >
      <div className="mx-auto w-full max-w-[780px]">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            processFiles(e.dataTransfer.files);
          }}
          className="rounded-[24px] border transition-colors shadow-lg"
          style={{
            background: "var(--composer)",
            borderColor: dragging ? "var(--accent)" : "var(--border-strong)",
            boxShadow: "var(--shadow)",
          }}
        >
          {/* Attachments Shelf */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 px-4 pt-3 pb-1">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
                  style={{
                    background: "var(--surface)",
                    borderColor: "var(--border)",
                  }}
                >
                  {att.type === "image" && att.dataUrl ? (
                    <img
                      src={att.dataUrl}
                      alt={att.name}
                      className="w-7 h-7 rounded-md object-cover"
                    />
                  ) : (
                    <FileText className="w-4 h-4" style={{ color: "var(--accent)" }} />
                  )}
                  <span className="max-w-[140px] truncate">{att.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((x) => x.id !== att.id))
                    }
                    className="p-0.5 rounded-full hover:bg-white/10"
                    style={{ color: "var(--muted)" }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Input Box */}
          <div className="px-4 pt-3 pb-1">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                autoResize(e.target);
              }}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (canSend && !isStreaming) onSend();
                }
              }}
              placeholder="How can I help you today? (Drop files, paste images, or /img ...)"
              className="w-full resize-none bg-transparent outline-none text-[15.5px] leading-relaxed max-h-[180px]"
              style={{ color: "var(--text)" }}
            />
          </div>

          {/* Pill Controls Bar */}
          <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1">
            <input
              ref={fileRef}
              type="file"
              multiple
              accept="image/*,.txt,.md,.js,.ts,.tsx,.py,.json,.html,.css,.csv,.log"
              className="hidden"
              onChange={(e) => {
                processFiles(e.target.files);
                e.target.value = "";
              }}
            />

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 min-w-0">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="p-2 rounded-full border shrink-0 transition hover:opacity-85"
                style={{
                  background: "var(--surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-soft)",
                }}
                title="Attach image or code/text file"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={toggleVoice}
                className="p-2 rounded-full border shrink-0 transition hover:opacity-85"
                style={{
                  background: listening ? "var(--accent-soft)" : "var(--surface)",
                  borderColor: listening ? "var(--accent)" : "var(--border)",
                  color: listening ? "var(--accent)" : "var(--text-soft)",
                }}
                title="Voice dictation"
              >
                {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={onToggleAgentic}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium shrink-0 transition"
                style={{
                  background: agentic ? "var(--accent-soft)" : "var(--surface)",
                  borderColor: agentic ? "var(--accent)" : "var(--border)",
                  color: agentic ? "var(--accent)" : "var(--muted)",
                }}
                title="Enable Web Search & Gateway Tools"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Web Agent</span>
              </button>

              <select
                value={personalityId}
                onChange={(e) => onChangePersonality(e.target.value)}
                className="px-2.5 py-1.5 rounded-full border text-xs outline-none shrink-0 max-w-[145px]"
                style={{
                  background: personalityId !== "neutral" ? "var(--accent-soft)" : "var(--surface)",
                  borderColor: personalityId !== "neutral" ? "var(--accent)" : "var(--border)",
                  color: personalityId !== "neutral" ? "var(--accent)" : "var(--muted)",
                }}
                title="AI Personality Preset or Custom Persona"
              >
                {personalities.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={onOpenContext}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs shrink-0 transition hover:opacity-90"
                style={{
                  background: hasContextActive ? "var(--accent-soft)" : "var(--surface)",
                  borderColor: hasContextActive ? "var(--accent)" : "var(--border)",
                  color: hasContextActive ? "var(--accent)" : "var(--text-soft)",
                }}
                title="Projects, Global Memory & Chat Context"
              >
                <Brain className="w-3.5 h-3.5" />
                <span>Context</span>
              </button>

              {skills.length > 0 && (
                <select
                  value={skill}
                  onChange={(e) => onChangeSkill(e.target.value)}
                  className="px-2.5 py-1.5 rounded-full border text-xs outline-none shrink-0 max-w-[140px]"
                  style={{
                    background: "var(--surface)",
                    borderColor: "var(--border)",
                    color: "var(--text-soft)",
                  }}
                  title="Cloud Skill"
                >
                  <option value="auto">Auto Skill</option>
                  {skills.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id}
                    </option>
                  ))}
                </select>
              )}

              {onOpenExtensions && (
                <button
                  type="button"
                  onClick={onOpenExtensions}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs shrink-0 transition hover:opacity-90"
                  style={{
                    background: pinnedMcpCount > 0 ? "var(--accent-soft)" : "var(--surface)",
                    borderColor: pinnedMcpCount > 0 ? "var(--accent)" : "var(--border)",
                    color: pinnedMcpCount > 0 ? "var(--accent)" : "var(--text-soft)",
                  }}
                  title="Manage Custom MCP Connectors & Cloud Skills"
                >
                  <Plug className="w-3.5 h-3.5" />
                  <span>{pinnedMcpCount > 0 ? `MCP (${pinnedMcpCount})` : "MCP & Skills"}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onGenerateImage}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs shrink-0 transition hover:opacity-90"
                style={{
                  background: "var(--surface)",
                  borderColor: "var(--border)",
                  color: "var(--text-soft)",
                }}
                title="Generate FLUX Image"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>/img</span>
              </button>
            </div>

            {/* Circular Send / Stop */}
            {isStreaming ? (
              <button
                type="button"
                onClick={onStop}
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition hover:opacity-90"
                style={{ background: "var(--text)", color: "var(--bg)" }}
                title="Stop generating"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!canSend}
                onClick={onSend}
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition disabled:opacity-35"
                style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
                title="Send message"
              >
                <ArrowUp className="w-4 h-4 stroke-[2.5]" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
