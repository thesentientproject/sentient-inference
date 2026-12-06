import React, { useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { Check, Copy, Sparkles, Volume2, Wrench } from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import { ChatMessage, ThemePalette } from "../types";

interface MessageBubbleProps {
  msg: ChatMessage;
  palette: ThemePalette;
  isStreaming: boolean;
  onSpeak: (text: string) => void;
}

export function MessageBubble({ msg, palette, isStreaming, onSpeak }: MessageBubbleProps) {
  const [copied, setCopied] = useState(false);
  const [showReasoning, setShowReasoning] = useState(false);

  if (msg.role === "user") {
    return (
      <View style={styles.userRow}>
        <View style={[styles.userPill, { backgroundColor: palette.userPill, borderColor: palette.border }]}>
          {msg.images?.map((src, i) => (
            <Image key={i} source={{ uri: src }} style={styles.img} resizeMode="cover" />
          ))}
          <Text selectable style={{ color: palette.text, fontSize: 15, lineHeight: 22 }}>
            {msg.content}
          </Text>
        </View>
      </View>
    );
  }

  // Split triple-backtick code fences cleanly for clean Claude/ChatGPT code cards
  const segments = msg.content.split(/(```[\s\S]*?```)/g).filter(Boolean);

  return (
    <View style={styles.aiRow}>
      <View style={[styles.aiAvatar, { backgroundColor: palette.accentSoft, borderColor: palette.border }]}>
        <Sparkles size={14} color={palette.accent} />
      </View>
      <View style={{ flex: 1, gap: 6 }}>
        {msg.toolTrace && msg.toolTrace.length > 0 && (
          <View style={styles.traceWrap}>
            {msg.toolTrace.map((t, i) => (
              <View
                key={i}
                style={[styles.traceChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Wrench size={11} color={palette.accent} />
                <Text style={{ color: palette.muted, fontSize: 11 }}>
                  {t.tool}
                  {t.durationMs ? ` · ${t.durationMs}ms` : ""}
                </Text>
              </View>
            ))}
          </View>
        )}

        {msg.reasoning ? (
          <Pressable
            onPress={() => setShowReasoning((v) => !v)}
            style={[styles.reasonBox, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Text style={{ color: palette.accent, fontSize: 11, fontWeight: "600" }}>
              {showReasoning ? "▾ Reasoning trace" : "▸ Show reasoning trace"}
            </Text>
            {showReasoning && (
              <Text selectable style={{ color: palette.muted, fontSize: 12, marginTop: 4, lineHeight: 18 }}>
                {msg.reasoning}
              </Text>
            )}
          </Pressable>
        ) : null}

        {msg.images?.map((src, i) => (
          <Image key={i} source={{ uri: src }} style={styles.genImg} resizeMode="contain" />
        ))}

        {segments.length === 0 && isStreaming ? (
          <Text style={{ color: palette.muted, fontSize: 14 }}>Thinking...</Text>
        ) : (
          segments.map((seg, i) => {
            if (seg.startsWith("```")) {
              const cleaned = seg.replace(/^```[a-zA-Z0-9_-]*\n?/, "").replace(/```$/, "");
              return (
                <View key={i} style={[styles.codeBlock, { backgroundColor: palette.codeBg, borderColor: palette.border }]}>
                  <Text selectable style={{ color: "#e6edf3", fontFamily: "monospace", fontSize: 12, lineHeight: 18 }}>
                    {cleaned.trim()}
                  </Text>
                </View>
              );
            }
            return (
              <Text key={i} selectable style={{ color: palette.text, fontSize: 15, lineHeight: 23 }}>
                {seg.trim()}
              </Text>
            );
          })
        )}

        <View style={styles.metaRow}>
          <Text style={{ color: palette.muted, fontSize: 11, flex: 1 }} numberOfLines={1}>
            {msg.meta || ""}
          </Text>
          {msg.content.length > 0 && (
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Pressable
                onPress={async () => {
                  await Clipboard.setStringAsync(msg.content);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                style={[styles.actionBtn, { borderColor: palette.border }]}
              >
                {copied ? <Check size={12} color={palette.ok} /> : <Copy size={12} color={palette.muted} />}
              </Pressable>
              <Pressable
                onPress={() => onSpeak(msg.content)}
                style={[styles.actionBtn, { borderColor: palette.border }]}
              >
                <Volume2 size={12} color={palette.muted} />
              </Pressable>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  userRow: { alignItems: "flex-end", marginVertical: 4 },
  userPill: {
    maxWidth: "85%",
    borderRadius: 18,
    borderBottomRightRadius: 6,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  img: { width: 200, height: 150, borderRadius: 10 },
  genImg: { width: "100%", height: 240, borderRadius: 12 },
  aiRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, marginVertical: 6 },
  aiAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  traceWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  traceChip: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12, borderWidth: 1 },
  reasonBox: { borderWidth: 1, borderRadius: 10, padding: 8 },
  codeBlock: { borderWidth: 1, borderRadius: 10, padding: 10 },
  metaRow: { flexDirection: "row", alignItems: "center", marginTop: 2 },
  actionBtn: { borderWidth: 1, borderRadius: 8, padding: 5 },
});
