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
import { Copy, FolderOpen, FolderPlus, Play, Send, Square, Terminal as TerminalIcon, Trash2 } from "lucide-react-native";
import { TerminalEntry, ThemePalette } from "../types";
import {
  FsEntry,
  getWorkspaceInfo,
  killRunningCommand,
  launchTermuxCommand,
  listWorkspaceFiles,
  pickExternalFolder,
  runShellCommandStream,
  sendShellInput,
} from "../lib/terminal";

interface TerminalPaneProps {
  visible: boolean;
  palette: ThemePalette;
  entries: TerminalEntry[];
  onAddEntry: (entry: TerminalEntry) => void;
  onClear: () => void;
}

const QUICK_CMDS = ["ls -la", "pwd", "uname -a", "df -h", "which sh", "env | sort"];
const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;

export function TerminalPane({ visible, palette, entries, onAddEntry, onClear }: TerminalPaneProps) {
  const scrollRef = useRef<ScrollView>(null);
  const [cwd, setCwd] = useState("/sentinel-workspace");
  const [safUri, setSafUri] = useState("");
  const [cmdInput, setCmdInput] = useState("");
  const [running, setRunning] = useState(false);
  const [liveCmd, setLiveCmd] = useState("");
  const [liveLines, setLiveLines] = useState<string[]>([]);
  const [showFiles, setShowFiles] = useState(false);
  const [files, setFiles] = useState<FsEntry[]>([]);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    getWorkspaceInfo()
      .then((info) => {
        if (info.workspaceDir) setCwd(info.workspaceDir);
        if (info.safUri) setSafUri(info.safUri);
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

  async function handlePickFolder() {
    try {
      const uri = await pickExternalFolder();
      if (uri) {
        setSafUri(uri);
        setCwd("saf://");
        setShowFiles(true);
        refreshFiles("saf://");
        setNotice("✓ Mounted external Android folder (saf://)");
      }
    } catch (e) {
      setNotice(`✗ ${(e as Error).message}`);
    }
  }

  async function execCommand(raw?: string) {
    const inputTxt = raw ?? cmdInput;
    if (!inputTxt.trim()) return;
    if (!raw) setCmdInput("");

    // If a streaming process is currently active, pipe directly to stdin!
    if (running) {
      await sendShellInput(`${inputTxt}\n`);
      setLiveLines((prev) => [...prev.slice(-150), `> ${inputTxt}`]);
      return;
    }

    const command = inputTxt.trim();
    if (/^cd(\s+.*)?$/.test(command)) {
      const target = command.slice(2).trim() || ".";
      if (target.startsWith("saf://")) {
        setCwd(target);
        refreshFiles(target);
        return;
      }
      setRunning(true);
      try {
        const res = await runShellCommandStream(`cd ${JSON.stringify(target)} && pwd`, cwd.startsWith("saf://") ? undefined : cwd, () => {});
        if (res.exitCode === 0 && res.stdout.trim()) {
          setCwd(res.stdout.trim().split("\n").pop() || cwd);
        }
        onAddEntry({
          id: `t_${Date.now()}`,
          cmd: command,
          cwd,
          stdout: res.stdout.replace(ANSI_RE, ""),
          stderr: res.stderr.replace(ANSI_RE, ""),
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
    setLiveCmd(command);
    setLiveLines([]);
    try {
      const runDir = cwd.startsWith("saf://") ? undefined : cwd;
      const res = await runShellCommandStream(command, runDir, (stream, line) => {
        const clean = line.replace(ANSI_RE, "");
        setLiveLines((prev) => [...prev.slice(-150), stream === "stderr" ? `[err] ${clean}` : clean]);
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 40);
      });
      if (res.cwd && !cwd.startsWith("saf://")) setCwd(res.cwd);
      onAddEntry({
        id: `t_${Date.now()}`,
        cmd: command,
        cwd: res.cwd || cwd,
        stdout: res.stdout.replace(ANSI_RE, ""),
        stderr: res.stderr.replace(ANSI_RE, ""),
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
      setLiveCmd("");
      setLiveLines([]);
    }
  }

  return (
    <View style={[styles.wrap, { display: visible ? "flex" : "none", backgroundColor: palette.codeBg }]}>
      <View style={[styles.header, { backgroundColor: palette.sidebar, borderColor: palette.border }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
          <TerminalIcon size={14} color={palette.accent} />
          <Text numberOfLines={1} style={{ color: palette.text, fontSize: 11.5, fontFamily: "monospace", flex: 1 }}>
            {cwd}
          </Text>
        </View>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Pressable
            onPress={handlePickFolder}
            style={[
              styles.hdBtn,
              {
                backgroundColor: safUri ? palette.accentSoft : palette.surface,
                borderColor: safUri ? palette.accent : palette.border,
              },
            ]}
          >
            <FolderPlus size={13} color={safUri ? palette.accent : palette.textSoft} />
            <Text style={{ color: safUri ? palette.accent : palette.textSoft, fontSize: 11 }}>SAF</Text>
          </Pressable>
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

      {notice ? (
        <View style={{ paddingHorizontal: 12, paddingVertical: 5, backgroundColor: palette.surface, borderBottomWidth: 1, borderColor: palette.border }}>
          <Text style={{ color: notice.startsWith("✗") ? palette.bad : palette.ok, fontSize: 11 }}>{notice}</Text>
        </View>
      ) : null}

      {showFiles && (
        <View style={[styles.filesBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <ScrollView style={{ maxHeight: 130 }}>
            {files.length === 0 ? (
              <Text style={{ color: palette.muted, fontSize: 11 }}>
                Directory empty. Use Build Mode or tap SAF to mount any Android folder.
              </Text>
            ) : (
              files.map((f) => (
                <Pressable
                  key={f.path}
                  onPress={() => {
                    if (f.isDirectory) {
                      setCwd(f.path);
                      refreshFiles(f.path);
                    } else if (!f.path.startsWith("saf://")) {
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

      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 12, gap: 10 }}
        keyboardShouldPersistTaps="handled"
      >
        {entries.length === 0 && !running ? (
          <View style={{ paddingVertical: 20 }}>
            <Text style={{ color: palette.accent, fontFamily: "monospace", fontSize: 12, fontWeight: "700" }}>
              Sentinel AI Streaming Shell (/system/bin/sh + POSIX toybox + SAF)
            </Text>
            <Text style={{ color: "#94a3b8", fontFamily: "monospace", fontSize: 11, marginTop: 6, lineHeight: 17 }}>
              Commands executed by you or Build Mode agents stream live below. Tap SAF to mount external Android storage folders.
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
              {e.stdout ? <Text selectable style={styles.stdoutTxt}>{e.stdout}</Text> : null}
              {e.stderr ? <Text selectable style={[styles.stdoutTxt, { color: palette.bad }]}>{e.stderr}</Text> : null}
            </View>
          ))
        )}

        {running && (
          <View style={[styles.entryCard, { borderColor: palette.accent }]}>
            <View style={styles.entryTop}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={{ color: palette.accent, fontFamily: "monospace", fontSize: 12, flex: 1 }}>
                $ {liveCmd} (streaming...)
              </Text>
            </View>
            {liveLines.length > 0 && (
              <Text selectable style={styles.stdoutTxt}>
                {liveLines.join("\n")}
              </Text>
            )}
          </View>
        )}
      </ScrollView>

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
            <Pressable
              onPress={async () => {
                try {
                  await launchTermuxCommand(cmdInput.trim() || "opencode --version");
                  setNotice("✓ Sent command to Termux");
                } catch (e) {
                  setNotice(`✗ ${(e as Error).message}`);
                }
              }}
              style={[styles.qChip, { backgroundColor: palette.surface, borderColor: palette.accent }]}
            >
              <Text style={{ color: palette.accent, fontFamily: "monospace", fontSize: 11 }}>Termux Run</Text>
            </Pressable>
          </View>
        </ScrollView>

        <View style={styles.promptRow}>
          <Text style={{ color: palette.accent, fontFamily: "monospace", fontWeight: "700" }}>{running ? ">" : "$"}</Text>
          <TextInput
            value={cmdInput}
            onChangeText={setCmdInput}
            onSubmitEditing={() => execCommand()}
            returnKeyType="send"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={running ? "Send stdin input to running process..." : "Run shell command..."}
            placeholderTextColor={palette.muted}
            style={[styles.promptInput, { color: palette.text, borderColor: palette.border, backgroundColor: palette.bg }]}
          />
          {running ? (
            <>
              <Pressable onPress={() => execCommand()} style={[styles.execBtn, { backgroundColor: palette.accent }]}>
                <Send size={13} color={palette.accentInk} />
              </Pressable>
              <Pressable onPress={() => killRunningCommand()} style={[styles.execBtn, { backgroundColor: palette.bad }]}>
                <Square size={12} color="#fff" />
              </Pressable>
            </>
          ) : (
            <Pressable onPress={() => execCommand()} style={[styles.execBtn, { backgroundColor: palette.accent }]}>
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
  promptRow: { flexDirection: "row", alignItems: "center", gap: 6 },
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
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
});
