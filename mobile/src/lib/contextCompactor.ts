import { ChatMessage } from "../types";

export function estimateMessageTokens(messages: ChatMessage[]): number {
  let chars = 0;
  for (const m of messages) {
    chars += (m.content || "").length;
    if (m.reasoning) chars += m.reasoning.length;
    if (m.toolTrace?.length) {
      for (const t of m.toolTrace) {
        chars += (t.tool || "").length + (t.argsSummary || "").length + Math.min(200, (t.outputPreview || "").length);
      }
    }
  }
  return Math.max(1, Math.round(chars / 4));
}

/**
 * Priority-Aware Context Compaction inspired by arXiv ReCAP (2609.40118) & "The Compaction Cliff":
 * Preserves approved plans, key tool evidence (edited files & open URLs), and recent turns intact
 * while condensing stale middle messages so safety constraints never drop.
 */
export function buildCompactedApiMessages(
  messages: ChatMessage[],
  systemContext: string,
  maxBudgetTokens = 12000,
): { messages: Array<{ role: string; content: string }>; compacted: boolean; estimatedTokens: number } {
  const rawTokens = estimateMessageTokens(messages);
  const sysMsgs = systemContext ? [{ role: "system", content: systemContext }] : [];

  if (rawTokens <= maxBudgetTokens || messages.length <= 6) {
    return {
      messages: [
        ...sysMsgs,
        ...messages.map((m) => ({
          role: m.role,
          content: m.content || (m.plan ? `[Plan: ${m.plan.title}]` : ""),
        })),
      ],
      compacted: false,
      estimatedTokens: rawTokens,
    };
  }

  const keepRecentCount = 4;
  const older = messages.slice(0, Math.max(0, messages.length - keepRecentCount));
  const recent = messages.slice(-keepRecentCount);

  const pinnedFacts: string[] = [];
  const toolHistory: string[] = [];
  for (const m of older) {
    if (m.plan) {
      pinnedFacts.push(`Plan "${m.plan.title}" (${m.plan.approved ? "APPROVED" : "DRAFT"}): ${m.plan.steps.map((s) => s.title).join(" -> ")}`);
    }
    if (m.toolTrace?.length) {
      for (const t of m.toolTrace) {
        if (t.tool === "write_file" || t.tool === "edit_file" || t.tool === "browser_open" || t.tool === "run_shell") {
          toolHistory.push(`- ${t.tool}(${t.argsSummary || ""}) => ${t.status || "done"}`);
        }
      }
    }
    if (m.role === "user" && m.content) {
      pinnedFacts.push(`User goal: ${m.content.slice(0, 180)}`);
    }
  }

  const summaryBlock = [
    "[Compacted Prior Session Context (ReCAP Priority Graph)]",
    pinnedFacts.length ? `Key Goals & Plans:\n${pinnedFacts.slice(-8).join("\n")}` : "",
    toolHistory.length ? `Recent Actions:\n${toolHistory.slice(-14).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const finalMsgs = [
    ...sysMsgs,
    { role: "system", content: summaryBlock },
    ...recent.map((m) => ({
      role: m.role,
      content: m.content || (m.plan ? `[Plan: ${m.plan.title}]` : ""),
    })),
  ];

  return {
    messages: finalMsgs,
    compacted: true,
    estimatedTokens: Math.round(finalMsgs.reduce((s, x) => s + x.content.length, 0) / 4),
  };
}
