import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { Copy, FolderOpen, Play, Square, Terminal as TerminalIcon, Trash2 } from "lucide-react-native";
import { TerminalEntry, ThemePalette } from "../types";
import {
  FsEntry,
  getWorkspaceInfo,
  killRunningCommand,
  listWorkspaceFiles,
  runShellCommand,
} from "../lib/terminal";

interface TerminalPaneProps {
  visible: boolean;
  palette: ThemePalette;
  entries: TerminalEntry[];
  onAddEntry: (entry: TerminalEntry) => void;
  onClear: () => void;
}

const QUICK_CMDS = ["ls -la", "pwd", "uname -a", "df -h", "which sh", "env | sort"];

export function TerminalPane({ visible, palette, entries, onAddEntry, onClear }: TerminalPaneProps) {
  const scrollRef = useRef<ScrollView>(null);
  const [cwd, setCwd] = useState("/sentinel-workspace");
  const [cmdInput, setCmdInput] = useState("");
  const [running, setRunning] = useState(false);
  const [showFiles, setShowFiles] = useState(false);
  const [files, setFiles] = useState<FsEntry[]>([]);

  useEffect(() => {
    getWorkspaceInfo()
      .then((info) => {
        if (info.workspaceDir) setCwd(info.workspaceDir);
      })
      .catch(() => {});
  }, []);

  async function refreshFiles(dir?: string) {
    try {
      const list = await listWorkspaceFiles(dir || cwd, 2);
      setFiles(list);
    } catch {
      setFiles([]);
    }
  }

  async function execCommand(raw?: string) {
    const command = (raw ?? cmdInput).trim();
    if (!command || running) return;
    if (!raw) setCmdInput("");

    // Handle `cd <dir>` directly so cwd persists across commands
    if (/^cd(\s+.*)?$/.test(command)) {
      const target = command.slice(2).trim() || ".";
      setRunning(true);
      try {
        const res = await runShellCommand(`cd ${JSON.stringify(target)} && pwd`, cwd);
        if (res.exitCode === 0 && res.stdout.trim()) {
          setCwd(res.stdout.trim().split("\n").pop() || cwd);
        }
        onAddEntry({
          id: `t_${Date.now()}`,
          cmd: command,
          cwd,
          stdout: res.stdout,
          stderr: res.stderr,
          exitCode: res.exitCode,
          durationMs: res.durationMs,
          at: Date.now(),
        });
      } finally {
        setRunning(false);
      }
      return;
    }

    setRunning(true);
    try {
      const res = await runShellCommand(command, cwd);
      if (res.cwd) setCwd(res.cwd);
      onAddEntry({
        id: `t_${Date.now()}`,
        cmd: command,
        cwd: res.cwd || cwd,
        stdout: res.stdout,
        stderr: res.stderr,
        exitCode: res.exitCode,
        durationMs: res.durationMs,
        at: Date.now(),
      });
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
    } catch (e) {
      onAddEntry({
        id: `t_${Date.now()}`,
        cmd: command,
        cwd,
        stdout: "",
        stderr: (e as Error).message,
        exitCode: 1,
        durationMs: 0,
        at: Date.now(),
      });
    } finally {
      setRunning(false);
    }
  }

  return (
    <View style={[styles.wrap, { display: visible ? "flex" : "none", backgroundColor: palette.codeBg }]}>
      {/* Terminal Header */}
      <View style={[styles.header, { backgroundColor: palette.sidebar, borderColor: palette.border }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
          <TerminalIcon size={14} color={palette.accent} />
          <Text numberOfLines={1} style={{ color: palette.text, fontSize: 12, fontFamily: "monospace", flex: 1 }}>
            {cwd}
          </Text>
        </View>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Pressable
            onPress={() => {
              const next = !showFiles;
              setShowFiles(next);
              if (next) refreshFiles();
            }}
            style={[
              styles.hdBtn,
              {
                backgroundColor: showFiles ? palette.accentSoft : palette.surface,
                borderColor: showFiles ? palette.accent : palette.border,
              },
            ]}
          >
            <FolderOpen size={13} color={showFiles ? palette.accent : palette.textSoft} />
            <Text style={{ color: showFiles ? palette.accent : palette.textSoft, fontSize: 11 }}>Files</Text>
          </Pressable>
          <Pressable
            onPress={onClear}
            style={[styles.hdBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Trash2 size={13} color={palette.muted} />
          </Pressable>
        </View>
      </View>

      {/* Workspace Files Drawer */}
      {showFiles && (
        <View style={[styles.filesBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <ScrollView style={{ maxHeight: 120 }}>
            {files.length === 0 ? (
              <Text style={{ color: palette.muted, fontSize: 11 }}>Workspace is empty. Use Build Mode or `touch`/`mkdir`.</Text>
            ) : (
              files.map((f) => (
                <Pressable
                  key={f.path}
                  onPress={() => {
                    if (f.isDirectory) {
                      execCommand(`cd ${JSON.stringify(f.path)}`);
                      refreshFiles(f.path);
                    } else {
                      execCommand(`head -n 80 ${JSON.stringify(f.path)}`);
                    }
                  }}
                  style={styles.fileRow}
                >
                  <Text style={{ color: f.isDirectory ? palette.accent : palette.textSoft, fontFamily: "monospace", fontSize: 11 }}>
                    {f.isDirectory ? `📁 ${f.name}/` : `📄 ${f.name} (${f.size}B)`}
                  </Text>
                </Pressable>
              ))
            )}
          </ScrollView>
        </View>
      )}

      {/* Output Log */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        keyboardShouldPersistTaps="handled"
      >
        {entries.length === 0 ? (
          <View style={{ paddingVertical: 20 }}>
            <Text style={{ color: palette.accent, fontFamily: "monospace", fontSize: 12, fontWeight: "700" }}>
              Sentinel AI Built-In Android Shell (/system/bin/sh + POSIX toybox)
            </Text>
            <Text style={{ color: "#94a3b8", fontFamily: "monospace", fontSize: 11, marginTop: 6, lineHeight: 17 }}>
              Commands typed here or executed by Build Mode agents stream below. Workspace files live in {cwd}.
            </Text>
          </View>
        ) : (
          entries.map((e) => (
            <View key={e.id} style={[styles.entryCard, { borderColor: palette.border }]}>
              <View style={styles.entryTop}>
                <Text selectable style={{ color: palette.accent, fontFamily: "monospace", fontSize: 12, flex: 1 }}>
                  $ {e.cmd}
                </Text>
                <Text
                  style={{
                    color: e.exitCode === 0 ? palette.ok : palette.bad,
                    fontFamily: "monospace",
                    fontSize: 10,
                    fontWeight: "700",
                  }}
                >
                  exit {e.exitCode} · {Math.round(e.durationMs)}ms
                </Text>
                <Pressable
                  onPress={() => Clipboard.setStringAsync(`${e.stdout}\n${e.stderr}`.trim())}
                  hitSlop={6}
                >
                  <Copy size={12} color={palette.muted} />
                </Pressable>
              </View>
              {e.stdout ? (
                <Text selectable style={styles.stdoutTxt}>
                  {e.stdout}
                </Text>
              ) : null}
              {e.stderr ? (
                <Text selectable style={[styles.stdoutTxt, { color: palette.bad }]}>
                  {e.stderr}
                </Text>
              ) : null}
            </View>
          ))
        )}
      </ScrollView>

      {/* Quick Command Chips + Prompt Bar */}
      <View style={[styles.bottomBar, { backgroundColor: palette.sidebar, borderColor: palette.border }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginBottom: 8 }}>
          <View style={{ flexDirection: "row", gap: 6 }}>
            {QUICK_CMDS.map((c) => (
              <Pressable
                key={c}
                onPress={() => execCommand(c)}
                style={[styles.qChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Text style={{ color: palette.textSoft, fontFamily: "monospace", fontSize: 11 }}>{c}</Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>

        <View style={styles.promptRow}>
          <Text style={{ color: palette.accent, fontFamily: "monospace", fontWeight: "700" }}>$</Text>
          <TextInput
            value={cmdInput}
            onChangeText={setCmdInput}
            onSubmitEditing={() => execCommand()}
            returnKeyType="send"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Run shell command..."
            placeholderTextColor={palette.muted}
            style={[styles.promptInput, { color: palette.text, borderColor: palette.border, backgroundColor: palette.bg }]}
          />
          {running ? (
            <Pressable
              onPress={() => killRunningCommand()}
              style={[styles.execBtn, { backgroundColor: palette.bad }]}
            >
              <ActivityIndicator size="small" color="#fff" />
              <Square size={12} color="#fff" />
            </Pressable>
          ) : (
            <Pressable
              onPress={() => execCommand()}
              style={[styles.execBtn, { backgroundColor: palette.accent }]}
            >
              <Play size={14} color={palette.accentInk} />
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  hdBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  filesBox: { borderBottomWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
  fileRow: { paddingVertical: 4 },
  entryCard: { borderWidth: 1, borderRadius: 10, padding: 10, backgroundColor: "rgba(15,23,42,0.45)", gap: 6 },
  entryTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  stdoutTxt: { color: "#e2e8f0", fontFamily: "monospace", fontSize: 11.5, lineHeight: 17 },
  bottomBar: { borderTopWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  qChip: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
  promptRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  promptInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontFamily: "monospace",
    fontSize: 12.5,
  },
  execBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
});
