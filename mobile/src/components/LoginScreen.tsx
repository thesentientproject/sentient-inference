import React, { useState } from "react";
import {
  ActivityIndicator,
  Image,
  ImageBackground,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Clipboard from "expo-clipboard";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardPaste,
  Eye,
  EyeOff,
  KeyRound,
  Palette,
  Server,
  ShieldCheck,
  WifiOff,
} from "lucide-react-native";
import { ThemePalette } from "../types";
import { DEFAULT_GATEWAY_URL, verifyGatewayConnection } from "../lib/gateway";

interface LoginScreenProps {
  palette: ThemePalette;
  initialUrl: string;
  initialToken: string;
  canReturnToChat: boolean;
  onCycleTheme: () => void;
  onConnected: (url: string, token: string, notice?: string) => void;
  onSkipOffline: () => void;
}

const PRESET_ENDPOINTS = [
  { label: "Cloudflare Live", url: DEFAULT_GATEWAY_URL },
  { label: "Termux / USB", url: "http://127.0.0.1:8787" },
  { label: "Emulator", url: "http://10.0.2.2:8787" },
];

/** Official Sentinel AI Opening & Server Login page styled with the Claude + ChatGPT card layout. */
export function LoginScreen({
  palette,
  initialUrl,
  initialToken,
  canReturnToChat,
  onCycleTheme,
  onConnected,
  onSkipOffline,
}: LoginScreenProps) {
  const [urlDraft, setUrlDraft] = useState(initialUrl || DEFAULT_GATEWAY_URL);
  const [tokDraft, setTokDraft] = useState(initialToken || "");
  const [showTok, setShowTok] = useState(false);
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleVerifyAndConnect() {
    if (checking) return;
    setChecking(true);
    setFeedback(null);
    const res = await verifyGatewayConnection(urlDraft, tokDraft);
    setChecking(false);

    if (!res.ok) {
      setFeedback({ ok: false, text: res.error || "Unable to connect to server." });
      return;
    }

    setFeedback({ ok: true, text: res.statusText || "Connected!" });
    onConnected(res.normalizedUrl, tokDraft.trim(), res.statusText);
  }

  function handleSaveDirect() {
    const cleanUrl = urlDraft.trim().replace(/\/+$/, "");
    const cleanTok = tokDraft.trim();
    if (!/^https?:\/\/.+/i.test(cleanUrl)) {
      setFeedback({ ok: false, text: "Endpoint must start with http:// or https://" });
      return;
    }
    if (!cleanTok) {
      setFeedback({ ok: false, text: "Enter your Gateway Bearer Token." });
      return;
    }
    onConnected(cleanUrl, cleanTok, "Saved endpoint & token (unverified)");
  }

  async function pasteToken() {
    const clip = await Clipboard.getStringAsync();
    if (clip?.trim()) {
      setTokDraft(clip.trim());
      setFeedback(null);
    }
  }

  return (
    <SafeAreaView edges={["top", "bottom"]} style={[styles.root, { backgroundColor: palette.bg }]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {/* Top Bar with Official Sentinel AI Logo */}
        <View style={[styles.topbar, { borderColor: palette.border }]}>
          <View style={styles.brandRow}>
            <Image source={require("../../assets/logo.png")} style={styles.logoImg} />
            <View>
              <Text style={[styles.brandName, { color: palette.text }]}>Sentinel AI</Text>
              <Text style={{ color: palette.muted, fontSize: 11 }}>Your Companion. Always.</Text>
            </View>
          </View>

          <Pressable
            onPress={onCycleTheme}
            style={[styles.themePill, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Palette size={14} color={palette.accent} />
            <Text style={{ color: palette.textSoft, fontSize: 11, fontWeight: "600" }}>{palette.label}</Text>
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollBody}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Official Opening Artwork Card (image 1/opening page) */}
          <View style={[styles.heroCard, { borderColor: palette.border }]}>
            <ImageBackground
              source={require("../../assets/splash-bg.jpg")}
              style={styles.heroArtwork}
              imageStyle={{ borderRadius: 20 }}
              resizeMode="cover"
            >
              <View style={styles.heroScrim}>
                <View style={styles.heroBadge}>
                  <Image source={require("../../assets/logo.png")} style={styles.heroMiniLogo} />
                  <Text style={styles.heroBadgeText}>OFFICIAL EDITION</Text>
                </View>
                <Text style={styles.heroTitle}>Connect to your Server</Text>
                <Text style={styles.heroSub}>
                  Cloudflare AI Gateway • SOUL DAG Workflows • Native Bluetooth Bridge
                </Text>
              </View>
            </ImageBackground>
          </View>

          {/* Login Card */}
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            {/* Presets */}
            <Text style={[styles.label, { color: palette.muted }]}>QUICK SERVER PRESETS</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 6, marginBottom: 14 }}>
              <View style={{ flexDirection: "row", gap: 8 }}>
                {PRESET_ENDPOINTS.map((preset) => {
                  const active = urlDraft.trim().replace(/\/+$/, "") === preset.url;
                  return (
                    <Pressable
                      key={preset.label}
                      onPress={() => {
                        setUrlDraft(preset.url);
                        setFeedback(null);
                      }}
                      style={[
                        styles.presetChip,
                        {
                          backgroundColor: active ? palette.accentSoft : palette.bg,
                          borderColor: active ? palette.accent : palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: active ? palette.accent : palette.textSoft,
                          fontSize: 12,
                          fontWeight: "600",
                        }}
                      >
                        {preset.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>

            {/* Endpoint Input */}
            <Text style={[styles.label, { color: palette.textSoft }]}>Server Endpoint URL</Text>
            <View style={[styles.inputBox, { backgroundColor: palette.bg, borderColor: palette.border }]}>
              <Server size={16} color={palette.muted} />
              <TextInput
                value={urlDraft}
                onChangeText={(v) => {
                  setUrlDraft(v);
                  if (feedback) setFeedback(null);
                }}
                placeholder="https://ai-gateway.example.workers.dev"
                placeholderTextColor={palette.muted}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                style={[styles.inputText, { color: palette.text }]}
              />
            </View>

            {/* Gateway Token Input */}
            <View style={styles.labelRow}>
              <Text style={[styles.label, { color: palette.textSoft }]}>Gateway Token</Text>
              <Pressable onPress={pasteToken} style={styles.pasteBtn}>
                <ClipboardPaste size={12} color={palette.accent} />
                <Text style={{ color: palette.accent, fontSize: 11, fontWeight: "600" }}>Paste</Text>
              </Pressable>
            </View>
            <View style={[styles.inputBox, { backgroundColor: palette.bg, borderColor: palette.border }]}>
              <KeyRound size={16} color={palette.muted} />
              <TextInput
                value={tokDraft}
                onChangeText={(v) => {
                  setTokDraft(v);
                  if (feedback) setFeedback(null);
                }}
                placeholder="gw_... or Bearer token"
                placeholderTextColor={palette.muted}
                secureTextEntry={!showTok}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.inputText, { color: palette.text }]}
              />
              <Pressable onPress={() => setShowTok((s) => !s)} hitSlop={8}>
                {showTok ? <EyeOff size={17} color={palette.muted} /> : <Eye size={17} color={palette.muted} />}
              </Pressable>
            </View>

            {/* Status / Error Feedback */}
            {feedback && (
              <View
                style={[
                  styles.feedbackBox,
                  {
                    backgroundColor: feedback.ok ? "rgba(34,197,94,0.12)" : "rgba(239,68,68,0.12)",
                    borderColor: feedback.ok ? palette.ok : palette.bad,
                  },
                ]}
              >
                {feedback.ok ? (
                  <CheckCircle2 size={15} color={palette.ok} />
                ) : (
                  <ShieldCheck size={15} color={palette.bad} />
                )}
                <Text style={{ color: feedback.ok ? palette.ok : palette.bad, fontSize: 12, flex: 1 }}>
                  {feedback.text}
                </Text>
              </View>
            )}

            {/* Primary Verify + Connect CTA */}
            <Pressable
              onPress={handleVerifyAndConnect}
              disabled={checking}
              style={[
                styles.primaryBtn,
                { backgroundColor: palette.accent, opacity: checking ? 0.78 : 1 },
              ]}
            >
              {checking ? (
                <ActivityIndicator size="small" color={palette.accentInk} />
              ) : (
                <>
                  <Text style={{ color: palette.accentInk, fontWeight: "700", fontSize: 15 }}>
                    Verify &amp; Connect
                  </Text>
                  <ArrowRight size={17} color={palette.accentInk} />
                </>
              )}
            </Pressable>

            <Pressable
              onPress={handleSaveDirect}
              style={[styles.secondaryBtn, { backgroundColor: palette.surface2, borderColor: palette.border }]}
            >
              <Text style={{ color: palette.textSoft, fontWeight: "600", fontSize: 13 }}>
                Save Endpoint &amp; Token Without Testing
              </Text>
            </Pressable>
          </View>

          {/* Footer helper + Offline preview */}
          <View style={styles.footerWrap}>
            <Text style={{ color: palette.muted, fontSize: 11, textAlign: "center", lineHeight: 17 }}>
              Stored locally in Android AsyncStorage. Sent only in your Authorization Bearer header to the endpoint above.
            </Text>
            <Pressable onPress={onSkipOffline} style={styles.skipBtn}>
              <WifiOff size={13} color={palette.muted} />
              <Text style={{ color: palette.textSoft, fontSize: 12, fontWeight: "600" }}>
                {canReturnToChat ? "Back to Chat Workspace" : "Continue Offline (Enter Token Later)"}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  logoImg: { width: 36, height: 36, borderRadius: 9 },
  brandName: { fontSize: 16, fontWeight: "700" },
  themePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  scrollBody: { flexGrow: 1, padding: 16, gap: 14 },
  heroCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: "hidden",
    height: 230,
  },
  heroArtwork: { flex: 1, justifyContent: "flex-end" },
  heroScrim: {
    backgroundColor: "rgba(4, 8, 22, 0.56)",
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  heroBadge: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 4 },
  heroMiniLogo: { width: 18, height: 18, borderRadius: 5 },
  heroBadgeText: { color: "#93c5fd", fontSize: 10, fontWeight: "700", letterSpacing: 1 },
  heroTitle: { color: "#ffffff", fontSize: 24, fontWeight: "700", fontFamily: "serif" },
  heroSub: { color: "#dbeafe", fontSize: 11.5, marginTop: 3 },
  card: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 16,
  },
  label: { fontSize: 12, fontWeight: "600" },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 14,
  },
  pasteBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 2 },
  presetChip: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  inputBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 6,
  },
  inputText: { flex: 1, fontSize: 14, paddingVertical: 2 },
  feedbackBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginTop: 12,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 14,
    paddingVertical: 14,
    marginTop: 16,
  },
  secondaryBtn: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 11,
    marginTop: 10,
  },
  footerWrap: { alignItems: "center", gap: 10, paddingHorizontal: 8, paddingBottom: 12 },
  skipBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
});
