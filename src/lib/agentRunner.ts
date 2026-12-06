import {
  AgentMode,
  ExecutionPlanData,
  PendingToolApproval,
  TerminalEntry,
  ToolTraceItem,
} from "../types";
import {
  browserClickElement,
  browserEvalJs,
  browserFillElement,
  browserGetLogs,
  browserGetNetworkLogs,
  browserOpenUrl,
  browserReadPage,
} from "./browserBridge";
import {
  classifyShellRisk,
  deleteWorkspaceFile,
  editWorkspaceFile,
  killRunningCommand,
  listWorkspaceFiles,
  readWorkspaceFile,
  runShellCommandStream,
  searchWorkspaceCode,
  sendShellInput,
  setAgentNotification,
  undoCheckpoint,
  writeWorkspaceFile,
} from "./terminal";
import { inbuiltFetchUrl, inbuiltWebSearch } from "./webSearch";

interface OpenAiToolDef {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

interface ParsedToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

const MEMORY_PATH = ".sentinel/MEMORY.md";

const READONLY_TOOLS: OpenAiToolDef[] = [
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List files and folders inside the Sentinel workspace, saf:// external folder, or /sdcard.",
      parameters: {
        type: "object",
        properties: {
          dir: { type: "string", description: "Relative workspace dir, saf:// path, or /sdcard path." },
          maxDepth: { type: "number", description: "Depth 1-6 (default 3)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read numbered lines from a file in workspace, saf:// external folder, or /sdcard.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          startLine: { type: "number" },
          endLine: { type: "number" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_code",
      description: "Search for a text or regex pattern across files in the Sentinel workspace or /sdcard.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
          dir: { type: "string" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "memory_read",
      description: "Read persistent workspace memory notes from .sentinel/MEMORY.md.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "run_shell",
      description:
        "Execute a command in Sentinel AI's streaming built-in Android shell. In Plan Mode only read-only commands (ls, cat, pwd, grep, find, env, ps, df, uname) are permitted.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string" },
          cwd: { type: "string" },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_open",
      description: "Navigate Sentinel AI's built-in interactive browser (supports external URLs and http://127.0.0.1:<port> localhost previews).",
      parameters: {
        type: "object",
        properties: { url: { type: "string" } },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_read_page",
      description: "Read active browser page text, links, and @e1/@e2 indexed interactive buttons/inputs.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_console_logs",
      description: "Read JS console.log/warn/error entries from the built-in browser.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_network_logs",
      description: "Read captured fetch/XHR requests and HTTP statuses from the built-in browser.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "web_search",
      description: "Inbuilt keyless web search across DuckDuckGo, Wikipedia, GitHub repos, and arXiv papers.",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_url",
      description: "Fetch and extract clean readable text or JSON directly from any HTTP/HTTPS URL.",
      parameters: {
        type: "object",
        properties: { url: { type: "string" } },
        required: ["url"],
      },
    },
  },
];

const PLAN_ONLY_TOOL: OpenAiToolDef = {
  type: "function",
  function: {
    name: "submit_plan",
    description: "Present a structured execution plan card to the user with steps and risk ratings.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        summary: { type: "string" },
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              detail: { type: "string" },
              risk: { type: "string", enum: ["L1", "L2", "L3"] },
            },
            required: ["title"],
          },
        },
      },
      required: ["title", "summary", "steps"],
    },
  },
};

const BUILD_WRITE_TOOLS: OpenAiToolDef[] = [
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or overwrite a file (automatically records unified diff + undo checkpoint).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          content: { type: "string" },
          append: { type: "boolean" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description: "Replace exact text inside an existing file (records diff + undo checkpoint).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          target: { type: "string" },
          replacement: { type: "string" },
        },
        required: ["path", "target", "replacement"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "undo_edit",
      description: "Restore a file to its pre-edit snapshot by snapshotId.",
      parameters: {
        type: "object",
        properties: { snapshotId: { type: "string" } },
        required: ["snapshotId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_file",
      description: "Delete a file or directory (requires L3 approval).",
      parameters: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "memory_write",
      description: "Append a concise project note to persistent .sentinel/MEMORY.md.",
      parameters: {
        type: "object",
        properties: { note: { type: "string" } },
        required: ["note"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "terminal_send_input",
      description: "Send stdin text (append \\n for Enter) to a currently running shell command.",
      parameters: {
        type: "object",
        properties: { input: { type: "string" } },
        required: ["input"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "terminal_kill",
      description: "Terminate a currently running shell command (^C).",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_click",
      description: "Click an element by @eN ref from browser_read_page, CSS selector, or visible text.",
      parameters: {
        type: "object",
        properties: { target: { type: "string" } },
        required: ["target"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_fill",
      description: "Fill an input/textarea by @eN ref, CSS selector, name, or placeholder.",
      parameters: {
        type: "object",
        properties: {
          target: { type: "string" },
          value: { type: "string" },
        },
        required: ["target", "value"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "browser_eval_js",
      description: "Run JavaScript inside the visible built-in browser page and return its serialized value.",
      parameters: {
        type: "object",
        properties: { code: { type: "string" } },
        required: ["code"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "spawn_subagent",
      description: "Delegate an independent read-only research, code audit, or web-search subtask to a worker subagent and return its report.",
      parameters: {
        type: "object",
        properties: {
          role: { type: "string", description: "E.g. Researcher, Code Reviewer, Docs Analyst" },
          goal: { type: "string" },
        },
        required: ["role", "goal"],
      },
    },
  },
];

export function getToolsForMode(mode: AgentMode): OpenAiToolDef[] {
  return mode === "plan" ? [...READONLY_TOOLS, PLAN_ONLY_TOOL] : [...READONLY_TOOLS, ...BUILD_WRITE_TOOLS];
}

function summarizeArgs(args: Record<string, unknown>): string {
  return Object.entries(args || {})
    .slice(0, 3)
    .map(([k, v]) => {
      const str = typeof v === "string" ? v : JSON.stringify(v);
      return `${k}=${String(str).slice(0, 48)}`;
    })
    .join(", ");
}

function streamStepCompletionXhr(
  baseUrl: string,
  token: string,
  body: Record<string, unknown>,
  onTextDelta: (contentChunk: string, reasoningChunk: string, meta?: string) => void,
): { promise: Promise<{ text: string; reasoning: string; toolCalls: ParsedToolCall[]; meta?: string }>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  let aborted = false;

  const promise = new Promise<{ text: string; reasoning: string; toolCalls: ParsedToolCall[]; meta?: string }>(
    (resolve, reject) => {
      let seenLen = 0;
      let carry = "";
      let text = "";
      let reasoning = "";
      let meta = "";
      const tcMap = new Map<number, ParsedToolCall>();

      function consumeChunk(chunk: string) {
        const lines = (carry + chunk).split("\n");
        carry = lines.pop() || "";
        for (const raw of lines) {
          const line = raw.trim();
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const parsed = JSON.parse(payload);
            const choice = parsed?.choices?.[0];
            const delta = choice?.delta || choice?.message;
            if (!delta) continue;
            const c = delta.content || "";
            const r = delta.reasoning || delta.reasoning_content || "";
            if (c) text += c;
            if (r) reasoning += r;
            if (c || r) onTextDelta(c, r, meta || undefined);

            if (Array.isArray(delta.tool_calls)) {
              for (let i = 0; i < delta.tool_calls.length; i++) {
                const tc = delta.tool_calls[i];
                const idx = typeof tc.index === "number" ? tc.index : i;
                const prev = tcMap.get(idx) || {
                  id: tc.id || `tc_${Date.now()}_${idx}`,
                  name: "",
                  argumentsJson: "",
                };
                if (tc.id) prev.id = tc.id;
                if (tc.function?.name) prev.name += tc.function.name;
                if (typeof tc.function?.arguments === "string") {
                  prev.argumentsJson += tc.function.arguments;
                } else if (tc.function?.arguments && typeof tc.function.arguments === "object") {
                  prev.argumentsJson = JSON.stringify(tc.function.arguments);
                }
                tcMap.set(idx, prev);
              }
            }
          } catch {}
        }
      }

      xhr.open("POST", `${baseUrl.replace(/\/+$/, "")}/v1/chat/completions`, true);
      xhr.setRequestHeader("Content-Type", "application/json");
      if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      xhr.timeout = 90000;

      xhr.onreadystatechange = () => {
        if (xhr.readyState >= 2) {
          const prov = xhr.getResponseHeader("x-gateway-provider");
          const mdl = xhr.getResponseHeader("x-gateway-model");
          if (prov && mdl) meta = `${prov} / ${mdl}`;
        }
      };
      xhr.onprogress = () => {
        const next = xhr.responseText.slice(seenLen);
        seenLen = xhr.responseText.length;
        if (next) consumeChunk(next);
      };
      xhr.onload = () => {
        const rem = xhr.responseText.slice(seenLen);
        if (rem) consumeChunk(rem);
        if (xhr.status >= 200 && xhr.status < 300) {
          const ordered = [...tcMap.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
          resolve({ text, reasoning, toolCalls: ordered, meta: meta || undefined });
        } else {
          let errMsg = `HTTP ${xhr.status}`;
          try {
            errMsg = JSON.parse(xhr.responseText)?.error?.message || errMsg;
          } catch {}
          reject(new Error(errMsg));
        }
      };
      xhr.ontimeout = () => reject(new Error("Agent request timed out (90s)"));
      xhr.onerror = () => (aborted ? resolve({ text, reasoning, toolCalls: [] }) : reject(new Error("Network error")));
      xhr.onabort = () => resolve({ text, reasoning, toolCalls: [] });

      xhr.send(JSON.stringify(body));
    },
  );

  return {
    promise,
    abort: () => {
      aborted = true;
      xhr.abort();
    },
  };
}

export interface AgentTurnCallbacks {
  onDelta: (fullText: string, fullReasoning: string, meta?: string) => void;
  onToolTrace: (traces: ToolTraceItem[]) => void;
  onPlan: (plan: ExecutionPlanData) => void;
  onTerminalLog: (entry: TerminalEntry) => void;
  onRequestApproval: (approval: PendingToolApproval) => Promise<boolean>;
  onCancelApproval?: () => void;
  registerAbort: (abortFn: () => void) => void;
}

const SENSITIVE_CLICK_RE = /\b(delete|remove|destroy|pay|checkout|purchase|transfer|submit|sign\s*out|logout|revoke|confirm)\b/i;

export async function runToolAgentTurn(
  params: {
    baseUrl: string;
    token: string;
    model: string;
    persona: "kawaii" | "off";
    skill?: string;
    mode: AgentMode;
    messages: Array<Record<string, unknown>>;
    agentic: boolean;
  },
  cb: AgentTurnCallbacks,
): Promise<{ text: string; reasoning: string; meta?: string }> {
  let memoryNotes = "";
  try {
    const m = await readWorkspaceFile(MEMORY_PATH, 1, 80);
    if (m.content) memoryNotes = `\n[Workspace Memory (.sentinel/MEMORY.md)]\n${m.content}`;
  } catch {}

  const modeNote =
    (params.mode === "plan"
      ? "[PLAN MODE ACTIVE — READ-ONLY] Inspect files, browser, web_search, or read-only shell state. Do NOT mutate files or run destructive commands. Call `submit_plan` when ready."
      : "[BUILD MODE ACTIVE] You have live Android shell (`run_shell`), workspace/saf:// file tools (`write_file`, `edit_file` with diff+undo), built-in browser (`browser_open`, `browser_read_page`, `browser_click`, `browser_fill`, `browser_network_logs`), `web_search`, `fetch_url`, `memory_write`, and `spawn_subagent`.") +
    memoryNotes;

  const conversation: Array<Record<string, unknown>> = [
    { role: "system", content: modeNote },
    ...params.messages,
  ];
  const traces: ToolTraceItem[] = [];
  let aborted = false;
  let stepAbort: (() => void) | null = null;
  cb.registerAbort(() => {
    aborted = true;
    stepAbort?.();
    cb.onCancelApproval?.();
  });

  const tools = params.agentic ? getToolsForMode(params.mode) : undefined;
  let combinedText = "";
  let combinedReasoning = "";
  let finalMeta: string | undefined;

  if (params.agentic) {
    setAgentNotification(true, `Sentinel AI (${params.mode.toUpperCase()})`, "Running agent tool loop...");
  }

  try {
    for (let step = 0; step < 10; step++) {
      if (aborted) break;

      // OPENDEV-inspired anti-drift reminder on multi-step tool runs
      if (step === 3 || step === 7) {
        conversation.push({
          role: "system",
          content: "[Reminder] Stay focused on the user's goal, verify modified files/pages directly with tools, and avoid redundant calls.",
        });
      }

      let stepText = "";
      let stepReason = "";

      const job = streamStepCompletionXhr(
        params.baseUrl,
        params.token,
        {
          model: params.model || "auto",
          stream: true,
          persona: params.persona,
          ...(params.skill && params.skill !== "auto" ? { skill: params.skill } : {}),
          ...(tools ? { tools, tool_choice: "auto" } : {}),
          messages: conversation,
        },
        (c, r, meta) => {
          stepText += c;
          stepReason += r;
          if (meta) finalMeta = meta;
          cb.onDelta(
            combinedText + (combinedText && stepText ? "\n\n" : "") + stepText,
            combinedReasoning + stepReason,
            meta,
          );
        },
      );
      stepAbort = job.abort;
      const res = await job.promise;
      if (res.meta) finalMeta = res.meta;
      if (res.text) combinedText = combinedText ? `${combinedText}\n\n${res.text}` : res.text;
      if (res.reasoning) combinedReasoning += res.reasoning;

      if (aborted || !res.toolCalls.length) {
        return { text: combinedText, reasoning: combinedReasoning, meta: finalMeta };
      }

      conversation.push({
        role: "assistant",
        content: res.text || null,
        tool_calls: res.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: { name: tc.name, arguments: tc.argumentsJson || "{}" },
        })),
      });

      let planSubmitted = false;

      for (const tc of res.toolCalls) {
        if (aborted) break;
        let args: Record<string, any> = {};
        try {
          args = tc.argumentsJson ? JSON.parse(tc.argumentsJson) : {};
        } catch {
          args = {};
        }

        const traceIdx = traces.length;
        const risk: "L1" | "L2" | "L3" =
          tc.name === "delete_file" ||
          (tc.name === "run_shell" && classifyShellRisk(String(args.command || "")) === "destructive") ||
          (tc.name === "browser_click" && SENSITIVE_CLICK_RE.test(String(args.target || "")))
            ? "L3"
            : ["write_file", "edit_file", "run_shell", "browser_fill", "memory_write", "terminal_kill"].includes(tc.name)
              ? "L2"
              : "L1";

        traces.push({
          id: tc.id,
          tool: tc.name,
          argsSummary: summarizeArgs(args),
          status: "running",
          risk,
        });
        cb.onToolTrace([...traces]);

        const t0 = Date.now();
        let toolResult: unknown;
        let diffText: string | undefined;
        let snapId: string | undefined;
        let blockedErr: string | null = null;

        try {
          if (params.mode === "plan") {
            if (
              [
                "write_file",
                "edit_file",
                "delete_file",
                "undo_edit",
                "memory_write",
                "terminal_send_input",
                "terminal_kill",
                "browser_click",
                "browser_fill",
                "browser_eval_js",
                "spawn_subagent",
              ].includes(tc.name)
            ) {
              blockedErr = `Blocked in Plan Mode: '${tc.name}' requires Build Mode.`;
            } else if (tc.name === "run_shell" && classifyShellRisk(String(args.command || "")) !== "read") {
              blockedErr = `Blocked in Plan Mode: command '${args.command}' is mutating. Switch to Build Mode.`;
            }
          }

          if (!blockedErr && risk === "L3") {
            traces[traceIdx] = { ...traces[traceIdx], status: "awaiting_approval" };
            cb.onToolTrace([...traces]);
            const reason =
              tc.name === "delete_file"
                ? `Delete path: ${args.path}`
                : tc.name === "run_shell"
                  ? `Run potentially destructive command: ${args.command}`
                  : `Perform sensitive browser click: ${args.target}`;
            const approved = await cb.onRequestApproval({
              id: `${tc.id}_${Date.now()}`,
              toolName: tc.name,
              argsSummary: summarizeArgs(args),
              reason,
            });
            if (!approved) {
              traces[traceIdx] = {
                ...traces[traceIdx],
                status: "denied",
                outputPreview: "User denied L3 tool execution",
                durationMs: Date.now() - t0,
              };
              cb.onToolTrace([...traces]);
              conversation.push({
                role: "tool",
                tool_call_id: tc.id,
                content: JSON.stringify({ error: "Denied by user approval gate" }),
              });
              continue;
            }
            traces[traceIdx] = { ...traces[traceIdx], status: "running" };
            cb.onToolTrace([...traces]);
          }

          if (blockedErr) {
            traces[traceIdx] = {
              ...traces[traceIdx],
              status: "blocked",
              outputPreview: blockedErr,
              durationMs: Date.now() - t0,
            };
            cb.onToolTrace([...traces]);
            conversation.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify({ error: blockedErr }) });
            continue;
          }

          switch (tc.name) {
            case "list_files":
              toolResult = await listWorkspaceFiles(args.dir, Number(args.maxDepth || 3));
              break;
            case "read_file":
              toolResult = await readWorkspaceFile(String(args.path || ""), Number(args.startLine || 1), Number(args.endLine || 250));
              break;
            case "search_code":
              toolResult = await searchWorkspaceCode(String(args.query || ""), args.dir);
              break;
            case "memory_read":
              try {
                toolResult = await readWorkspaceFile(MEMORY_PATH, 1, 150);
              } catch {
                toolResult = { path: MEMORY_PATH, content: "(empty memory)" };
              }
              break;
            case "memory_write": {
              const line = `\n- [${new Date().toISOString().slice(0, 10)}] ${String(args.note || "").trim()}\n`;
              const wr = await writeWorkspaceFile(MEMORY_PATH, line, true);
              toolResult = wr;
              break;
            }
            case "write_file": {
              const wr = await writeWorkspaceFile(String(args.path || ""), String(args.content ?? ""), Boolean(args.append));
              diffText = wr.diff;
              snapId = wr.snapshotId;
              toolResult = wr;
              break;
            }
            case "edit_file": {
              const ed = await editWorkspaceFile(String(args.path || ""), String(args.target ?? ""), String(args.replacement ?? ""));
              diffText = ed.diff;
              snapId = ed.snapshotId;
              toolResult = ed;
              break;
            }
            case "undo_edit":
              toolResult = await undoCheckpoint(String(args.snapshotId || ""));
              break;
            case "delete_file":
              toolResult = { deleted: await deleteWorkspaceFile(String(args.path || "")) };
              break;
            case "run_shell": {
              const r = await runShellCommandStream(String(args.command || ""), args.cwd, () => {});
              cb.onTerminalLog({
                id: `term_${Date.now()}`,
                cmd: String(args.command || ""),
                cwd: r.cwd,
                stdout: r.stdout,
                stderr: r.stderr,
                exitCode: r.exitCode,
                durationMs: r.durationMs,
                at: Date.now(),
              });
              toolResult = r;
              break;
            }
            case "terminal_send_input":
              toolResult = { sent: await sendShellInput(String(args.input ?? "")) };
              break;
            case "terminal_kill":
              toolResult = { killed: await killRunningCommand() };
              break;
            case "browser_open":
              toolResult = await browserOpenUrl(String(args.url || ""));
              break;
            case "browser_read_page":
              toolResult = await browserReadPage();
              break;
            case "browser_click":
              toolResult = await browserClickElement(String(args.target || ""));
              break;
            case "browser_fill":
              toolResult = await browserFillElement(String(args.target || ""), String(args.value ?? ""));
              break;
            case "browser_eval_js":
              toolResult = await browserEvalJs(String(args.code || ""));
              break;
            case "browser_console_logs":
              toolResult = browserGetLogs();
              break;
            case "browser_network_logs":
              toolResult = browserGetNetworkLogs();
              break;
            case "web_search": {
              const hits = await inbuiltWebSearch(String(args.query || ""));
              toolResult = { query: args.query, count: hits.length, results: hits };
              break;
            }
            case "fetch_url":
              toolResult = await inbuiltFetchUrl(String(args.url || ""));
              break;
            case "spawn_subagent": {
              const role = String(args.role || "Researcher");
              const subGoal = String(args.goal || "");
              const subRes = await runToolAgentTurn(
                {
                  baseUrl: params.baseUrl,
                  token: params.token,
                  model: params.model,
                  persona: "off",
                  mode: "plan", // read-only worker safety
                  messages: [{ role: "user", content: `[Subagent Role: ${role}]\nTask: ${subGoal}\nReturn concise verified findings.` }],
                  agentic: true,
                },
                {
                  onDelta: () => {},
                  onToolTrace: () => {},
                  onPlan: () => {},
                  onTerminalLog: cb.onTerminalLog,
                  onRequestApproval: async () => false,
                  registerAbort: () => {},
                },
              );
              toolResult = { role, summary: subRes.text.slice(0, 4000) };
              break;
            }
            case "submit_plan": {
              const planData: ExecutionPlanData = {
                title: String(args.title || "Execution Plan"),
                summary: String(args.summary || ""),
                steps: Array.isArray(args.steps)
                  ? args.steps.map((s: any) => ({
                      title: String(s?.title || "Step"),
                      detail: s?.detail ? String(s.detail) : undefined,
                      risk: s?.risk === "L3" || s?.risk === "L2" ? s.risk : "L1",
                    }))
                  : [],
              };
              cb.onPlan(planData);
              planSubmitted = true;
              toolResult = { ok: true, planPresented: true };
              break;
            }
            default:
              throw new Error(`Unknown tool: ${tc.name}`);
          }

          const serialized = JSON.stringify(toolResult ?? {});
          traces[traceIdx] = {
            ...traces[traceIdx],
            status: "done",
            outputPreview: serialized.slice(0, 600),
            ...(diffText ? { diff: diffText } : {}),
            ...(snapId ? { snapshotId: snapId } : {}),
            durationMs: Date.now() - t0,
          };
          cb.onToolTrace([...traces]);
          conversation.push({
            role: "tool",
            tool_call_id: tc.id,
            content: serialized.slice(0, 12000),
          });
        } catch (e) {
          const msg = (e as Error).message || "Tool execution failed";
          traces[traceIdx] = {
            ...traces[traceIdx],
            status: "error",
            outputPreview: msg,
            durationMs: Date.now() - t0,
          };
          cb.onToolTrace([...traces]);
          conversation.push({
            role: "tool",
            tool_call_id: tc.id,
            content: JSON.stringify({ error: msg }),
          });
        }
      }

      if (planSubmitted) {
        return { text: combinedText, reasoning: combinedReasoning, meta: finalMeta };
      }
    }
  } finally {
    if (params.agentic) setAgentNotification(false);
  }

  return { text: combinedText, reasoning: combinedReasoning, meta: finalMeta };
}
