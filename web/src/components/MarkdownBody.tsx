import React, { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import hljs from "highlight.js/lib/common";
import { Check, ChevronDown, ChevronRight, Copy, Sparkles } from "lucide-react";

function extractThink(raw: string, explicitReasoning?: string) {
  let clean = raw || "";
  const thinks: string[] = [];
  if (explicitReasoning?.trim()) thinks.push(explicitReasoning.trim());

  const thinkRegex = /<think>([\s\S]*?)<\/think>/gi;
  let match: RegExpExecArray | null;
  while ((match = thinkRegex.exec(clean)) !== null) {
    if (match[1]?.trim()) thinks.push(match[1].trim());
  }
  clean = clean.replace(thinkRegex, "").trim();

  // Also handle still-streaming unclosed <think>
  const openIdx = clean.indexOf("<think>");
  if (openIdx !== -1 && clean.indexOf("</think>", openIdx) === -1) {
    const partial = clean.slice(openIdx + 7).trim();
    if (partial) thinks.push(partial);
    clean = clean.slice(0, openIdx).trim();
  }

  return {
    thinking: thinks.join("\n\n").trim(),
    answer: clean,
  };
}

function CodeBlock({
  className,
  children,
}: {
  className?: string;
  children?: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const rawCode = String(children || "").replace(/\n$/, "");
  const langMatch = /language-([a-zA-Z0-9_+-]+)/.exec(className || "");
  const lang = langMatch?.[1] || "text";

  const highlighted = useMemo(() => {
    try {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(rawCode, { language: lang }).value;
      }
      return hljs.highlightAuto(rawCode).value;
    } catch {
      return rawCode
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    }
  }, [rawCode, lang]);

  return (
    <div
      className="my-3 overflow-hidden rounded-xl border"
      style={{ borderColor: "var(--border)", background: "var(--code-bg)" }}
    >
      <div
        className="flex items-center justify-between px-3 py-1.5 text-xs border-b"
        style={{
          borderColor: "rgba(255,255,255,0.09)",
          color: "#a8adb8",
          background: "rgba(255,255,255,0.03)",
        }}
      >
        <span className="font-mono uppercase tracking-wider text-[11px]">{lang}</span>
        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(rawCode);
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] hover:bg-white/10 transition"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? "Copied" : "Copy code"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 text-[13px] leading-relaxed m-0">
        <code
          className="font-mono text-[#e6edf3]"
          dangerouslySetInnerHTML={{ __html: highlighted }}
        />
      </pre>
    </div>
  );
}

export function MarkdownBody({
  content,
  reasoning,
}: {
  content: string;
  reasoning?: string;
}) {
  const { thinking, answer } = useMemo(
    () => extractThink(content, reasoning),
    [content, reasoning],
  );
  const [openThink, setOpenThink] = useState(false);

  return (
    <div>
      {thinking && (
        <div
          className="mb-3 rounded-xl border text-xs overflow-hidden"
          style={{ borderColor: "var(--border)", background: "var(--surface)" }}
        >
          <button
            type="button"
            onClick={() => setOpenThink((v) => !v)}
            className="w-full flex items-center justify-between px-3 py-2 text-left transition hover:opacity-90"
            style={{ color: "var(--muted)" }}
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
              Reasoning process
            </span>
            {openThink ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
          {openThink && (
            <div
              className="px-3 pb-3 pt-1 whitespace-pre-wrap leading-relaxed border-t font-mono text-[11.5px]"
              style={{ borderColor: "var(--border)", color: "var(--text-soft)" }}
            >
              {thinking}
            </div>
          )}
        </div>
      )}
      <div className="md-prose">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            code({ className, children, ...props }) {
              const isBlock = Boolean(className?.includes("language-")) || String(children).includes("\n");
              if (isBlock) {
                return <CodeBlock className={className}>{children}</CodeBlock>;
              }
              return (
                <code className={className} {...props}>
                  {children}
                </code>
              );
            },
          }}
        >
          {answer || (thinking ? "_Thinking..._" : "")}
        </ReactMarkdown>
      </div>
    </div>
  );
}
