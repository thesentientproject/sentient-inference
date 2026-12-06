import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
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
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  async function load() {
    if (!token) {
      setMsg("Connect your Gateway Token first to sync Remote MCPs & Skills.");
      return;
    }
    setLoading(true);
    try {
      const [mList, sList] = await Promise.all([
        fetchRemoteMcps(baseUrl, token).catch((e) => {
          setMsg(`✗ MCP fetch: ${(e as Error).message}`);
          return [] as RemoteMcpInfo[];
        }),
        fetchSkills(baseUrl, token).catch(() => [] as SkillInfo[]),
      ]);
      setMcps(Array.isArray(mList) ? mList.filter(Boolean) : []);
      setSkills(Array.isArray(sList) ? sList.filter(Boolean) : []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [baseUrl, token]);

  const safeActiveMcps = Array.isArray(activeMcps) ? activeMcps : [];

  return (
    <View style={{ gap: 12 }}>
      {msg ? (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: msg.startsWith("✗") ? palette.bad : palette.accent }]}>
          <Text style={{ color: msg.startsWith("✗") ? palette.bad : palette.textSoft, fontSize: 12 }}>{msg}</Text>
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <View style={styles.rowBetween}>
          <Text style={[styles.h2, { color: palette.text }]}>Remote MCP Connectors ({mcps.length})</Text>
          <Pressable onPress={load} style={[styles.smBtn, { borderColor: palette.border }]}>
            {loading ? <ActivityIndicator size="small" color={palette.accent} /> : <RefreshCw size={13} color={palette.textSoft} />}
          </Pressable>
        </View>
        <TextInput
          value={mcpId}
          onChangeText={setMcpId}
          placeholder="Connector ID (e.g. docs-mcp)"
          placeholderTextColor={palette.muted}
          autoCapitalize="none"
          style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
        />
        <TextInput
          value={mcpUrl}
          onChangeText={setMcpUrl}
          placeholder="https://example.com/mcp"
          placeholderTextColor={palette.muted}
          autoCapitalize="none"
          keyboardType="url"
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
          disabled={Boolean(busyKey)}
          onPress={async () => {
            if (!token) {
              setMsg("✗ Connect your Gateway Token first.");
              return;
            }
            if (!mcpId.trim() || !/^https?:\/\/.+/i.test(mcpUrl.trim())) {
              setMsg("✗ Enter a Connector ID and valid http(s) MCP URL.");
              return;
            }
            setBusyKey("save_mcp");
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
              await load();
            } catch (e) {
              setMsg(`✗ ${(e as Error).message}`);
            } finally {
              setBusyKey(null);
            }
          }}
          style={[styles.btn, { backgroundColor: palette.accent, opacity: busyKey ? 0.7 : 1 }]}
        >
          <Text style={{ color: palette.accentInk, fontWeight: "600", fontSize: 12 }}>
            {busyKey === "save_mcp" ? "Saving..." : "Save MCP Connector"}
          </Text>
        </Pressable>

        {!loading && mcps.length === 0 ? (
          <Text style={{ color: palette.muted, fontSize: 12 }}>
            No remote MCP servers added yet. Add any HTTP/SSE MCP endpoint above to pin it to chats.
          </Text>
        ) : null}

        {mcps.map((m, idx) => {
          const id = m?.id || `mcp_${idx}`;
          const pinned = safeActiveMcps.includes(id);
          const toolsCount = Array.isArray(m?.capabilities?.tools) ? m.capabilities!.tools!.length : 0;
          return (
            <View key={id} style={[styles.subCard, { backgroundColor: palette.bg, borderColor: palette.border }]}>
              <Text style={{ color: palette.text, fontWeight: "600", fontSize: 12 }}>
                {m?.name || id} ({m?.status?.state || (m?.enabled ? "idle" : "disabled")})
              </Text>
              <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 11 }}>
                {m?.url || "-"} · tools: {toolsCount}
              </Text>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                <Pressable
                  disabled={Boolean(busyKey)}
                  onPress={async () => {
                    setBusyKey(`insp_${id}`);
                    try {
                      const upd = await inspectRemoteMcp(baseUrl, token, id);
                      const count = Array.isArray(upd?.capabilities?.tools) ? upd.capabilities!.tools!.length : 0;
                      setMsg(`✓ Inspected ${id}: ${count} tools`);
                      await load();
                    } catch (e) {
                      setMsg(`✗ ${(e as Error).message}`);
                    } finally {
                      setBusyKey(null);
                    }
                  }}
                  style={[styles.smBtn, { borderColor: palette.border }]}
                >
                  <Text style={{ color: palette.textSoft, fontSize: 11 }}>
                    {busyKey === `insp_${id}` ? "..." : "Inspect"}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => onToggleChatMcp(id)}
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
          autoCapitalize="none"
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
          disabled={Boolean(busyKey)}
          onPress={async () => {
            if (!token) {
              setMsg("✗ Connect your Gateway Token first.");
              return;
            }
            if (!skId.trim() || !skPrompt.trim()) {
              setMsg("✗ Enter a Skill ID and system prompt.");
              return;
            }
            setBusyKey("save_skill");
            try {
              const s = await saveCustomSkill(baseUrl, token, { id: skId.trim(), systemPrompt: skPrompt.trim() });
              setSkId("");
              setSkPrompt("");
              setMsg(`✓ Saved ${s?.id || "skill"} v${s?.version || "1.0.0"}`);
              await load();
              onSkillsChanged();
            } catch (e) {
              setMsg(`✗ ${(e as Error).message}`);
            } finally {
              setBusyKey(null);
            }
          }}
          style={[styles.btn, { backgroundColor: palette.accent, opacity: busyKey ? 0.7 : 1 }]}
        >
          <Text style={{ color: palette.accentInk, fontWeight: "600", fontSize: 12 }}>
            {busyKey === "save_skill" ? "Saving..." : "Save Skill"}
          </Text>
        </Pressable>

        {skills.slice(0, 8).map((sk, idx) => (
          <View key={sk?.id || idx} style={[styles.subCard, { backgroundColor: palette.bg, borderColor: palette.border }]}>
            <Text style={{ color: palette.text, fontWeight: "600", fontSize: 12 }}>
              {sk?.name || sk?.id} {sk?.version ? `v${sk.version}` : ""}
            </Text>
            {sk?.description ? (
              <Text numberOfLines={2} style={{ color: palette.muted, fontSize: 11 }}>{sk.description}</Text>
            ) : null}
          </View>
        ))}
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
  const [errMsg, setErrMsg] = useState("");

  async function load() {
    if (!token) {
      setErrMsg("Connect your Gateway Token first to run SOUL plans.");
      return;
    }
    try {
      setErrMsg("");
      const r = await fetchSoulRuns(baseUrl, token);
      setRuns(Array.isArray(r?.runs) ? r.runs : []);
      setD1(Boolean(r?.d1Bound));
    } catch (e) {
      setErrMsg(`✗ ${(e as Error).message}`);
    }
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
        {errMsg ? <Text style={{ color: palette.bad, fontSize: 12 }}>{errMsg}</Text> : null}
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
            disabled={busy}
            onPress={async () => {
              if (!token) {
                setErrMsg("✗ Connect your Gateway Token first.");
                return;
              }
              if (!goal.trim() || busy) return;
              setBusy(true);
              setErrMsg("");
              try {
                await executeSoulPlan(baseUrl, token, goal.trim());
                setGoal("");
                await load();
              } catch (e) {
                setErrMsg(`✗ ${(e as Error).message}`);
              } finally {
                setBusy(false);
              }
            }}
            style={[styles.btn, { backgroundColor: palette.accent, flex: 1, opacity: busy ? 0.7 : 1 }]}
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

      {runs.map((p, idx) => (
        <View key={p?.id || idx} style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={styles.rowBetween}>
            <Text style={{ color: palette.text, fontWeight: "600", fontSize: 13, flex: 1 }} numberOfLines={1}>
              {p?.title || "SOUL Plan"}
            </Text>
            <Text style={{ color: palette.accent, fontSize: 10, fontWeight: "700" }}>
              {String(p?.status || "pending").toUpperCase()}
            </Text>
          </View>
          {(Array.isArray(p?.steps) ? p.steps : []).map((st, sIdx) => (
            <View key={st?.id || sIdx} style={[styles.subCard, { backgroundColor: palette.bg, borderColor: palette.border }]}>
              <Text style={{ color: palette.textSoft, fontSize: 12 }}>
                [L{st?.riskLevel ?? 1}] {st?.title || "Step"} ({st?.status || "pending"})
              </Text>
              {st?.status === "awaiting_approval" && p?.id && st?.id && (
                <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
                  <Pressable
                    disabled={busy}
                    onPress={async () => {
                      setBusy(true);
                      try {
                        await decideSoulApproval(baseUrl, token, p.id, st.id, "approve");
                        await load();
                      } catch (e) {
                        setErrMsg(`✗ ${(e as Error).message}`);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    style={[styles.smBtn, { backgroundColor: "#16a34a", borderColor: "#16a34a" }]}
                  >
                    <Check size={12} color="#fff" />
                    <Text style={{ color: "#fff", fontSize: 11, fontWeight: "600" }}>Approve</Text>
                  </Pressable>
                  <Pressable
                    disabled={busy}
                    onPress={async () => {
                      setBusy(true);
                      try {
                        await decideSoulApproval(baseUrl, token, p.id, st.id, "deny");
                        await load();
                      } catch (e) {
                        setErrMsg(`✗ ${(e as Error).message}`);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    style={[styles.smBtn, { borderColor: palette.bad }]}
                  >
                    <Text style={{ color: palette.bad, fontSize: 11 }}>Deny</Text>
                  </Pressable>
                </View>
              )}
              {st?.evidence ? (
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
  const [btMsg, setBtMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function refreshBt() {
    try {
      const [st, devs] = await Promise.all([getNativeBridgeState(), listNativeBtDevices()]);
      setSvcState(st);
      setDevices(devs);
    } catch (e) {
      setBtMsg(`✗ ${(e as Error).message}`);
    }
  }

  async function refreshTel() {
    if (!token) {
      setTelInfo("Connect your Gateway Token first.");
      return;
    }
    try {
      const { tel, wd } = await fetchTelemetryAndWatchdog(baseUrl, token);
      const t = (tel?.telemetry as Record<string, any>) || {};
      const wdObj = (wd?.watchdog as Record<string, any>) || {};
      const subs = Object.entries(wdObj?.subsystems || {})
        .map(([k, v]) => `${k}: ${(v as { status?: string })?.status || "ok"}`)
        .join(" · ");
      setTelInfo(
        `Requests: ${t.totalRequests ?? 0} (${t.ok ?? 0} OK / ${t.fail ?? 0} fail)\n` +
          `Cache Hits: ${t.cacheHits ?? 0}\n` +
          `Heartbeats: ${subs || "-"}\n` +
          `Latest Diagnosis: ${wdObj?.lastDiagnosis || "Healthy"}\n` +
          `Research: ${(wdObj?.latestResearch?.arxivPapers || []).length} arXiv / ${(wdObj?.latestResearch?.githubUpdates || []).length} GitHub`,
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
        <View style={styles.rowBetween}>
          <Text style={[styles.h2, { color: palette.text }]}>Telemetry &amp; Watcher AI</Text>
          <Pressable
            disabled={busy}
            onPress={async () => {
              if (!token) {
                setTelInfo("Connect your Gateway Token first.");
                return;
              }
              setBusy(true);
              try {
                await runWatchdogHeal(baseUrl, token);
                await refreshTel();
              } catch (e) {
                setTelInfo(`Error: ${(e as Error).message}`);
              } finally {
                setBusy(false);
              }
            }}
            style={[styles.smBtn, { backgroundColor: palette.accent, borderColor: palette.accent, opacity: busy ? 0.7 : 1 }]}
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
        {btMsg ? <Text style={{ color: btMsg.startsWith("✗") ? palette.bad : palette.ok, fontSize: 12 }}>{btMsg}</Text> : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Pressable
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              setBtMsg("");
              try {
                if (svcState.running) await stopNativeBridge();
                else await startNativeBridge(baseUrl, token);
                await refreshBt();
              } catch (e) {
                setBtMsg(`✗ ${(e as Error).message}`);
              } finally {
                setBusy(false);
              }
            }}
            style={[styles.btn, { backgroundColor: svcState.running ? palette.bad : palette.accent, opacity: busy ? 0.7 : 1 }]}
          >
            <Text style={{ color: "#fff", fontWeight: "600", fontSize: 12 }}>
              {svcState.running ? "Stop Bridge" : "Start Bridge"}
            </Text>
          </Pressable>
          <Pressable
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              setBtMsg("");
              try {
                const list = await scanNativeBleDevices();
                setDevices(list);
                if (token) {
                  const bid = await getNativeBridgeId();
                  await registerAndroidBridge(baseUrl, token, bid, list);
                  setBtMsg(`✓ Synced ${list.length} device(s) to cloud`);
                } else {
                  setBtMsg(`✓ Found ${list.length} local device(s)`);
                }
              } catch (e) {
                setBtMsg(`✗ ${(e as Error).message}`);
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

      {devices.map((d, idx) => (
        <View key={d?.id || idx} style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text style={{ color: palette.text, fontWeight: "600", fontSize: 12 }}>
            {d?.alias || "Bluetooth Device"} ({String(d?.transport || "bt").toUpperCase()}) · {d?.connected ? "Connected" : "Idle"}
          </Text>
          <Text style={{ color: palette.muted, fontSize: 11 }}>
            Commands: {(d?.supportedCommands || []).join(", ") || "status"}
          </Text>
          {d?.limitations?.length ? (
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
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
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
