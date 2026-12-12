import { NativeEventEmitter, NativeModules, Platform } from "react-native";

export interface ShellRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  cwd: string;
  durationMs: number;
}

export interface FsEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
}

export interface SearchHit {
  path: string;
  line: number;
  text: string;
}

export interface FileMutationResult {
  ok: boolean;
  path: string;
  bytes?: number;
  snapshotId?: string;
  diff?: string;
}

const NativeTerm = NativeModules.SoulTerminal as
  | {
      getWorkspaceInfo: () => Promise<{
        workspaceDir: string;
        sdcardDir: string;
        shellPath: string;
        nativeLibDir?: string;
        abi?: string;
        safUri?: string;
      }>;
      pickExternalFolder: () => Promise<string | null>;
      clearSafFolder: () => Promise<boolean>;
      setAgentNotification: (active: boolean, title: string | null, detail: string | null) => Promise<boolean>;
      launchTermuxCommand: (command: string, workDir: string | null) => Promise<boolean>;
      sendShellInput: (text: string) => Promise<boolean>;
      killRunningCommand: () => Promise<boolean>;
      runCommand: (command: string, cwd: string | null, timeoutMs: number) => Promise<ShellRunResult>;
      runCommandStream: (command: string, cwd: string | null, reqId: string, timeoutMs: number) => Promise<ShellRunResult>;
      listFiles: (dirPath: string | null, maxDepth: number) => Promise<FsEntry[]>;
      readFile: (
        filePath: string,
        startLine: number,
        endLine: number,
      ) => Promise<{ path: string; totalLines: number; startLine: number; endLine: number; content: string }>;
      writeFile: (filePath: string, content: string, append: boolean) => Promise<FileMutationResult>;
      editFile: (filePath: string, target: string, replacement: string) => Promise<FileMutationResult>;
      undoCheckpoint: (snapId: string) => Promise<{ ok: boolean; restoredPath: string; existedBefore: boolean }>;
      deleteFile: (filePath: string) => Promise<boolean>;
      searchCode: (query: string, dirPath: string | null) => Promise<SearchHit[]>;
    }
  | undefined;

const emitter = NativeTerm ? new NativeEventEmitter(NativeModules.SoulTerminal) : null;

export function hasNativeTerminal(): boolean {
  return Boolean(NativeTerm);
}

export async function getWorkspaceInfo() {
  if (!NativeTerm) {
    return { workspaceDir: "/sentinel-workspace", sdcardDir: "/sdcard", shellPath: "/system/bin/sh", safUri: "" };
  }
  return NativeTerm.getWorkspaceInfo();
}

export async function pickExternalFolder(): Promise<string | null> {
  if (!NativeTerm) throw new Error("SAF folder picker requires the Android APK.");
  return NativeTerm.pickExternalFolder();
}

export async function clearSafFolder(): Promise<boolean> {
  if (!NativeTerm) return false;
  return NativeTerm.clearSafFolder();
}

export async function setAgentNotification(active: boolean, title?: string, detail?: string): Promise<void> {
  if (!NativeTerm) return;
  try {
    await NativeTerm.setAgentNotification(active, title || null, detail || null);
  } catch {
    // ignore background notification denial cleanly
  }
}

export async function launchTermuxCommand(command: string, workDir?: string): Promise<boolean> {
  if (!NativeTerm) throw new Error("Requires Android APK.");
  return NativeTerm.launchTermuxCommand(command, workDir || null);
}

export async function sendShellInput(text: string): Promise<boolean> {
  if (!NativeTerm) return false;
  return NativeTerm.sendShellInput(text);
}

export async function runShellCommand(command: string, cwd?: string, timeoutMs = 30000): Promise<ShellRunResult> {
  if (!NativeTerm) {
    return {
      stdout: "",
      stderr: Platform.OS === "android" ? "Native SoulTerminal module unavailable." : "Shell runs on Android APK.",
      exitCode: 127,
      timedOut: false,
      cwd: cwd || "/sentinel-workspace",
      durationMs: 0,
    };
  }
  return NativeTerm.runCommand(command, cwd || null, timeoutMs);
}

export async function runShellCommandStream(
  command: string,
  cwd: string | undefined,
  onChunk: (stream: "stdout" | "stderr", line: string) => void,
  timeoutMs = 45000,
): Promise<ShellRunResult> {
  if (!NativeTerm) return runShellCommand(command, cwd, timeoutMs);
  const reqId = `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const sub = emitter?.addListener("SentinelTermOut", (ev: { reqId?: string; stream?: "stdout" | "stderr"; line?: string }) => {
    if (ev?.reqId === reqId && typeof ev.line === "string") {
      onChunk(ev.stream || "stdout", ev.line);
    }
  });
  try {
    return await NativeTerm.runCommandStream(command, cwd || null, reqId, timeoutMs);
  } finally {
    sub?.remove();
  }
}

export async function killRunningCommand(): Promise<boolean> {
  if (!NativeTerm) return false;
  return NativeTerm.killRunningCommand();
}

export async function listWorkspaceFiles(dirPath?: string, maxDepth = 3): Promise<FsEntry[]> {
  if (!NativeTerm) return [];
  return NativeTerm.listFiles(dirPath || null, maxDepth);
}

export async function readWorkspaceFile(filePath: string, startLine = 1, endLine = 250) {
  if (!NativeTerm) throw new Error("SoulTerminal native filesystem not available.");
  return NativeTerm.readFile(filePath, startLine, endLine);
}

export async function writeWorkspaceFile(filePath: string, content: string, append = false) {
  if (!NativeTerm) throw new Error("SoulTerminal native filesystem not available.");
  return NativeTerm.writeFile(filePath, content, append);
}

export async function editWorkspaceFile(filePath: string, target: string, replacement: string) {
  if (!NativeTerm) throw new Error("SoulTerminal native filesystem not available.");
  return NativeTerm.editFile(filePath, target, replacement);
}

export async function undoCheckpoint(snapshotId: string) {
  if (!NativeTerm) throw new Error("SoulTerminal checkpoint engine not available.");
  return NativeTerm.undoCheckpoint(snapshotId);
}

export async function deleteWorkspaceFile(filePath: string) {
  if (!NativeTerm) throw new Error("SoulTerminal native filesystem not available.");
  return NativeTerm.deleteFile(filePath);
}

export async function searchWorkspaceCode(query: string, dirPath?: string): Promise<SearchHit[]> {
  if (!NativeTerm) return [];
  return NativeTerm.searchCode(query, dirPath || null);
}

const SAFE_READONLY_CMDS = new Set([
  "ls",
  "pwd",
  "cat",
  "head",
  "tail",
  "grep",
  "find",
  "wc",
  "stat",
  "df",
  "du",
  "uname",
  "id",
  "env",
  "printenv",
  "date",
  "which",
  "echo",
  "ps",
]);

export function classifyShellRisk(cmd: string): "read" | "write" | "destructive" {
  const s = cmd.trim();
  if (!s) return "read";
  if (/[><]/.test(s) || /\|\s*(sh|bash|tee|rm|xargs)\b/.test(s)) return "destructive";
  if (/\b(rm|rmdir|mkfs|dd|chmod|chown|kill|pkill|reboot|shutdown|su)\b/.test(s)) return "destructive";
  if (/[;&`$\n]/.test(s)) {
    const parts = s.split(/[;&|\n]+/).map((p) => p.trim()).filter(Boolean);
    const allSafe = parts.every((p) => SAFE_READONLY_CMDS.has(p.split(/\s+/)[0] || ""));
    return allSafe ? "read" : "write";
  }
  const head = s.split(/\s+/)[0] || "";
  return SAFE_READONLY_CMDS.has(head) ? "read" : "write";
}
