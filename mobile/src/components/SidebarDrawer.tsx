import React, { useEffect, useMemo, useState } from "react";
import {
  BackHandler,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  Activity,
  Bluetooth,
  FolderKanban,
  MessageSquare,
  Palette,
  Plug,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react-native";
import { ChatSession, ProjectItem, ThemePalette } from "../types";

export type StudioTabId = "connect" | "projects" | "extensions" | "planner" | "bluetooth" | "telemetry";

interface SidebarDrawerProps {
  visible: boolean;
  onClose: () => void;
  palette: ThemePalette;
  chats: ChatSession[];
  activeId: string;
  onSelectChat: (id: string) => void;
  onNewChat: () => void;
  onDeleteChat: (id: string) => void;
  projects: ProjectItem[];
  selectedProjectId: string | null;
  onSelectProjectFilter: (id: string | null) => void;
  onCycleTheme: () => void;
  connected: boolean;
  onOpenStudio: (tab: StudioTabId) => void;
}

export function SidebarDrawer({
  visible,
  onClose,
  palette,
  chats,
  activeId,
  onSelectChat,
  onNewChat,
  onDeleteChat,
  projects,
  selectedProjectId,
  onSelectProjectFilter,
  onCycleTheme,
  connected,
  onOpenStudio,
}: SidebarDrawerProps) {
  const [query, setQuery] = useState("");
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!visible) return;
    Keyboard.dismiss();
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const scoped = selectedProjectId ? chats.filter((c) => c.projectId === selectedProjectId) : chats;
    const list = q ? scoped.filter((c) => c.title.toLowerCase().includes(q)) : scoped;
    const now = Date.now();
    return {
      today: list.filter((c) => now - c.updatedAt < 86_400_000),
      previous: list.filter((c) => now - c.updatedAt >= 86_400_000),
    };
  }, [chats, query, selectedProjectId]);

  if (!visible) return null;

  return (
    <View style={styles.backdrop}>
      <View
        style={[
          styles.drawer,
          {
            backgroundColor: palette.sidebar,
            borderColor: palette.border,
            paddingTop: Math.max(14, insets.top + 8),
            paddingBottom: Math.max(14, insets.bottom + 6),
          },
        ]}
      >
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.brandRow}>
              <Image source={require("../../assets/logo.png")} style={styles.brandImg} />
              <Text style={[styles.brandTitle, { color: palette.text }]}>Sentinel AI</Text>
            </View>
            <Pressable onPress={onClose} style={styles.iconBtn}>
              <X size={18} color={palette.muted} />
            </Pressable>
          </View>

          {/* New Chat */}
          <Pressable
            onPress={() => {
              onNewChat();
              onClose();
            }}
            style={[styles.newChatBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Plus size={16} color={palette.accent} />
            <Text style={{ color: palette.text, fontWeight: "600", fontSize: 13 }}>New chat</Text>
          </Pressable>

          {/* Search */}
          {chats.length > 3 && (
            <View style={[styles.searchBox, { backgroundColor: palette.bg, borderColor: palette.border }]}>
              <Search size={14} color={palette.muted} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search chats..."
                placeholderTextColor={palette.muted}
                style={{ flex: 1, color: palette.text, fontSize: 12, paddingVertical: 4 }}
              />
            </View>
          )}

          {/* Projects Strip */}
          {projects.length > 0 && (
            <View style={{ marginBottom: 8 }}>
              <View style={styles.projHeader}>
                <Text style={{ color: palette.muted, fontSize: 11, fontWeight: "600" }}>PROJECTS</Text>
                <Pressable
                  onPress={() => {
                    onClose();
                    onOpenStudio("projects");
                  }}
                >
                  <Text style={{ color: palette.accent, fontSize: 11 }}>Manage</Text>
                </Pressable>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 6 }}>
                <Pressable
                  onPress={() => onSelectProjectFilter(null)}
                  style={[
                    styles.projChip,
                    {
                      backgroundColor: !selectedProjectId ? palette.accentSoft : palette.bg,
                      borderColor: !selectedProjectId ? palette.accent : palette.border,
                    },
                  ]}
                >
                  <Text style={{ color: !selectedProjectId ? palette.accent : palette.textSoft, fontSize: 11 }}>
                    All
                  </Text>
                </Pressable>
                {projects.map((p) => {
                  const active = selectedProjectId === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      onPress={() => onSelectProjectFilter(active ? null : p.id)}
                      style={[
                        styles.projChip,
                        {
                          backgroundColor: active ? palette.accentSoft : palette.bg,
                          borderColor: active ? palette.accent : palette.border,
                        },
                      ]}
                    >
                      <Text style={{ color: active ? palette.accent : palette.textSoft, fontSize: 11 }}>
                        {p.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {/* Chat List */}
          <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
            {[
              { label: "Today", items: grouped.today },
              { label: "Previous", items: grouped.previous },
            ].map(
              (sec) =>
                sec.items.length > 0 && (
                  <View key={sec.label} style={{ marginBottom: 14 }}>
                    <Text style={{ color: palette.muted, fontSize: 11, fontWeight: "600", marginBottom: 6 }}>
                      {sec.label.toUpperCase()}
                    </Text>
                    {sec.items.map((c) => {
                      const active = c.id === activeId;
                      return (
                        <Pressable
                          key={c.id}
                          onPress={() => {
                            onSelectChat(c.id);
                            onClose();
                          }}
                          style={[
                            styles.chatItem,
                            { backgroundColor: active ? palette.surface2 : "transparent" },
                          ]}
                        >
                          <MessageSquare size={14} color={active ? palette.accent : palette.muted} />
                          <Text
                            numberOfLines={1}
                            style={{ flex: 1, color: active ? palette.text : palette.textSoft, fontSize: 13 }}
                          >
                            {c.title || "New chat"}
                          </Text>
                          <Pressable onPress={() => onDeleteChat(c.id)} hitSlop={8}>
                            <Trash2 size={14} color={palette.muted} />
                          </Pressable>
                        </Pressable>
                      );
                    })}
                  </View>
                ),
            )}
          </ScrollView>

          {/* Footer Tools */}
          <View style={[styles.footer, { borderColor: palette.border }]}>
            <View style={styles.gridRow}>
              <Pressable
                onPress={() => {
                  onClose();
                  onOpenStudio("projects");
                }}
                style={[styles.toolBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <FolderKanban size={14} color={palette.accent} />
                <Text numberOfLines={1} style={{ color: palette.textSoft, fontSize: 12 }}>
                  Projects
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  onClose();
                  onOpenStudio("planner");
                }}
                style={[styles.toolBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <ShieldCheck size={14} color={palette.accent} />
                <Text numberOfLines={1} style={{ color: palette.textSoft, fontSize: 12 }}>
                  SOUL Agent
                </Text>
              </Pressable>
            </View>
            <View style={styles.gridRow}>
              <Pressable
                onPress={() => {
                  onClose();
                  onOpenStudio("extensions");
                }}
                style={[styles.toolBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Plug size={14} color={palette.accent} />
                <Text numberOfLines={1} style={{ color: palette.textSoft, fontSize: 12 }}>
                  MCP & Skills
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  onClose();
                  onOpenStudio("bluetooth");
                }}
                style={[styles.toolBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Bluetooth size={14} color={palette.accent} />
                <Text numberOfLines={1} style={{ color: palette.textSoft, fontSize: 12 }}>
                  Bluetooth
                </Text>
              </Pressable>
            </View>
            <View style={styles.gridRow}>
              <Pressable
                onPress={onCycleTheme}
                style={[styles.toolBtn, { flex: 1, backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Palette size={14} color={palette.accent} />
                <Text numberOfLines={1} style={{ color: palette.text, fontSize: 12 }}>
                  {palette.label}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  onClose();
                  onOpenStudio("telemetry");
                }}
                style={[styles.sqBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Activity size={14} color={palette.accent} />
              </Pressable>
              <Pressable
                onPress={() => {
                  onClose();
                  onOpenStudio("connect");
                }}
                style={[styles.sqBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Settings size={14} color={connected ? palette.ok : palette.bad} />
              </Pressable>
            </View>
          </View>
        </View>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 40,
    elevation: 20,
    flexDirection: "row",
    backgroundColor: "rgba(0,0,0,0.58)",
  },
  drawer: { width: 285, height: "100%", borderRightWidth: 1, paddingHorizontal: 14 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  brandIcon: { width: 28, height: 28, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  brandImg: { width: 28, height: 28, borderRadius: 7 },
  brandTitle: { fontSize: 18, fontWeight: "700", fontFamily: "serif" },
  iconBtn: { padding: 6 },
  newChatBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 10,
  },
  projHeader: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 2 },
  projChip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, borderWidth: 1, marginRight: 6 },
  chatItem: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 9, borderRadius: 10 },
  footer: { borderTopWidth: 1, paddingTop: 10, gap: 6 },
  gridRow: { flexDirection: "row", gap: 6 },
  toolBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  sqBtn: { padding: 9, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
});
