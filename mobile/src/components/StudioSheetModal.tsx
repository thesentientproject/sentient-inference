import React, { useEffect, useState } from "react";
import {
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X } from "lucide-react-native";
import {
  ChatSession,
  CustomPersonality,
  GlobalContextConfig,
  ProjectItem,
  ThemeId,
  ThemePalette,
} from "../types";
import { THEME_LIST } from "../themes";
import { BUILTIN_PERSONALITIES, verifyGatewayConnection } from "../lib/gateway";
import { StudioTabId } from "./SidebarDrawer";
import {
  BluetoothAndTelemetrySection,
  ExtensionsSection,
  SoulPlannerSection,
} from "./StudioExtensionsAndAgent";

interface StudioSheetModalProps {
  openTab: StudioTabId | null;
  onClose: () => void;
  palette: ThemePalette;
  themeId: ThemeId;
  onSelectTheme: (t: ThemeId) => void;
  baseUrl: string;
  token: string;
  onSaveConnection: (url: string, token: string) => void;
  onOpenLogin: () => void;
  onSignOut: () => void;
  projects: ProjectItem[];
  onSaveProject: (p: ProjectItem) => void;
  onDeleteProject: (id: string) => void;
  personalities: CustomPersonality[];
  onSavePersonality: (p: CustomPersonality) => void;
  onDeletePersonality: (id: string) => void;
  globalContext: GlobalContextConfig;
  onChangeGlobalContext: (next: GlobalContextConfig) => void;
  activeChat: ChatSession;
  onAssignProject: (pid: string | null) => void;
  onSelectPersonality: (pid: string) => void;
  onChangeChatContext: (txt: string) => void;
  onToggleChatMcp: (id: string) => void;
  onSkillsChanged: () => void;
}

const TABS: Array<{ id: StudioTabId; label: string }> = [
  { id: "connect", label: "Connect & Themes" },
  { id: "projects", label: "Projects & Context" },
  { id: "extensions", label: "MCP & Skills" },
  { id: "planner", label: "SOUL Agent" },
  { id: "bluetooth", label: "Bluetooth" },
  { id: "telemetry", label: "Telemetry" },
];

class TabErrorBoundary extends React.Component<
  { palette: ThemePalette; resetKey: string; children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <View style={[styles.card, { backgroundColor: this.props.palette.surface, borderColor: this.props.palette.bad }]}>
          <Text style={[styles.h2, { color: this.props.palette.bad }]}>Section Error Recovered</Text>
          <Text style={{ color: this.props.palette.textSoft, fontSize: 12 }}>{this.state.error.message}</Text>
          <Pressable
            onPress={() => this.setState({ error: null })}
            style={[styles.btn, { backgroundColor: this.props.palette.accent }]}
          >
            <Text style={{ color: this.props.palette.accentInk, fontSize: 12, fontWeight: "600" }}>Retry</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}

export function StudioSheetModal(props: StudioSheetModalProps) {
  const { openTab, onClose, palette } = props;
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<StudioTabId>(openTab || "connect");
  const [draftUrl, setDraftUrl] = useState(props.baseUrl);
  const [draftTok, setDraftTok] = useState(props.token);
  const [statusMsg, setStatusMsg] = useState("");

  // Projects / Personalities drafts
  const [pSub, setPSub] = useState<"projects" | "personalities" | "context">("projects");
  const [pName, setPName] = useState("");
  const [pInstr, setPInstr] = useState("");
  const [persName, setPersName] = useState("");
  const [persInstr, setPersInstr] = useState("");

  useEffect(() => {
    if (openTab) {
      Keyboard.dismiss();
      setTab(openTab);
      setStatusMsg("");
    }
    setDraftUrl(props.baseUrl);
    setDraftTok(props.token);
  }, [openTab, props.baseUrl, props.token]);

  useEffect(() => {
    if (!openTab) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [openTab, onClose]);

  if (!openTab) return null;

  return (
    <View style={styles.backdrop}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      <KeyboardAvoidingView
        style={{ width: "100%", height: "90%" }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.bg,
              borderColor: palette.border,
              paddingBottom: Math.max(8, insets.bottom),
            },
          ]}
        >
          <View style={[styles.header, { backgroundColor: palette.sidebar, borderColor: palette.border }]}>
            <Text style={{ color: palette.text, fontWeight: "700", fontSize: 15 }}>
              Sentinel AI Studio
            </Text>
            <Pressable onPress={onClose} style={{ padding: 6 }}>
              <X size={18} color={palette.muted} />
            </Pressable>
          </View>

          <View style={[styles.tabsBar, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {TABS.map((t) => {
                const active = tab === t.id;
                return (
                  <Pressable
                    key={t.id}
                    onPress={() => setTab(t.id)}
                    style={[
                      styles.tabPill,
                      {
                        backgroundColor: active ? palette.accent : "transparent",
                        borderColor: active ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Text style={{ color: active ? palette.accentInk : palette.textSoft, fontSize: 12, fontWeight: "600" }}>
                      {t.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: 14, gap: 12 }}
            keyboardShouldPersistTaps="handled"
          >
            <TabErrorBoundary palette={palette} resetKey={tab}>
            {tab === "connect" && (
              <View style={{ gap: 12 }}>
                <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <Text style={[styles.h2, { color: palette.text }]}>Cloudflare Gateway Connection</Text>
                  <TextInput
                    value={draftUrl}
                    onChangeText={setDraftUrl}
                    placeholder="https://ai-gateway.shashikantkashyap900.workers.dev"
                    placeholderTextColor={palette.muted}
                    style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
                  />
                  <TextInput
                    value={draftTok}
                    onChangeText={setDraftTok}
                    secureTextEntry
                    placeholder="Paste GATEWAY_TOKEN..."
                    placeholderTextColor={palette.muted}
                    style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
                  />
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <Pressable
                      onPress={async () => {
                        setStatusMsg("Testing server & token...");
                        const check = await verifyGatewayConnection(draftUrl, draftTok);
                        if (check.ok) {
                          props.onSaveConnection(check.normalizedUrl, draftTok.trim());
                          setStatusMsg(`✓ ${check.statusText || "Connected"}`);
                        } else {
                          setStatusMsg(`✗ ${check.error || "Connection failed"}`);
                        }
                      }}
                      style={[styles.btn, { flex: 1, backgroundColor: palette.accent }]}
                    >
                      <Text style={{ color: palette.accentInk, fontWeight: "600", fontSize: 13 }}>
                        Verify &amp; Save
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        onClose();
                        props.onOpenLogin();
                      }}
                      style={[styles.btn, { backgroundColor: palette.bg, borderWidth: 1, borderColor: palette.border, paddingHorizontal: 12 }]}
                    >
                      <Text style={{ color: palette.textSoft, fontWeight: "600", fontSize: 12 }}>
                        Login Page
                      </Text>
                    </Pressable>
                  </View>
                  {props.token ? (
                    <Pressable
                      onPress={() => {
                        onClose();
                        props.onSignOut();
                      }}
                      style={{ alignSelf: "flex-start", paddingVertical: 4 }}
                    >
                      <Text style={{ color: palette.bad, fontSize: 12, fontWeight: "600" }}>
                        Sign out &amp; clear saved token
                      </Text>
                    </Pressable>
                  ) : null}
                  {statusMsg ? (
                    <Text style={{ color: statusMsg.startsWith("✗") ? palette.bad : palette.ok, fontSize: 12 }}>
                      {statusMsg}
                    </Text>
                  ) : null}
                </View>

                <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <Text style={[styles.h2, { color: palette.text }]}>Theme Presets (Claude + ChatGPT)</Text>
                  {THEME_LIST.map((t) => {
                    const active = t.id === props.themeId;
                    return (
                      <Pressable
                        key={t.id}
                        onPress={() => props.onSelectTheme(t.id)}
                        style={[
                          styles.themeRow,
                          {
                            backgroundColor: active ? palette.accentSoft : palette.bg,
                            borderColor: active ? palette.accent : palette.border,
                          },
                        ]}
                      >
                        <View style={[styles.dot, { backgroundColor: t.accent }]} />
                        <View style={{ flex: 1 }}>
                          <Text style={{ color: palette.text, fontWeight: "600", fontSize: 13 }}>{t.label}</Text>
                          <Text style={{ color: palette.muted, fontSize: 11 }}>{t.desc}</Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {tab === "projects" && (
              <View style={{ gap: 12 }}>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  {(["projects", "personalities", "context"] as const).map((s) => (
                    <Pressable
                      key={s}
                      onPress={() => setPSub(s)}
                      style={[
                        styles.tabPill,
                        {
                          backgroundColor: pSub === s ? palette.accentSoft : palette.surface,
                          borderColor: pSub === s ? palette.accent : palette.border,
                        },
                      ]}
                    >
                      <Text style={{ color: pSub === s ? palette.accent : palette.textSoft, fontSize: 12 }}>
                        {s === "projects" ? "Projects" : s === "personalities" ? "Personalities" : "Context"}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                {pSub === "projects" && (
                  <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                    <Text style={[styles.h2, { color: palette.text }]}>Create Project</Text>
                    <TextInput
                      value={pName}
                      onChangeText={setPName}
                      placeholder="Project name..."
                      placeholderTextColor={palette.muted}
                      style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
                    />
                    <TextInput
                      value={pInstr}
                      onChangeText={setPInstr}
                      multiline
                      numberOfLines={3}
                      placeholder="Project custom instructions..."
                      placeholderTextColor={palette.muted}
                      style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
                    />
                    <Pressable
                      onPress={() => {
                        if (!pName.trim()) return;
                        const item: ProjectItem = {
                          id: `proj_${Date.now().toString(36)}`,
                          name: pName.trim(),
                          instructions: pInstr.trim(),
                          contextDocs: [],
                        };
                        props.onSaveProject(item);
                        props.onAssignProject(item.id);
                        setPName("");
                        setPInstr("");
                      }}
                      style={[styles.btn, { backgroundColor: palette.accent }]}
                    >
                      <Text style={{ color: palette.accentInk, fontWeight: "600", fontSize: 12 }}>Save Project</Text>
                    </Pressable>
                    {props.projects.map((p) => {
                      const active = props.activeChat.projectId === p.id;
                      return (
                        <View key={p.id} style={[styles.subRow, { borderColor: palette.border, backgroundColor: palette.bg }]}>
                          <Text style={{ color: palette.text, flex: 1, fontSize: 12 }}>{p.name}</Text>
                          <Pressable onPress={() => props.onAssignProject(active ? null : p.id)}>
                            <Text style={{ color: palette.accent, fontSize: 11 }}>{active ? "Active ✓" : "Attach"}</Text>
                          </Pressable>
                          <Pressable onPress={() => props.onDeleteProject(p.id)}>
                            <Text style={{ color: palette.bad, fontSize: 11 }}>Delete</Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                )}

                {pSub === "personalities" && (
                  <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                    <Text style={[styles.h2, { color: palette.text }]}>Personalities</Text>
                    <TextInput
                      value={persName}
                      onChangeText={setPersName}
                      placeholder="Custom personality name..."
                      placeholderTextColor={palette.muted}
                      style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
                    />
                    <TextInput
                      value={persInstr}
                      onChangeText={setPersInstr}
                      multiline
                      placeholder="Style, tone & behavior instructions..."
                      placeholderTextColor={palette.muted}
                      style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
                    />
                    <Pressable
                      onPress={() => {
                        if (!persName.trim() || !persInstr.trim()) return;
                        const p: CustomPersonality = {
                          id: `pers_${Date.now().toString(36)}`,
                          name: persName.trim(),
                          instructions: persInstr.trim(),
                        };
                        props.onSavePersonality(p);
                        props.onSelectPersonality(p.id);
                        setPersName("");
                        setPersInstr("");
                      }}
                      style={[styles.btn, { backgroundColor: palette.accent }]}
                    >
                      <Text style={{ color: palette.accentInk, fontWeight: "600", fontSize: 12 }}>Save &amp; Use</Text>
                    </Pressable>
                    {[...BUILTIN_PERSONALITIES, ...props.personalities].map((p) => {
                      const active = props.activeChat.personalityId === p.id;
                      return (
                        <View key={p.id} style={[styles.subRow, { borderColor: palette.border, backgroundColor: palette.bg }]}>
                          <Text style={{ color: palette.text, flex: 1, fontSize: 12 }}>{p.name}</Text>
                          <Pressable onPress={() => props.onSelectPersonality(p.id)}>
                            <Text style={{ color: palette.accent, fontSize: 11 }}>{active ? "Active ✓" : "Use"}</Text>
                          </Pressable>
                          {!p.builtIn && (
                            <Pressable onPress={() => props.onDeletePersonality(p.id)}>
                              <Text style={{ color: palette.bad, fontSize: 11 }}>Del</Text>
                            </Pressable>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}

                {pSub === "context" && (
                  <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                    <Text style={[styles.h2, { color: palette.text }]}>Global &amp; Chat Context</Text>
                    <TextInput
                      value={props.globalContext.aboutUser}
                      onChangeText={(v) => props.onChangeGlobalContext({ ...props.globalContext, aboutUser: v })}
                      placeholder="About you (stack, language, goals)..."
                      placeholderTextColor={palette.muted}
                      multiline
                      style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
                    />
                    <TextInput
                      value={props.globalContext.memoryNotes}
                      onChangeText={(v) => props.onChangeGlobalContext({ ...props.globalContext, memoryNotes: v })}
                      placeholder="Persistent memory facts..."
                      placeholderTextColor={palette.muted}
                      multiline
                      style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
                    />
                    <TextInput
                      value={props.activeChat.chatContext || ""}
                      onChangeText={props.onChangeChatContext}
                      placeholder="Context override just for this chat..."
                      placeholderTextColor={palette.muted}
                      multiline
                      style={[styles.input, { backgroundColor: palette.bg, borderColor: palette.border, color: palette.text }]}
                    />
                  </View>
                )}
              </View>
            )}

            {tab === "extensions" && (
              <ExtensionsSection
                baseUrl={props.baseUrl}
                token={props.token}
                palette={palette}
                activeMcps={props.activeChat.activeMcps}
                onToggleChatMcp={props.onToggleChatMcp}
                onSkillsChanged={props.onSkillsChanged}
              />
            )}

            {tab === "planner" && (
              <SoulPlannerSection baseUrl={props.baseUrl} token={props.token} palette={palette} />
            )}

            {(tab === "bluetooth" || tab === "telemetry") && (
              <BluetoothAndTelemetrySection
                mode={tab}
                baseUrl={props.baseUrl}
                token={props.token}
                palette={palette}
              />
            )}
            </TabErrorBoundary>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 50,
    elevation: 24,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.62)",
  },
  sheet: {
    flex: 1,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    overflow: "hidden",
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1 },
  tabsBar: { borderBottomWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  tabPill: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, marginRight: 6 },
  card: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 8 },
  h2: { fontSize: 14, fontWeight: "700" },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12 },
  btn: { borderRadius: 10, paddingVertical: 10, alignItems: "center" },
  themeRow: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 10, padding: 10 },
  dot: { width: 14, height: 14, borderRadius: 7 },
  subRow: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderRadius: 8, padding: 8 },
});
