import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import {
  Bluetooth,
  Check,
  Play,
  RefreshCw,
  ShieldCheck,
} from "lucide-react-native";
import {
  NativeBtDevice,
  RemoteMcpInfo,
  SkillInfo,
  SoulPlan,
  ThemePalette,
} from "../types";
import {
  decideSoulApproval,
  executeSoulPlan,
  fetchRemoteMcps,
  fetchSkills,
  fetchSoulRuns,
  fetchTelemetryAndWatchdog,
  inspectRemoteMcp,
  registerAndroidBridge,
  runWatchdogHeal,
  saveCustomSkill,
  saveRemoteMcp,
} from "../lib/gateway";
import {
  getNativeBridgeId,
  getNativeBridgeState,
  listNativeBtDevices,
  scanNativeBleDevices,
  startNativeBridge,
  stopNativeBridge,
} from "../lib/bluetooth";

export function ExtensionsSection({
  baseUrl,
  token,
  palette,
  activeMcps,
  onToggleChatMcp,
  onSkillsChanged,
}: {
  baseUrl: string;
  token: string;
  palette: ThemePalette;
  activeMcps: string[];
  onToggleChatMcp: (id: string) => void;
  onSkillsChanged: () => void;
}) {
  const [mcps, setMcps] = useState<RemoteMcpInfo[]>([]);
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [mcpId, setMcpId] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpTok, setMcpTok] = useState("");
  const [skId, setSkId] = useState("");
  const [skPrompt, setSkPrompt] = useState("");
  const [msg, setMsg] = useState("");

  function load() {
    if (!token) return;
    fetchRemoteMcps(baseUrl, token).then(setMcps).catch(() => {});
    fetchSkills(baseUrl, token).then(setSkills).catch(() => {});
  }

  useEffect(() => {
    load();
  }, [baseUrl, token]);

  return (
    <View style={{ gap: 12 }}>
      {msg ? (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.accent }]}>
          <Text style={{ color: palette.textSoft, fontSize: 12 }}>{msg}</Text>
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.h2, { color: palette.text }]}>Custom Remote MCP Connectors</Text>
        <TextInput
          value={mcpId}
          onChangeText={setMcpId}
          placeholder="Connector ID (e.g. docs-mcp)"
          placeholderTextColor={palette.muted}
          style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
        />
        <TextInput
          value={mcpUrl}
          onChangeText={setMcpUrl}
          placeholder="https://example.com/mcp"
          placeholderTextColor={palette.muted}
          style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
        />
        <TextInput
          value={mcpTok}
          onChangeText={setMcpTok}
          secureTextEntry
          placeholder="Bearer Token (optional)"
          placeholderTextColor={palette.muted}
          style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
        />
        <Pressable
          onPress={async () => {
            try {
              await saveRemoteMcp(baseUrl, token, {
                id: mcpId.trim(),
                url: mcpUrl.trim(),
                ...(mcpTok.trim() ? { bearerToken: mcpTok.trim() } : {}),
              });
              setMcpId("");
              setMcpUrl("");
              setMcpTok("");
              setMsg("✓ Saved MCP connector");
              load();
            } catch (e) {
              setMsg(`✗ ${(e as Error).message}`);
            }
          }}
          style={[styles.btn, { backgroundColor: palette.accent }]}
        >
          <Text style={{ color: palette.accentInk, fontWeight: "600", fontSize: 12 }}>Save MCP Connector</Text>
        </Pressable>

        {mcps.map((m) => {
          const pinned = activeMcps.includes(m.id);
          return (
            <View key={m.id} style={[styles.subCard, { backgroundColor: palette.bg, borderColor: palette.border }]}>
              <Text style={{ color: palette.text, fontWeight: "600", fontSize: 12 }}>
                {m.name} ({m.status?.state || (m.enabled ? "idle" : "disabled")})
              </Text>
              <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 11 }}>
                {m.url} · tools: {m.capabilities?.tools?.length ?? 0}
              </Text>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                <Pressable
                  onPress={async () => {
                    try {
                      const upd = await inspectRemoteMcp(baseUrl, token, m.id);
                      setMsg(`✓ Inspected ${m.id}: ${upd.capabilities?.tools?.length ?? 0} tools`);
                      load();
                    } catch (e) {
                      setMsg(`✗ ${(e as Error).message}`);
                    }
                  }}
                  style={[styles.smBtn, { borderColor: palette.border }]}
                >
                  <Text style={{ color: palette.textSoft, fontSize: 11 }}>Inspect</Text>
                </Pressable>
                <Pressable
                  onPress={() => onToggleChatMcp(m.id)}
                  style={[
                    styles.smBtn,
                    {
                      borderColor: pinned ? palette.accent : palette.border,
                      backgroundColor: pinned ? palette.accentSoft : "transparent",
                    },
                  ]}
                >
                  <Text style={{ color: pinned ? palette.accent : palette.textSoft, fontSize: 11 }}>
                    {pinned ? "Pinned ✓" : "Pin to Chat"}
                  </Text>
                </Pressable>
              </View>
            </View>
          );
        })}
      </View>

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.h2, { color: palette.text }]}>Versioned Skills ({skills.length})</Text>
        <TextInput
          value={skId}
          onChangeText={setSkId}
          placeholder="Skill ID (e.g. novel-editor)"
          placeholderTextColor={palette.muted}
          style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
        />
        <TextInput
          value={skPrompt}
          onChangeText={setSkPrompt}
          multiline
          numberOfLines={3}
          placeholder="System instructions..."
          placeholderTextColor={palette.muted}
          style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
        />
        <Pressable
          onPress={async () => {
            try {
              const s = await saveCustomSkill(baseUrl, token, { id: skId.trim(), systemPrompt: skPrompt.trim() });
              setSkId("");
              setSkPrompt("");
              setMsg(`✓ Saved ${s.id} v${s.version || "1.0.0"}`);
              load();
              onSkillsChanged();
            } catch (e) {
              setMsg(`✗ ${(e as Error).message}`);
            }
          }}
          style={[styles.btn, { backgroundColor: palette.accent }]}
        >
          <Text style={{ color: palette.accentInk, fontWeight: "600", fontSize: 12 }}>Save Skill</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function SoulPlannerSection({
  baseUrl,
  token,
  palette,
}: {
  baseUrl: string;
  token: string;
  palette: ThemePalette;
}) {
  const [goal, setGoal] = useState("");
  const [runs, setRuns] = useState<SoulPlan[]>([]);
  const [d1, setD1] = useState(false);
  const [busy, setBusy] = useState(false);

  function load() {
    if (!token) return;
    fetchSoulRuns(baseUrl, token)
      .then((r) => {
        setRuns(r.runs || []);
        setD1(Boolean(r.d1Bound));
      })
      .catch(() => {});
  }

  useEffect(() => {
    load();
  }, [baseUrl, token]);

  return (
    <View style={{ gap: 12 }}>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.h2, { color: palette.text }]}>SOUL Agentic DAG Planner</Text>
        <Text style={{ color: palette.muted, fontSize: 11 }}>
          Storage: {d1 ? "Cloudflare D1 + KV" : "KV"} · Pauses before Level 3 consequential actions
        </Text>
        <TextInput
          value={goal}
          onChangeText={setGoal}
          multiline
          placeholder="Describe multi-step goal for SOUL..."
          placeholderTextColor={palette.muted}
          style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
        />
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pressable
            onPress={async () => {
              if (!goal.trim() || busy) return;
              setBusy(true);
              try {
                await executeSoulPlan(baseUrl, token, goal.trim());
                setGoal("");
                load();
              } finally {
                setBusy(false);
              }
            }}
            style={[styles.btn, { backgroundColor: palette.accent, flex: 1 }]}
          >
            <Play size={14} color={palette.accentInk} />
            <Text style={{ color: palette.accentInk, fontWeight: "600", fontSize: 12 }}>
              {busy ? "Running..." : "Plan & Execute"}
            </Text>
          </Pressable>
          <Pressable onPress={load} style={[styles.smBtn, { borderColor: palette.border }]}>
            <RefreshCw size={14} color={palette.textSoft} />
          </Pressable>
        </View>
      </View>

      {runs.map((p) => (
        <View key={p.id} style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: palette.text, fontWeight: "600", fontSize: 13, flex: 1 }} numberOfLines={1}>
              {p.title}
            </Text>
            <Text style={{ color: palette.accent, fontSize: 10, fontWeight: "700" }}>{p.status.toUpperCase()}</Text>
          </View>
          {p.steps.map((st) => (
            <View key={st.id} style={[styles.subCard, { backgroundColor: palette.bg, borderColor: palette.border }]}>
              <Text style={{ color: palette.textSoft, fontSize: 12 }}>
                [L{st.riskLevel}] {st.title} ({st.status})
              </Text>
              {st.status === "awaiting_approval" && (
                <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                  <Pressable
                    onPress={async () => {
                      await decideSoulApproval(baseUrl, token, p.id, st.id, "approve");
                      load();
                    }}
                    style={[styles.smBtn, { backgroundColor: "#16a34a", borderColor: "#16a34a" }]}
                  >
                    <Check size={12} color="#fff" />
                    <Text style={{ color: "#fff", fontSize: 11, fontWeight: "600" }}>Approve</Text>
                  </Pressable>
                  <Pressable
                    onPress={async () => {
                      await decideSoulApproval(baseUrl, token, p.id, st.id, "deny");
                      load();
                    }}
                    style={[styles.smBtn, { borderColor: palette.bad }]}
                  >
                    <Text style={{ color: palette.bad, fontSize: 11 }}>Deny</Text>
                  </Pressable>
                </View>
              )}
              {st.evidence ? (
                <Text numberOfLines={2} style={{ color: palette.muted, fontSize: 11 }}>
                  ✓ {st.evidence}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

export function BluetoothAndTelemetrySection({
  mode,
  baseUrl,
  token,
  palette,
}: {
  mode: "bluetooth" | "telemetry";
  baseUrl: string;
  token: string;
  palette: ThemePalette;
}) {
  const [svcState, setSvcState] = useState({ running: false, status: "Idle", bluetoothEnabled: false });
  const [devices, setDevices] = useState<NativeBtDevice[]>([]);
  const [telInfo, setTelInfo] = useState<string>("Loading telemetry...");
  const [busy, setBusy] = useState(false);

  async function refreshBt() {
    setSvcState(await getNativeBridgeState());
    setDevices(await listNativeBtDevices());
  }

  async function refreshTel() {
    if (!token) {
      setTelInfo("Connect your Gateway Token first.");
      return;
    }
    try {
      const { tel, wd } = await fetchTelemetryAndWatchdog(baseUrl, token);
      const t = tel?.telemetry || {};
      const subs = Object.entries(wd?.watchdog?.subsystems || {})
        .map(([k, v]) => `${k}: ${(v as { status?: string })?.status || "ok"}`)
        .join(" · ");
      setTelInfo(
        `Requests: ${t.totalRequests ?? 0} (${t.successRate ?? 100}% OK)\n` +
          `Cache Hits: ${t.cacheHits ?? 0} (${t.cacheHitRate ?? 0}%)\n` +
          `Heartbeats: ${subs || "-"}\n` +
          `Research: ${(wd?.watchdog?.latestResearch?.arxivPapers || []).length} arXiv / ${(wd?.watchdog?.latestResearch?.githubUpdates || []).length} GitHub`,
      );
    } catch (e) {
      setTelInfo(`Error: ${(e as Error).message}`);
    }
  }

  useEffect(() => {
    if (mode === "bluetooth") refreshBt();
    else refreshTel();
  }, [mode, baseUrl, token]);

  if (mode === "telemetry") {
    return (
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={[styles.h2, { color: palette.text }]}>Telemetry &amp; Watcher AI</Text>
          <Pressable
            onPress={async () => {
              setBusy(true);
              try {
                await runWatchdogHeal(baseUrl, token);
                await refreshTel();
              } finally {
                setBusy(false);
              }
            }}
            style={[styles.smBtn, { backgroundColor: palette.accent, borderColor: palette.accent }]}
          >
            <ShieldCheck size={12} color={palette.accentInk} />
            <Text style={{ color: palette.accentInk, fontSize: 11, fontWeight: "600" }}>
              {busy ? "Healing..." : "Self-Heal + Evolve"}
            </Text>
          </Pressable>
        </View>
        <Text selectable style={{ color: palette.textSoft, fontSize: 12, lineHeight: 19 }}>
          {telInfo}
        </Text>
      </View>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Bluetooth size={16} color={palette.accent} />
          <Text style={[styles.h2, { color: palette.text }]}>Android Bluetooth Local Bridge</Text>
        </View>
        <Text style={{ color: palette.muted, fontSize: 12 }}>
          Service: {svcState.running ? "ACTIVE" : "STOPPED"} · {svcState.status}
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Pressable
            onPress={async () => {
              if (svcState.running) await stopNativeBridge();
              else await startNativeBridge(baseUrl, token);
              await refreshBt();
            }}
            style={[styles.btn, { backgroundColor: svcState.running ? palette.bad : palette.accent }]}
          >
            <Text style={{ color: "#fff", fontWeight: "600", fontSize: 12 }}>
              {svcState.running ? "Stop Bridge" : "Start Bridge"}
            </Text>
          </Pressable>
          <Pressable
            onPress={async () => {
              setBusy(true);
              try {
                const list = await scanNativeBleDevices();
                setDevices(list);
                if (token) {
                  const bid = await getNativeBridgeId();
                  await registerAndroidBridge(baseUrl, token, bid, list);
                }
              } finally {
                setBusy(false);
              }
            }}
            style={[styles.smBtn, { borderColor: palette.border }]}
          >
            <Text style={{ color: palette.textSoft, fontSize: 12 }}>
              {busy ? "Scanning..." : "Scan BLE & Sync Cloud"}
            </Text>
          </Pressable>
        </View>
      </View>

      {devices.map((d) => (
        <View key={d.id} style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={{ color: palette.text, fontWeight: "600", fontSize: 12 }}>
            {d.alias} ({d.transport.toUpperCase()}) · {d.connected ? "Connected" : "Idle"}
          </Text>
          <Text style={{ color: palette.muted, fontSize: 11 }}>
            Commands: {(d.supportedCommands || []).join(", ")}
          </Text>
          {d.limitations?.length ? (
            <Text style={{ color: "#fbbf24", fontSize: 11 }}>Limits: {d.limitations.join("; ")}</Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 8 },
  subCard: { borderWidth: 1, borderRadius: 10, padding: 8, gap: 4 },
  h2: { fontSize: 14, fontWeight: "700" },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12 },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  smBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
});
