import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { WebView } from "react-native-webview";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Monitor,
  Network,
  RefreshCw,
  Smartphone,
  Sparkles,
  Terminal,
} from "lucide-react-native";
import { BrowserLogEntry, BrowserNetworkEntry, ThemePalette } from "../types";
import {
  createPendingBrowserCall,
  registerBrowserController,
  resolveBrowserMessage,
} from "../lib/browserBridge";

interface BrowserPaneProps {
  visible: boolean;
  palette: ThemePalette;
  onUrlChange?: (url: string) => void;
  onAskAboutPage?: (url: string) => void;
}

const CONSOLE_HOOK_JS = `
  (function() {
    if (window.__sentinelHooked) return;
    window.__sentinelHooked = true;
    ['log', 'warn', 'error'].forEach(function(lvl) {
      var orig = console[lvl];
      console[lvl] = function() {
        try {
          var txt = Array.prototype.slice.call(arguments).map(function(a) {
            return typeof a === 'object' ? JSON.stringify(a) : String(a);
          }).join(' ').slice(0, 400);
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'console', level: lvl, text: txt
          }));
        } catch (_) {}
        if (orig) return orig.apply(console, arguments);
      };
    });
    if (window.fetch) {
      var origFetch = window.fetch;
      window.fetch = function(input, init) {
        var u = typeof input === 'string' ? input : (input && input.url ? input.url : '');
        var m = (init && init.method) ? init.method.toUpperCase() : 'GET';
        return origFetch.apply(this, arguments).then(function(res) {
          try {
            window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'network', method: m, url: String(u).slice(0, 220), status: res.status
            }));
          } catch (_) {}
          return res;
        }).catch(function(err) {
          try {
            window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'network', method: m, url: String(u).slice(0, 220), status: 0
            }));
          } catch (_) {}
          throw err;
        });
      };
    }
    window.addEventListener('error', function(ev) {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'console', level: 'error', text: String(ev.message || 'Script error')
      }));
    });
  })(); true;
`;

const DESKTOP_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

const BOOKMARKS = [
  { label: "Search", url: "https://duckduckgo.com" },
  { label: "Local :3000", url: "http://127.0.0.1:3000" },
  { label: "Vite :5173", url: "http://127.0.0.1:5173" },
  { label: "GitHub", url: "https://github.com/kashyap-digital" },
  { label: "Gateway", url: "https://ai-gateway.shashikantkashyap900.workers.dev" },
];

export function BrowserPane({ visible, palette, onUrlChange, onAskAboutPage }: BrowserPaneProps) {
  const webRef = useRef<WebView>(null);
  const navWaitRef = useRef<{ resolve: (v: { url: string; title: string }) => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  const logsRef = useRef<BrowserLogEntry[]>([]);
  const netRef = useRef<BrowserNetworkEntry[]>([]);

  const [currentUrl, setCurrentUrl] = useState("https://duckduckgo.com");
  const [urlInput, setUrlInput] = useState("https://duckduckgo.com");
  const [canBack, setCanBack] = useState(false);
  const [canFwd, setCanFwd] = useState(false);
  const [loading, setLoading] = useState(false);
  const [desktopMode, setDesktopMode] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<"none" | "console" | "network">("none");
  const [logs, setLogs] = useState<BrowserLogEntry[]>([]);
  const [netLogs, setNetLogs] = useState<BrowserNetworkEntry[]>([]);

  useEffect(() => {
    registerBrowserController({
      getUrl: () => currentUrl,
      getLogs: () => logsRef.current,
      getNetworkLogs: () => netRef.current,
      navigate: (url) =>
        new Promise((resolve) => {
          if (navWaitRef.current) {
            clearTimeout(navWaitRef.current.timer);
            navWaitRef.current.resolve({ url: currentUrl, title: "" });
          }
          setUrlInput(url);
          setCurrentUrl(url);
          onUrlChange?.(url);
          const timer = setTimeout(() => {
            navWaitRef.current = null;
            resolve({ url, title: "" });
          }, 12000);
          navWaitRef.current = { resolve, timer };
        }),
      runScript: (reqId, script) => {
        const pending = createPendingBrowserCall(reqId, 12000);
        webRef.current?.injectJavaScript(script);
        return pending;
      },
    });
    return () => registerBrowserController(null);
  }, [currentUrl]);

  function goToUrl(raw: string) {
    const clean = /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`;
    setUrlInput(clean);
    setCurrentUrl(clean);
    onUrlChange?.(clean);
  }

  return (
    <View style={[styles.wrap, { display: visible ? "flex" : "none", backgroundColor: palette.bg }]}>
      <View style={[styles.toolbar, { backgroundColor: palette.sidebar, borderColor: palette.border }]}>
        <View style={styles.navRow}>
          <Pressable
            onPress={() => webRef.current?.goBack()}
            disabled={!canBack}
            style={[styles.iconBtn, { opacity: canBack ? 1 : 0.35 }]}
          >
            <ArrowLeft size={16} color={palette.text} />
          </Pressable>
          <Pressable
            onPress={() => webRef.current?.goForward()}
            disabled={!canFwd}
            style={[styles.iconBtn, { opacity: canFwd ? 1 : 0.35 }]}
          >
            <ArrowRight size={16} color={palette.text} />
          </Pressable>
          <Pressable onPress={() => webRef.current?.reload()} style={styles.iconBtn}>
            {loading ? <ActivityIndicator size="small" color={palette.accent} /> : <RefreshCw size={15} color={palette.text} />}
          </Pressable>

          <View style={[styles.urlBox, { backgroundColor: palette.bg, borderColor: palette.border }]}>
            <TextInput
              value={urlInput}
              onChangeText={setUrlInput}
              onSubmitEditing={() => goToUrl(urlInput)}
              returnKeyType="go"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="Enter URL or http://127.0.0.1:3000..."
              placeholderTextColor={palette.muted}
              style={{ flex: 1, color: palette.text, fontSize: 12, paddingVertical: 4 }}
            />
          </View>

          <Pressable
            onPress={() => setDesktopMode((d) => !d)}
            style={[styles.pillIcon, { backgroundColor: desktopMode ? palette.accentSoft : palette.surface, borderColor: palette.border }]}
          >
            {desktopMode ? <Monitor size={14} color={palette.accent} /> : <Smartphone size={14} color={palette.textSoft} />}
          </Pressable>
          <Pressable
            onPress={() => setInspectorTab((t) => (t === "console" ? "none" : "console"))}
            style={[
              styles.pillIcon,
              {
                backgroundColor: inspectorTab === "console" ? palette.accentSoft : palette.surface,
                borderColor: inspectorTab === "console" ? palette.accent : palette.border,
              },
            ]}
          >
            <Terminal size={13} color={inspectorTab === "console" ? palette.accent : palette.textSoft} />
            {logs.length > 0 && <Text style={{ color: palette.accent, fontSize: 10, fontWeight: "700" }}>{logs.length}</Text>}
          </Pressable>
          <Pressable
            onPress={() => setInspectorTab((t) => (t === "network" ? "none" : "network"))}
            style={[
              styles.pillIcon,
              {
                backgroundColor: inspectorTab === "network" ? palette.accentSoft : palette.surface,
                borderColor: inspectorTab === "network" ? palette.accent : palette.border,
              },
            ]}
          >
            <Network size={13} color={inspectorTab === "network" ? palette.accent : palette.textSoft} />
          </Pressable>
          <Pressable onPress={() => Linking.openURL(currentUrl)} style={styles.iconBtn}>
            <ExternalLink size={14} color={palette.muted} />
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 6 }}>
          <View style={{ flexDirection: "row", gap: 6 }}>
            {onAskAboutPage && (
              <Pressable
                onPress={() => onAskAboutPage(urlInput || currentUrl)}
                style={[styles.bmChip, { backgroundColor: palette.accentSoft, borderColor: palette.accent }]}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Sparkles size={11} color={palette.accent} />
                  <Text style={{ color: palette.accent, fontSize: 11, fontWeight: "700" }}>Ask AI</Text>
                </View>
              </Pressable>
            )}
            {BOOKMARKS.map((b) => (
              <Pressable
                key={b.label}
                onPress={() => goToUrl(b.url)}
                style={[styles.bmChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Text style={{ color: palette.textSoft, fontSize: 11 }}>{b.label}</Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      </View>

      <View style={{ flex: 1 }}>
        <WebView
          ref={webRef}
          source={{ uri: currentUrl }}
          userAgent={desktopMode ? DESKTOP_UA : undefined}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          injectedJavaScript={CONSOLE_HOOK_JS}
          onLoadStart={() => setLoading(true)}
          onLoadEnd={(ev) => {
            setLoading(false);
            const nav = ev.nativeEvent;
            setCanBack(nav.canGoBack);
            setCanFwd(nav.canGoForward);
            if (nav.url) {
              setUrlInput(nav.url);
              onUrlChange?.(nav.url);
            }
            if (navWaitRef.current) {
              clearTimeout(navWaitRef.current.timer);
              navWaitRef.current.resolve({ url: nav.url || currentUrl, title: nav.title || "" });
              navWaitRef.current = null;
            }
          }}
          onNavigationStateChange={(nav) => {
            setCanBack(nav.canGoBack);
            setCanFwd(nav.canGoForward);
            if (nav.url) setUrlInput(nav.url);
          }}
          onMessage={(ev) => {
            try {
              const data = JSON.parse(ev.nativeEvent.data);
              if (data.type === "tool_result") {
                resolveBrowserMessage(data);
              } else if (data.type === "console") {
                const entry: BrowserLogEntry = {
                  level: data.level || "log",
                  text: String(data.text || ""),
                  at: Date.now(),
                };
                logsRef.current = [...logsRef.current.slice(-49), entry];
                setLogs(logsRef.current);
              } else if (data.type === "network") {
                const entry: BrowserNetworkEntry = {
                  method: String(data.method || "GET"),
                  url: String(data.url || ""),
                  status: typeof data.status === "number" ? data.status : undefined,
                  at: Date.now(),
                };
                netRef.current = [...netRef.current.slice(-49), entry];
                setNetLogs(netRef.current);
              }
            } catch {}
          }}
        />
      </View>

      {inspectorTab !== "none" && (
        <View style={[styles.consoleDrawer, { backgroundColor: palette.codeBg, borderColor: palette.border }]}>
          <View style={styles.consoleHeader}>
            <Text style={{ color: palette.textSoft, fontSize: 11, fontWeight: "700" }}>
              {inspectorTab === "console" ? `Browser Console (${logs.length})` : `Network Requests (${netLogs.length})`}
            </Text>
            <Pressable
              onPress={() => {
                if (inspectorTab === "console") {
                  logsRef.current = [];
                  setLogs([]);
                } else {
                  netRef.current = [];
                  setNetLogs([]);
                }
              }}
            >
              <Text style={{ color: palette.accent, fontSize: 11 }}>Clear</Text>
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 135 }}>
            {inspectorTab === "console" ? (
              logs.length === 0 ? (
                <Text style={{ color: palette.muted, fontSize: 11 }}>No console messages yet.</Text>
              ) : (
                logs.map((l, i) => (
                  <Text
                    key={i}
                    selectable
                    style={{
                      color: l.level === "error" ? palette.bad : l.level === "warn" ? "#fbbf24" : "#cbd5e1",
                      fontFamily: "monospace",
                      fontSize: 11,
                      marginBottom: 2,
                    }}
                  >
                    [{l.level}] {l.text}
                  </Text>
                ))
              )
            ) : netLogs.length === 0 ? (
              <Text style={{ color: palette.muted, fontSize: 11 }}>No fetch requests captured yet.</Text>
            ) : (
              netLogs.map((n, i) => (
                <Text
                  key={i}
                  selectable
                  style={{
                    color: (n.status ?? 0) >= 400 || n.status === 0 ? palette.bad : palette.ok,
                    fontFamily: "monospace",
                    fontSize: 11,
                    marginBottom: 2,
                  }}
                >
                  [{n.status ?? "?"}] {n.method} {n.url}
                </Text>
              ))
            )}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  toolbar: { paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1 },
  navRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  iconBtn: { padding: 5 },
  urlBox: { flex: 1, borderWidth: 1, borderRadius: 12, paddingHorizontal: 10 },
  pillIcon: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 6,
  },
  bmChip: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  consoleDrawer: { borderTopWidth: 1, padding: 10 },
  consoleHeader: { flexDirection: "row", justifyContent: "space-between", marginBottom: 6 },
});
