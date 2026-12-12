import React, { useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  Hammer,
  RotateCcw,
  ShieldAlert,
  Volume2,
  Wrench,
  X,
} from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import { ChatMessage, ThemePalette, ToolTraceItem } from "../types";

interface MessageBubbleProps {
  msg: ChatMessage;
  palette: ThemePalette;
  isStreaming: boolean;
  onSpeak: (text: string) => void;
  onApprovePlan?: (msgId: string) => void;
  onDecideApproval?: (approvalId: string, approved: boolean) => void;
  onUndoCheckpoint?: (msgId: string, snapshotId: string, traceIdx: number) => void;
}

function ToolTraceRow({
  item,
  palette,
  onUndo,
}: {
  item: ToolTraceItem;
  palette: ThemePalette;
  onUndo?: () => void;
}) {
  const [expanded, setExpanded] = useState(Boolean(item.diff));
  const running = item.status === "running";
  const waiting = item.status === "awaiting_approval";
  const bad = item.status === "error" || item.status === "blocked" || item.status === "denied";

  return (
    <Pressable
      onPress={() => setExpanded((e) => !e)}
      style={[
        styles.traceCard,
        {
          backgroundColor: palette.surface,
          borderColor: waiting ? "#f59e0b" : bad ? palette.bad : palette.border,
        },
      ]}
    >
      <View style={styles.traceHead}>
        {running ? (
          <ActivityIndicator size="small" color={palette.accent} />
        ) : bad ? (
          <AlertTriangle size={12} color={palette.bad} />
        ) : waiting ? (
          <ShieldAlert size={12} color="#f59e0b" />
        ) : (
          <Wrench size={12} color={palette.ok} />
        )}
        <Text numberOfLines={1} style={{ color: palette.text, fontSize: 11.5, fontWeight: "700" }}>
          {item.tool}
        </Text>
        {item.risk ? (
          <Text
            style={{
              color: item.risk === "L3" ? palette.bad : item.risk === "L2" ? "#f59e0b" : palette.muted,
              fontSize: 10,
              fontWeight: "700",
            }}
          >
            {item.risk}
          </Text>
        ) : null}
        <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 11, flex: 1 }}>
          {item.argsSummary ? `(${item.argsSummary})` : ""}
        </Text>
        {typeof item.durationMs === "number" ? (
          <Text style={{ color: palette.muted, fontSize: 10 }}>{item.durationMs}ms</Text>
        ) : null}
        {item.outputPreview || item.diff ? (
          expanded ? <ChevronDown size={13} color={palette.muted} /> : <ChevronRight size={13} color={palette.muted} />
        ) : null}
      </View>

      {expanded && item.diff ? (
        <View style={[styles.traceBody, { backgroundColor: palette.codeBg, borderColor: palette.border, gap: 6 }]}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: palette.muted, fontSize: 10, fontWeight: "700" }}>UNIFIED DIFF</Text>
            {item.snapshotId && onUndo && !item.undone ? (
              <Pressable
                onPress={onUndo}
                style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1, borderColor: palette.accent }}
              >
                <RotateCcw size={11} color={palette.accent} />
                <Text style={{ color: palette.accent, fontSize: 10.5, fontWeight: "700" }}>Undo Edit</Text>
              </Pressable>
            ) : item.undone ? (
              <Text style={{ color: palette.ok, fontSize: 10.5, fontWeight: "700" }}>↺ Undone</Text>
            ) : null}
          </View>
          {item.diff.split("\n").map((ln, idx) => {
            const isAdd = ln.startsWith("+") && !ln.startsWith("+++");
            const isDel = ln.startsWith("-") && !ln.startsWith("---");
            return (
              <Text
                key={idx}
                selectable
                style={{
                  color: isAdd ? "#4ade80" : isDel ? "#f87171" : "#cbd5e1",
                  fontFamily: "monospace",
                  fontSize: 10.5,
                  lineHeight: 15,
                }}
              >
                {ln}
              </Text>
            );
          })}
        </View>
      ) : expanded && item.outputPreview ? (
        <View style={[styles.traceBody, { backgroundColor: palette.codeBg, borderColor: palette.border }]}>
          <Text selectable style={{ color: "#e2e8f0", fontFamily: "monospace", fontSize: 11, lineHeight: 16 }}>
            {item.outputPreview}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function ArtifactCodeBlock({ rawSeg, palette }: { rawSeg: string; palette: ThemePalette }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const match = rawSeg.match(/^```([a-zA-Z0-9_-]*)\n([\s\S]*?)```$/);
  const lang = (match?.[1] || "").toLowerCase();
  const code = match ? match[2] : rawSeg.slice(3, -3);
  const canPreview = lang === "html" || lang === "svg" || lang === "xml";
  const htmlDoc =
    lang === "svg"
      ? `<html><body style="margin:0;display:flex;justify-content:center;align-items:center;background:#0f172a">${code}</body></html>`
      : code;

  return (
    <View style={[styles.codeBlock, { backgroundColor: palette.codeBg, borderColor: palette.border, gap: 8 }]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: palette.muted, fontSize: 10, fontFamily: "monospace" }}>{lang || "code"}</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {canPreview && (
            <Pressable
              onPress={() => setPreviewOpen((p) => !p)}
              style={{ flexDirection: "row", alignItems: "center", gap: 4, borderWidth: 1, borderColor: palette.accent, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 }}
            >
              <Eye size={11} color={palette.accent} />
              <Text style={{ color: palette.accent, fontSize: 10.5, fontWeight: "700" }}>
                {previewOpen ? "Code" : "Live Artifact"}
              </Text>
            </Pressable>
          )}
          <Pressable onPress={() => Clipboard.setStringAsync(code)}>
            <Copy size={12} color={palette.muted} />
          </Pressable>
        </View>
      </View>

      {canPreview && previewOpen ? (
        <View style={{ height: 220, borderRadius: 8, overflow: "hidden", backgroundColor: "#fff" }}>
          <WebView source={{ html: htmlDoc }} javaScriptEnabled originWhitelist={["*"]} />
        </View>
      ) : (
        <Text selectable style={{ color: "#e5e7eb", fontFamily: "monospace", fontSize: 12, lineHeight: 18 }}>
          {code}
        </Text>
      )}
    </View>
  );
}

export function MessageBubble({
  msg,
  palette,
  isStreaming,
  onSpeak,
  onApprovePlan,
  onDecideApproval,
  onUndoCheckpoint,
}: MessageBubbleProps) {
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

  const segments = (msg.content || "").split(/(```[\s\S]*?```)/g).filter(Boolean);

  return (
    <View style={styles.aiRow}>
      <Image source={require("../../assets/logo.png")} style={styles.aiLogo} />
      <View style={{ flex: 1, gap: 6 }}>
        {/* Live AntiGem-style Collapsible Tool Cards + Diffs */}
        {msg.toolTrace && msg.toolTrace.length > 0 && (
          <View style={styles.traceWrap}>
            {msg.toolTrace.map((t, i) => (
              <ToolTraceRow
                key={t.id || i}
                item={t}
                palette={palette}
                onUndo={
                  t.snapshotId && onUndoCheckpoint
                    ? () => onUndoCheckpoint(msg.id, t.snapshotId!, i)
                    : undefined
                }
              />
            ))}
          </View>
        )}

        {/* Inline L3 Safety Approval Gate */}
        {msg.pendingApproval && (
          <View style={[styles.approvalBox, { backgroundColor: palette.surface, borderColor: "#f59e0b" }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <ShieldAlert size={15} color="#f59e0b" />
              <Text style={{ color: "#f59e0b", fontWeight: "700", fontSize: 12 }}>
                L3 Approval Required · {msg.pendingApproval.toolName}
              </Text>
            </View>
            <Text style={{ color: palette.textSoft, fontSize: 12, lineHeight: 18 }}>
              {msg.pendingApproval.reason}
            </Text>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
              <Pressable
                onPress={() => onDecideApproval?.(msg.pendingApproval!.id, true)}
                style={[styles.decisionBtn, { backgroundColor: "#16a34a", borderColor: "#16a34a" }]}
              >
                <Check size={13} color="#fff" />
                <Text style={{ color: "#fff", fontWeight: "700", fontSize: 12 }}>Approve &amp; Run</Text>
              </Pressable>
              <Pressable
                onPress={() => onDecideApproval?.(msg.pendingApproval!.id, false)}
                style={[styles.decisionBtn, { borderColor: palette.bad }]}
              >
                <X size={13} color={palette.bad} />
                <Text style={{ color: palette.bad, fontWeight: "600", fontSize: 12 }}>Deny</Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* Structured Plan Card from Plan Mode */}
        {msg.plan && (
          <View style={[styles.planBox, { backgroundColor: palette.surface, borderColor: palette.accent }]}>
            <Text style={{ color: palette.accent, fontSize: 10.5, fontWeight: "700", letterSpacing: 0.7 }}>
              EXECUTION PLAN
            </Text>
            <Text style={{ color: palette.text, fontSize: 14, fontWeight: "700" }}>{msg.plan.title}</Text>
            {msg.plan.summary ? (
              <Text style={{ color: palette.textSoft, fontSize: 12, lineHeight: 17 }}>{msg.plan.summary}</Text>
            ) : null}
            <View style={{ gap: 6, marginTop: 4 }}>
              {(msg.plan.steps || []).map((st, idx) => (
                <View key={idx} style={[styles.planStep, { backgroundColor: palette.bg, borderColor: palette.border }]}>
                  <Text style={{ color: palette.text, fontSize: 12, fontWeight: "600" }}>
                    {idx + 1}. {st.title}{" "}
                    <Text style={{ color: st.risk === "L3" ? palette.bad : palette.accent, fontSize: 10 }}>
                      [{st.risk || "L1"}]
                    </Text>
                  </Text>
                  {st.detail ? (
                    <Text style={{ color: palette.muted, fontSize: 11.5, marginTop: 2 }}>{st.detail}</Text>
                  ) : null}
                </View>
              ))}
            </View>
            {!msg.plan.approved && onApprovePlan ? (
              <Pressable
                onPress={() => onApprovePlan(msg.id)}
                style={[styles.decisionBtn, { backgroundColor: palette.accent, borderColor: palette.accent, marginTop: 6 }]}
              >
                <Hammer size={13} color={palette.accentInk} />
                <Text style={{ color: palette.accentInk, fontWeight: "700", fontSize: 12 }}>
                  Approve Plan &amp; Build Now
                </Text>
              </Pressable>
            ) : msg.plan.approved ? (
              <Text style={{ color: palette.ok, fontSize: 11, fontWeight: "700", marginTop: 4 }}>
                ✓ Approved &amp; switched to Build Mode
              </Text>
            ) : null}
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
          <Image key={i} source={{ uri: src }} style={styles.genImg} resizeMode="cover" />
        ))}

        {segments.map((seg, i) => {
          if (seg.startsWith("```") && seg.endsWith("```")) {
            return <ArtifactCodeBlock key={i} rawSeg={seg} palette={palette} />;
          }
          return (
            <Text key={i} selectable style={{ color: palette.text, fontSize: 15, lineHeight: 23 }}>
              {seg}
            </Text>
          );
        })}

        <View style={styles.metaRow}>
          {msg.meta ? (
            <Text style={{ color: palette.muted, fontSize: 11, flex: 1 }} numberOfLines={1}>
              {msg.meta}
            </Text>
          ) : (
            <View style={{ flex: 1 }} />
          )}
          {!isStreaming && msg.content.length > 0 && (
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
  aiLogo: { width: 28, height: 28, borderRadius: 8, marginTop: 2 },
  traceWrap: { gap: 6 },
  traceCard: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7, gap: 6 },
  traceHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  traceBody: { borderWidth: 1, borderRadius: 8, padding: 8 },
  approvalBox: { borderWidth: 1.5, borderRadius: 12, padding: 11, gap: 6 },
  planBox: { borderWidth: 1.5, borderRadius: 14, padding: 12, gap: 6 },
  planStep: { borderWidth: 1, borderRadius: 10, padding: 8 },
  decisionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  reasonBox: { borderWidth: 1, borderRadius: 10, padding: 8 },
  codeBlock: { borderWidth: 1, borderRadius: 10, padding: 10 },
  metaRow: { flexDirection: "row", alignItems: "center", marginTop: 2 },
  actionBtn: { borderWidth: 1, borderRadius: 8, padding: 5 },
});
