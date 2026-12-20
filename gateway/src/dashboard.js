export function renderDashboardHTML(initialTab = 'chat') {
  const startChat = initialTab !== 'studio';
  return `<!DOCTYPE html>
<html lang="en" data-theme="obsidian">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#09090b">
<link rel="icon" type="image/png" href="https://thesentientproject.github.io/assets/favicon.png">
<link rel="apple-touch-icon" href="https://thesentientproject.github.io/assets/avatar-dark.png">
<link rel="manifest" href="/manifest.webmanifest">
<title>Sentient Gateway — Console &amp; Studio</title>
<style>
  /* ========== DESIGN TOKENS (Linear / Vercel / Raycast Technical Studio) ========== */
  :root, html[data-theme="obsidian"] {
    color-scheme: dark;
    --bg: #09090b;
    --sidebar: #0c0c0f;
    --panel: #111114;
    --card: #111114;
    --surface: #18181b;
    --surface-2: #141417;
    --surface-hover: #222226;
    --code-bg: #09090b;
    --topbar-bg: rgba(9, 9, 11, 0.86);
    --border: rgba(255, 255, 255, 0.08);
    --border-strong: rgba(255, 255, 255, 0.16);
    --text: #f4f4f5;
    --text-soft: #d4d4d8;
    --heading: #fafafa;
    --muted: #8a8a93;
    --accent: #f38020;
    --accent-hover: #ff943b;
    --accent-soft: rgba(243, 128, 32, 0.12);
    --accent-ink: #120902;
    --btn-primary-bg: #fafafa;
    --btn-primary-ink: #09090b;
    --btn-primary-hover: #e4e4e7;
    --user-bubble: #1c1c20;
    --user-ink: #fafafa;
    --ok: #34d399;
    --ok-soft: rgba(52, 211, 153, 0.12);
    --warn: #fbbf24;
    --warn-soft: rgba(251, 191, 36, 0.12);
    --bad: #f87171;
    --bad-soft: rgba(248, 113, 113, 0.12);
    --shadow: 0 1px 2px rgba(0, 0, 0, 0.35), 0 8px 24px rgba(0, 0, 0, 0.28);
  }
  html[data-theme="slate"] {
    color-scheme: dark;
    --bg: #0b1120;
    --sidebar: #0e1526;
    --panel: #11192c;
    --card: #11192c;
    --surface: #182238;
    --surface-2: #141c30;
    --surface-hover: #212e49;
    --code-bg: #080d18;
    --topbar-bg: rgba(11, 17, 32, 0.86);
    --border: rgba(226, 232, 240, 0.08);
    --border-strong: rgba(226, 232, 240, 0.16);
    --text: #f1f5f9;
    --text-soft: #cbd5e1;
    --heading: #f8fafc;
    --muted: #8492a6;
    --accent: #38bdf8;
    --accent-hover: #7dd3fc;
    --accent-soft: rgba(56, 189, 248, 0.12);
    --accent-ink: #04131c;
    --btn-primary-bg: #f1f5f9;
    --btn-primary-ink: #0b1120;
    --btn-primary-hover: #e2e8f0;
    --user-bubble: #1b253b;
    --user-ink: #f8fafc;
    --ok: #34d399;
    --ok-soft: rgba(52, 211, 153, 0.12);
    --warn: #fbbf24;
    --warn-soft: rgba(251, 191, 36, 0.12);
    --bad: #f87171;
    --bad-soft: rgba(248, 113, 113, 0.12);
    --shadow: 0 1px 2px rgba(0, 0, 0, 0.35), 0 8px 24px rgba(0, 0, 0, 0.3);
  }
  html[data-theme="warm"] {
    color-scheme: dark;
    --bg: #141312;
    --sidebar: #11100f;
    --panel: #1b1a18;
    --card: #1b1a18;
    --surface: #242220;
    --surface-2: #1f1e1c;
    --surface-hover: #2d2a27;
    --code-bg: #0c0c0b;
    --topbar-bg: rgba(20, 19, 18, 0.88);
    --border: rgba(255, 250, 240, 0.08);
    --border-strong: rgba(255, 250, 240, 0.16);
    --text: #f4f2ee;
    --text-soft: #cdc8bf;
    --heading: #faf9f6;
    --muted: #928c82;
    --accent: #d97757;
    --accent-hover: #e58868;
    --accent-soft: rgba(217, 119, 87, 0.14);
    --accent-ink: #120b08;
    --btn-primary-bg: #d97757;
    --btn-primary-ink: #120b08;
    --btn-primary-hover: #e58868;
    --user-bubble: #262421;
    --user-ink: #faf9f6;
    --ok: #34d399;
    --ok-soft: rgba(52, 211, 153, 0.12);
    --warn: #fbbf24;
    --warn-soft: rgba(251, 191, 36, 0.12);
    --bad: #f87171;
    --bad-soft: rgba(248, 113, 113, 0.12);
    --shadow: 0 1px 2px rgba(0, 0, 0, 0.35), 0 8px 24px rgba(0, 0, 0, 0.28);
  }
  html[data-theme="daylight"] {
    color-scheme: light;
    --bg: #fafafa;
    --sidebar: #f4f4f5;
    --panel: #ffffff;
    --card: #ffffff;
    --surface: #f4f4f5;
    --surface-2: #f8f8f9;
    --surface-hover: #e4e4e7;
    --code-bg: #18181b;
    --topbar-bg: rgba(250, 250, 250, 0.88);
    --border: rgba(24, 24, 27, 0.09);
    --border-strong: rgba(24, 24, 27, 0.18);
    --text: #18181b;
    --text-soft: #3f3f46;
    --heading: #09090b;
    --muted: #71717a;
    --accent: #c96442;
    --accent-hover: #b55434;
    --accent-soft: rgba(201, 100, 66, 0.1);
    --accent-ink: #ffffff;
    --btn-primary-bg: #18181b;
    --btn-primary-ink: #fafafa;
    --btn-primary-hover: #27272a;
    --user-bubble: #f4f4f5;
    --user-ink: #18181b;
    --ok: #15803d;
    --ok-soft: rgba(21, 128, 61, 0.1);
    --warn: #b45309;
    --warn-soft: rgba(180, 83, 9, 0.1);
    --bad: #dc2626;
    --bad-soft: rgba(220, 38, 38, 0.1);
    --shadow: 0 1px 2px rgba(24, 24, 27, 0.05), 0 6px 18px rgba(24, 24, 27, 0.05);
  }

  /* ========== RESET & BASE ========== */
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    height: 100%;
    margin: 0;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.5;
    font-size: 14px;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    -webkit-text-size-adjust: 100%;
  }
  code, pre, .mono { font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  ::selection { background: var(--accent); color: var(--accent-ink); }
  ::-webkit-scrollbar { width: 6px; height: 6px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 999px; }

  /* ========== SHELL ========== */
  .shell {
    display: flex;
    height: 100vh;
    height: 100dvh;
    overflow: hidden;
    padding-top: env(safe-area-inset-top);
    padding-left: env(safe-area-inset-left);
    padding-right: env(safe-area-inset-right);
  }
  .sidebar {
    width: 260px;
    background: var(--sidebar);
    border-right: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    transition: transform 0.2s ease, margin-left 0.2s ease;
    z-index: 40;
  }
  body.sb-collapsed .sidebar { margin-left: -260px; }
  .sb-backdrop { display: none; position: fixed; inset: 0; background: rgba(0, 0, 0, 0.56); z-index: 35; }
  .sb-backdrop.open { display: block; }
  .sb-head {
    height: 52px;
    padding: 0 12px 0 14px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .brand {
    font-weight: 600;
    font-size: 13.5px;
    letter-spacing: -0.015em;
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--heading);
  }
  .brand-mark {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    background: var(--surface);
    border: 1px solid var(--border-strong);
    color: var(--accent);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .sb-actions { display: flex; gap: 4px; align-items: center; }
  .sb-list { flex: 1; overflow-y: auto; padding: 8px; }
  .chat-item {
    padding: 7px 9px;
    border-radius: 7px;
    cursor: pointer;
    font-size: 12.5px;
    color: var(--muted);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-bottom: 2px;
    border: 1px solid transparent;
    transition: background 0.12s, color 0.12s;
  }
  .chat-item:hover { background: var(--surface); color: var(--text); }
  .chat-item.active { background: var(--surface); border-color: var(--border); color: var(--heading); font-weight: 500; }
  .chat-item span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chat-del {
    margin: 0;
    padding: 0 5px;
    height: 20px;
    border-radius: 4px;
    background: transparent;
    border: 0;
    color: var(--muted);
    font-size: 14px;
    line-height: 1;
    opacity: 0.65;
  }
  .chat-del:hover { opacity: 1; color: var(--bad); background: var(--bad-soft); }
  .sb-foot {
    padding: 10px;
    padding-bottom: max(10px, env(safe-area-inset-bottom));
    border-top: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .sb-quick { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .sb-link { display: block; text-decoration: none; }
  .sb-link:hover { text-decoration: none; }
  .sb-conn {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--muted);
    padding: 4px 2px 0;
  }
  .status-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
  .status-dot.ok { background: var(--ok); }
  .status-dot.warn { background: var(--warn); }
  .status-dot.bad { background: var(--bad); }

  /* ========== MAIN & TOPBAR ========== */
  .main { flex: 1; display: flex; flex-direction: column; min-width: 0; height: 100%; overflow: hidden; }
  .topbar {
    height: 52px;
    padding: 0 14px;
    border-bottom: 1px solid var(--border);
    background: var(--topbar-bg);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-shrink: 0;
  }
  .top-left, .top-right { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .segmented {
    display: inline-flex;
    padding: 2px;
    border-radius: 8px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    gap: 2px;
  }
  .tab-btn {
    margin: 0;
    padding: 4px 11px;
    border-radius: 6px;
    border: 0;
    background: transparent;
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: background 0.12s, color 0.12s;
  }
  .tab-btn:hover { color: var(--text); }
  .tab-btn.active { background: var(--surface-hover); color: var(--heading); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2); }
  .top-right select { width: auto; height: 30px; padding: 0 8px; font-size: 12px; background: var(--surface-2); border-radius: 7px; }
  .tok-input { width: 148px; height: 30px; padding: 0 9px; font-size: 12px; border-radius: 7px; }

  .ui-toast {
    display: none;
    position: fixed;
    bottom: 20px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 90;
    padding: 8px 14px;
    border-radius: 8px;
    font-size: 12.5px;
    font-weight: 500;
    background: var(--panel);
    border: 1px solid var(--border-strong);
    color: var(--heading);
    box-shadow: var(--shadow);
  }
  .ui-toast.show { display: block; }

  /* ========== CONTROLS & BUTTONS ========== */
  label { display: block; font-size: 12px; font-weight: 500; color: var(--muted); margin: 12px 0 5px; }
  label.check {
    margin: 0;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 400;
    color: var(--text-soft);
    padding: 5px 9px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    cursor: pointer;
    user-select: none;
  }
  label.check:hover { border-color: var(--border-strong); color: var(--text); }
  label.check input[type="checkbox"] { width: 13px; height: 13px; margin: 0; accent-color: var(--accent); }
  input, select, textarea {
    width: 100%;
    padding: 8px 10px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    font: inherit;
    font-size: 13px;
    transition: border-color 0.12s;
  }
  input:focus, select:focus, textarea:focus { border-color: var(--border-strong); outline: none; }
  textarea { min-height: 82px; resize: vertical; line-height: 1.5; }
  button {
    margin-top: 10px;
    height: 32px;
    padding: 0 12px;
    border-radius: 7px;
    border: 1px solid transparent;
    background: var(--btn-primary-bg);
    color: var(--btn-primary-ink);
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    white-space: nowrap;
    transition: background 0.12s, border-color 0.12s, color 0.12s;
  }
  button:hover { background: var(--btn-primary-hover); }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  button.sec {
    background: var(--surface);
    color: var(--text-soft);
    border-color: var(--border);
  }
  button.sec:hover { background: var(--surface-hover); color: var(--heading); border-color: var(--border-strong); }
  button.compact { margin: 0; height: 30px; padding: 0 10px; font-size: 12px; }
  .icon-btn {
    margin: 0;
    width: 30px;
    height: 30px;
    padding: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--muted);
    border: 1px solid transparent;
  }
  .icon-btn:hover { background: var(--surface); color: var(--heading); border-color: var(--border); }
  .icon-btn.bordered { border-color: var(--border); background: var(--surface-2); }
  .icon-btn.recording { color: var(--bad); border-color: var(--bad); background: var(--bad-soft); }
  .send-btn {
    margin: 0;
    height: 32px;
    padding: 0 13px;
    border-radius: 7px;
    background: var(--btn-primary-bg);
    color: var(--btn-primary-ink);
    font-weight: 600;
    font-size: 12.5px;
  }

  /* ========== CHAT VIEW ========== */
  .chat-view { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .ctrl-bar {
    padding: 7px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    align-items: center;
    flex-shrink: 0;
  }
  .ctrl-bar select { width: auto; max-width: 210px; height: 28px; padding: 0 8px; font-size: 12px; background: var(--surface-2); border-radius: 6px; flex-shrink: 0; }
  .pill-toggle {
    margin: 0;
    height: 28px;
    padding: 0 10px;
    font-size: 12px;
    font-weight: 500;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--muted);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .pill-toggle:hover { color: var(--text); border-color: var(--border-strong); background: var(--surface); }
  .pill-toggle.on { border-color: rgba(52, 211, 153, 0.35); background: var(--ok-soft); color: var(--ok); }
  .msgs {
    flex: 1;
    overflow-y: auto;
    padding: 20px 18px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .welcome-wrap {
    margin: auto;
    max-width: 640px;
    width: 100%;
    text-align: center;
    padding: 24px 8px;
  }
  .welcome-mark {
    width: 40px;
    height: 40px;
    margin: 0 auto 14px;
    border-radius: 10px;
    background: var(--panel);
    border: 1px solid var(--border-strong);
    color: var(--accent);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .welcome-title { margin: 0 0 6px; font-size: 22px; font-weight: 600; letter-spacing: -0.025em; color: var(--heading); }
  .welcome-sub { margin: 0 auto 22px; max-width: 460px; font-size: 13px; color: var(--muted); line-height: 1.55; }
  .welcome-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; text-align: left; }
  .welcome-chip {
    margin: 0;
    height: auto;
    padding: 12px 14px;
    border-radius: 9px;
    background: var(--panel);
    border: 1px solid var(--border);
    color: var(--text);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    white-space: normal;
  }
  .welcome-chip:hover { background: var(--surface); border-color: var(--border-strong); }
  .welcome-chip strong { font-size: 13px; font-weight: 500; color: var(--heading); }
  .welcome-chip span { font-size: 12px; font-weight: 400; color: var(--muted); }
  .welcome-hint { margin-top: 18px; font-size: 12px; color: var(--muted); }

  .msg-row { max-width: 780px; width: 100%; margin: 0 auto; display: flex; flex-direction: column; }
  .msg-row.user { align-items: flex-end; }
  .bubble { padding: 11px 14px; border-radius: 10px; font-size: 14px; max-width: 100%; word-break: break-word; line-height: 1.65; }
  .msg-row.user .bubble { background: var(--user-bubble); border: 1px solid var(--border); color: var(--user-ink); max-width: 82%; }
  .msg-row.assistant .bubble { background: transparent; padding: 2px 0; width: 100%; }
  .msg-meta { font-size: 11.5px; color: var(--muted); margin-top: 6px; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .msg-meta button { margin: 0; height: 22px; padding: 0 7px; font-size: 11px; background: var(--surface-2); color: var(--muted); border: 1px solid var(--border); border-radius: 5px; }
  .msg-meta button:hover { color: var(--text); background: var(--surface); }
  .think-box { background: var(--surface-2); border: 1px solid var(--border); border-radius: 7px; padding: 8px 11px; margin-bottom: 10px; font-size: 12.5px; color: var(--muted); }
  .code-wrap { position: relative; margin: 10px 0; }
  .code-actions { position: absolute; top: 7px; right: 7px; display: flex; gap: 4px; z-index: 2; }
  .code-copy { margin: 0; height: 24px; padding: 0 8px; font-size: 11px; background: var(--surface); color: var(--text-soft); border: 1px solid var(--border-strong); border-radius: 5px; }
  .bubble pre { background: var(--code-bg); color: #e4e4e7; border: 1px solid var(--border); border-radius: 8px; padding: 12px 14px; overflow-x: auto; font-size: 12.5px; margin: 0; line-height: 1.55; }
  .bubble code { font-size: 0.87em; background: var(--surface); border: 1px solid var(--border); padding: 1px 5px; border-radius: 4px; }
  .bubble pre code { background: none; border: 0; padding: 0; color: inherit; }

  .composer-wrap { padding: 10px 14px max(12px, env(safe-area-inset-bottom)); border-top: 1px solid var(--border); background: var(--bg); flex-shrink: 0; }
  .composer { max-width: 780px; margin: 0 auto; background: var(--panel); border: 1px solid var(--border-strong); border-radius: 10px; padding: 7px 9px; transition: border-color 0.12s; }
  .composer:focus-within { border-color: var(--accent); }
  .composer.drag { border-color: var(--accent); background: var(--accent-soft); }
  .att-strip { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 6px; }
  .att-chip { display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: 6px; background: var(--surface); border: 1px solid var(--border); font-size: 11.5px; color: var(--text-soft); }
  .att-chip img { width: 22px; height: 22px; object-fit: cover; border-radius: 4px; }
  .att-file { font-size: 10px; font-weight: 600; color: var(--muted); }
  .comp-row { display: flex; gap: 6px; align-items: center; }
  .comp-row textarea { height: 36px; min-height: 36px; max-height: 160px; border: 0; background: transparent; padding: 7px 6px; resize: none; flex: 1; font-size: 13.5px; line-height: 1.45; overflow-y: hidden; }

  /* ========== ARTIFACT DRAWER ========== */
  .art-drawer { display: none; position: fixed; top: 0; right: 0; bottom: 0; width: min(620px, 100vw); background: var(--panel); border-left: 1px solid var(--border-strong); z-index: 60; flex-direction: column; box-shadow: -12px 0 36px rgba(0, 0, 0, 0.45); }
  .art-drawer.open { display: flex; }
  .art-head { height: 52px; padding: 0 14px; border-bottom: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--sidebar); }
  .art-body { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .art-frame { flex: 1; width: 100%; border: 0; background: #fff; }
  .art-code { flex: 1; margin: 0; padding: 14px; overflow: auto; background: var(--code-bg); color: #e4e4e7; font-size: 12.5px; }

  /* ========== STUDIO VIEW (TABBED SECTIONS) ========== */
  .studio-view { flex: 1; display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
  .studio-header {
    padding: 16px 24px 0;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    flex-shrink: 0;
  }
  .studio-head-row {
    max-width: 1200px;
    margin: 0 auto 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .studio-title { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -0.02em; color: var(--heading); display: flex; align-items: center; gap: 8px; }
  .badge { font-size: 11px; font-weight: 500; padding: 2px 8px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); border: 1px solid var(--border); }
  .studio-sub { margin: 2px 0 0; font-size: 12.5px; color: var(--muted); }
  .studio-nav {
    max-width: 1200px;
    margin: 0 auto;
    display: flex;
    gap: 4px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .studio-nav::-webkit-scrollbar { display: none; }
  .studio-nav-btn {
    margin: 0;
    height: 36px;
    padding: 0 12px;
    border-radius: 0;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--muted);
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
  }
  .studio-nav-btn:hover { background: transparent; color: var(--text); }
  .studio-nav-btn.active { color: var(--heading); border-bottom-color: var(--accent); }

  .studio-scroll { flex: 1; overflow-y: auto; padding: 20px 24px max(28px, env(safe-area-inset-bottom)); }
  .studio-inner { max-width: 1200px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
  .studio-sec { display: none; flex-direction: column; gap: 16px; }
  .studio-sec.active { display: flex; }

  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); gap: 16px; }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 18px;
    min-width: 0;
  }
  .card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
  .card h2 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -0.01em; color: var(--heading); }
  .card .sub { color: var(--muted); font-size: 12.5px; margin: 0 0 10px; line-height: 1.45; }
  .sub { color: var(--muted); font-size: 12.5px; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .row-tight { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .flag-grid { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .flex-1 { flex: 1; min-width: 140px; }
  .flex-2 { flex: 2; min-width: 220px; }
  .mt-0 { margin-top: 0 !important; }
  .mt-2 { margin-top: 8px; }
  .mt-3 { margin-top: 12px; }
  .mb-0 { margin-bottom: 0 !important; }
  .hidden { display: none; }
  .conn-card { padding: 14px 18px; }
  .conn-row { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; }

  pre {
    background: var(--code-bg);
    color: #e4e4e7;
    border: 1px solid var(--border);
    border-radius: 7px;
    padding: 11px 12px;
    overflow: auto;
    font-size: 12px;
    line-height: 1.5;
    max-height: 290px;
    white-space: pre-wrap;
    word-break: break-word;
    margin: 10px 0 0;
  }
  .table-wrap { overflow-x: auto; margin-top: 6px; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-weight: 500; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.04em; }
  tbody tr:hover { background: var(--surface-2); }
  .dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 6px; }
  .ok { background: var(--ok); } .bad { background: var(--bad); }
  img.preview { max-width: 100%; border-radius: 8px; margin-top: 10px; border: 1px solid var(--border); }

  /* ========== RESPONSIVE ========== */
  @media (max-width: 960px) {
    body.sb-collapsed .sidebar { margin-left: 0; }
    .sidebar { position: fixed; top: 0; bottom: 0; left: 0; width: min(84vw, 290px); transform: translateX(-100%); }
    .sidebar.open { transform: translateX(0); box-shadow: 12px 0 36px rgba(0, 0, 0, 0.55); }
    .studio-header { padding: 12px 14px 0; }
    .studio-scroll { padding: 14px; }
  }
  @media (max-width: 640px) {
    .ctrl-bar { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding: 6px 10px; }
    .ctrl-bar::-webkit-scrollbar { display: none; }
    .welcome-grid { grid-template-columns: 1fr; }
    .hide-xs { display: none !important; }
    .topbar { padding: 0 10px; gap: 6px; }
    .top-left, .top-right { gap: 6px; }
    .tok-input, .tok-btn { display: none !important; }
    .top-right select { max-width: 112px; }
    input, textarea, select { font-size: 16px; }
    .tab-btn { padding: 4px 9px; font-size: 12px; }
    .msg-row.user .bubble { max-width: 94%; }
    .icon-btn { flex-shrink: 0; }
  }
  @media (max-height: 520px) {
    .topbar { height: 44px; }
    .msgs { padding: 10px 12px; gap: 10px; }
    .composer-wrap { padding: 6px 10px max(6px, env(safe-area-inset-bottom)); }
  }
</style>
</head>
<body>
<div id="sbBackdrop" class="sb-backdrop" onclick="closeSidebar()"></div>
<div class="shell">
  <aside id="sidebar" class="sidebar">
    <div class="sb-head">
      <div class="brand">
        <span class="brand-mark">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>
        </span>
        Sentient
      </div>
      <div class="sb-actions">
        <button class="icon-btn bordered" title="New chat" onclick="newChat()">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
        </button>
        <button class="icon-btn" title="Close sidebar" onclick="closeSidebar()">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      </div>
    </div>
    <div id="sbChats" class="sb-list"></div>
    <div class="sb-foot">
      <div class="sb-quick">
        <button class="sec compact" onclick="quickPrompt('Fetch and summarize https://news.ycombinator.com', true)">Summarize</button>
        <button class="sec compact" onclick="switchTab('studio');switchStudioSection('advanced');$('pubChNum')?.focus()">Publish</button>
      </div>
      <a class="sb-link" href="https://sentient-web.pages.dev" target="_blank" rel="noopener noreferrer">
        <button class="sec compact" style="width:100%">Open Web Workspace</button>
      </a>
      <div id="sbConn" class="sb-conn"><span class="status-dot warn"></span>Checking token...</div>
    </div>
  </aside>

  <div class="main">
    <header class="topbar">
      <div class="top-left">
        <button class="icon-btn bordered" title="Toggle sidebar" onclick="toggleSidebar()">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
        </button>
        <div class="segmented">
          <button id="tabChat" class="tab-btn ${startChat ? 'active' : ''}" onclick="switchTab('chat')">Chat</button>
          <button id="tabStudio" class="tab-btn ${startChat ? '' : 'active'}" onclick="switchTab('studio')">Studio</button>
        </div>
      </div>
      <div class="top-right">
        <select id="themeSel" title="Theme" onchange="setTheme(this.value)">
          <option value="obsidian">Obsidian</option>
          <option value="slate">Slate</option>
          <option value="warm">Warm</option>
          <option value="daylight">Daylight</option>
        </select>
        <input id="quickTok" class="tok-input" type="password" placeholder="Token..." onchange="$('token').value=this.value;saveToken()">
        <button class="sec compact tok-btn" onclick="$('token').value=$('quickTok').value||$('token').value;saveToken()">Connect</button>
      </div>
    </header>

    <div id="uiToast" class="ui-toast"></div>

    <!-- ==================== CHAT VIEW ==================== -->
    <section id="chatView" class="chat-view" style="${startChat ? '' : 'display:none'}">
      <div class="ctrl-bar">
        <select id="chatModel" title="Model"><option value="auto">auto (Smart Router)</option></select>
        <select id="chatPersona" title="Persona"><option value="kawaii">Kawaii Jarvis</option><option value="off">Neutral</option></select>
        <select id="chatSkill" title="Skill"><option value="auto">Auto Skill</option></select>
        <button id="btnAgentic" class="pill-toggle on" onclick="toggleAgentic()">Agent Tools: ON</button>
        <button id="btnResearch" class="pill-toggle" onclick="toggleResearchMode()">Deep Research</button>
        <button class="pill-toggle" onclick="genChatImage()">Image</button>
      </div>
      <div id="chatMsgs" class="msgs"></div>
      <div class="composer-wrap">
        <div id="composerBox" class="composer">
          <div id="attStrip" class="att-strip"></div>
          <div class="comp-row">
            <input id="filePick" type="file" multiple accept="image/*,.txt,.md,.js,.ts,.py,.json,.html,.css,.csv,.log" class="hidden" onchange="handleFiles(this.files)">
            <button class="icon-btn" title="Attach image or file" onclick="$('filePick').click()">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
            </button>
            <button id="micBtn" class="icon-btn" title="Voice input" onclick="toggleMic()">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>
            </button>
            <textarea id="chatInput" rows="1" placeholder="Message Sentient Gateway..." oninput="this.style.height='36px';this.style.height=Math.min(this.scrollHeight,160)+'px';this.style.overflowY=this.scrollHeight>160?'auto':'hidden';" onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();sendChat();}"></textarea>
            <button id="stopBtn" class="icon-btn bordered" style="display:none" title="Stop" onclick="stopChat()">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>
            </button>
            <button id="sendBtn" class="send-btn" onclick="sendChat()">Send</button>
          </div>
        </div>
      </div>
    </section>

    <!-- ==================== STUDIO VIEW ==================== -->
    <section id="studioView" class="studio-view" style="${startChat ? 'display:none' : ''}">
      <div class="studio-header">
        <div class="studio-head-row">
          <div>
            <h1 class="studio-title">Gateway Studio <span class="badge">Cloudflare Edge</span></h1>
            <p class="studio-sub">Control plane for routing, provider keys, quotas, automation, and live telemetry.</p>
          </div>
          <div class="row-tight">
            <button class="sec compact" onclick="refreshAll()">Refresh</button>
            <button class="sec compact" onclick="triggerSync()">Sync Catalog</button>
          </div>
        </div>
        <nav class="studio-nav" aria-label="Studio sections">
          <button class="studio-nav-btn active" data-sec="overview" onclick="switchStudioSection('overview')">Overview</button>
          <button class="studio-nav-btn" data-sec="playground" onclick="switchStudioSection('playground')">Playground</button>
          <button class="studio-nav-btn" data-sec="routing" onclick="switchStudioSection('routing')">Access &amp; Routing</button>
          <button class="studio-nav-btn" data-sec="automation" onclick="switchStudioSection('automation')">Automation</button>
          <button class="studio-nav-btn" data-sec="advanced" onclick="switchStudioSection('advanced')">Advanced</button>
        </nav>
      </div>

      <div class="studio-scroll">
        <div class="studio-inner">
          <!-- Always-accessible connection bar -->
          <div class="card conn-card">
            <div class="conn-row">
              <div class="flex-2">
                <label class="mt-0" for="token">Gateway Bearer Token</label>
                <input id="token" type="password" placeholder="Paste GATEWAY_TOKEN (stored locally in browser)">
              </div>
              <div class="row-tight">
                <button class="compact" onclick="saveToken()">Connect</button>
                <button class="sec compact" onclick="refreshAll()">Refresh Status</button>
              </div>
            </div>
            <div id="connMsg" class="sub mt-2 mb-0"></div>
          </div>

          <!-- SECTION 1: OVERVIEW -->
          <div class="studio-sec active" data-sec="overview">
            <div class="card">
              <h2>Live Provider &amp; Binding Health</h2>
              <div id="bindingsInfo" class="sub">Connect with your Gateway Token to load live status.</div>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Provider</th><th>Active / Total Keys</th><th>KV Keys</th><th>OK / Fail</th><th>Last Status</th></tr></thead>
                  <tbody id="statusRows"></tbody>
                </table>
              </div>
            </div>

            <div class="card">
              <div class="card-head">
                <h2>Usage Analytics &amp; Health</h2>
                <div class="row-tight">
                  <button class="sec compact" onclick="refreshAnalytics()">Refresh</button>
                  <button class="sec compact" onclick="checkAlerts()">Check Alerts</button>
                </div>
              </div>
              <div id="analyticsInfo" class="sub">Loading analytics...</div>
              <div id="providerHealth" class="mt-2"></div>
              <div id="exhaustionAlerts" class="mt-2"></div>
            </div>

            <div class="card">
              <h2>Recent Requests (Audit Log)</h2>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Time</th><th>Group</th><th>Provider / Model</th><th>Latency</th><th>Flags</th><th>Status</th></tr></thead>
                  <tbody id="auditRows"></tbody>
                </table>
              </div>
            </div>

            <div class="card">
              <h2>Telemetry, Debug Logs &amp; Sync</h2>
              <div id="telemetryInfo" class="sub">No telemetry loaded yet.</div>
              <div id="leaderboard" class="sub"></div>
              <div class="row mt-2">
                <select id="dbgLevel" style="width:auto" onchange="loadDebugLogsUI()"><option value="all">All Levels</option><option value="error">Errors</option><option value="warn">Warnings</option><option value="info">Info</option></select>
                <select id="dbgSource" style="width:auto" onchange="loadDebugLogsUI()"><option value="all">All Sources</option><option value="edge">Edge</option><option value="render">Render</option><option value="cron">Cron</option><option value="telegram">Telegram</option><option value="sync">Sync</option><option value="watchdog">Watchdog</option></select>
                <button class="compact" onclick="syncAllStackUI()">Sync Full Stack</button>
                <button class="sec compact" onclick="runWatchdogUI()">Watchdog Heal</button>
                <button class="sec compact" onclick="reviveSubsystemsUI('all')">Revive</button>
                <button class="sec compact" onclick="rollbackWatchdogUI()">Rollback</button>
                <button class="sec compact" onclick="loadDebugLogsUI()">Refresh Logs</button>
                <button class="sec compact" onclick="flushLogsUI()">Flush</button>
              </div>
              <div id="watchdogInfo" class="sub mt-2">Watchdog heartbeats waiting for connection...</div>
              <pre id="dbgLogsOut">Connect to stream merged Edge + Render + Cron + Telegram logs.</pre>
            </div>
          </div>

          <!-- SECTION 2: PLAYGROUND -->
          <div class="studio-sec" data-sec="playground">
            <div class="grid">
              <div class="card">
                <h2>Playground (Chat &amp; Images)</h2>
                <p class="sub">Test smart routing groups or image generation directly against this Worker.</p>
                <label>Group</label>
                <select id="group">
                  <option value="auto" selected>auto — Smart Auto-Router</option>
                  <option value="assistant">assistant — General Assistant</option>
                  <option value="agent">agent — Agent + Tools</option>
                  <option value="coding">coding — Coding Agents</option>
                  <option value="text">text — Fast Text</option>
                  <option value="pics">pics — Image Generation</option>
                </select>
                <label>Prompt</label>
                <textarea id="prompt">Write a 3-line TypeScript binary search function.</textarea>
                <button onclick="runTest()">Send Request</button>
                <div id="testMeta" class="sub mt-2"></div>
                <pre id="testOut">Ready.</pre>
                <img id="picOut" class="preview hidden" alt="Generated output">
              </div>

              <div class="card">
                <h2>IDE &amp; MCP Config Snippets</h2>
                <p class="sub">Generate ready-to-paste client configs bound to this server URL.</p>
                <div class="row-tight">
                  <button class="sec compact" onclick="showCfg('opencode')">OpenCode</button>
                  <button class="sec compact" onclick="showCfg('claude')">Claude Code</button>
                  <button class="sec compact" onclick="showCfg('continue')">Continue</button>
                  <button class="sec compact" onclick="showCfg('mcp')">Remote MCP</button>
                </div>
                <pre id="cfgOut">Click a preset above to generate config.</pre>
              </div>
            </div>

            <div class="card">
              <div class="card-head">
                <h2>Coding Agents Setup</h2>
                <button class="sec compact" onclick="loadAgentConfigsUI()">Load Snippets</button>
              </div>
              <p class="sub">Synced from <code>/v1/sync/clients</code> for OpenCode, Claude Code, Codex, Cursor/Cline, and Aider.</p>
              <pre id="agentConfigsOut">Click "Load Snippets" after connecting your token.</pre>
            </div>
          </div>

          <!-- SECTION 3: ACCESS & ROUTING -->
          <div class="studio-sec" data-sec="routing">
            <div class="grid">
              <div class="card">
                <h2>Provider Keys (KV)</h2>
                <p class="sub">Stored in Cloudflare KV alongside Worker secrets. One key per line (empty clears override).</p>
                <label>Provider</label>
                <select id="kvProv">
                  <option value="groq">groq</option>
                  <option value="gemini">gemini</option>
                  <option value="openrouter">openrouter</option>
                  <option value="nvidia">nvidia</option>
                  <option value="mistral">mistral</option>
                  <option value="github">github</option>
                  <option value="cohere">cohere</option>
                  <option value="xkiro">xkiro</option>
                  <option value="freemodel">freemodel</option>
                  <option value="opencode">opencode</option>
                  <option value="kilo">kilo</option>
                  <option value="pollinations">pollinations</option>
                  <option value="ovh">ovh</option>
                  <option value="anyapi">anyapi</option>
                </select>
                <label>API Keys (one per line)</label>
                <textarea id="kvKeys" placeholder="Paste provider API keys..."></textarea>
                <button onclick="saveKVKeys()">Save to KV</button>
                <pre id="kvOut">No changes yet.</pre>
              </div>

              <div class="card">
                <h2>Virtual Client Keys</h2>
                <p class="sub">Issue scoped, rate-limited tokens without sharing your master token.</p>
                <label>Label</label>
                <input id="vtLabel" placeholder="e.g. OpenCode Laptop">
                <label>Allowed Groups (comma-separated, blank = all)</label>
                <input id="vtGroups" placeholder="coding,agent,assistant,text">
                <label>RPM Limit</label>
                <input id="vtRpm" type="number" value="60">
                <button onclick="createVToken()">Create Virtual Key</button>
                <pre id="vtOut">No token created in this session.</pre>
                <div id="vtList" class="sub mt-2"></div>
              </div>
            </div>

            <div class="card">
              <h2>Server Manager &amp; Control Plane</h2>
              <p class="sub">Routing strategy, runtime flags, enabled endpoints, and instant recovery actions.</p>
              <div class="grid">
                <div>
                  <label class="mt-0">Routing Mode</label>
                  <select id="mgrRoutingMode">
                    <option value="adaptive">adaptive — Balanced EWMA Latency + Success</option>
                    <option value="fastest">fastest — Lowest Latency First</option>
                    <option value="resilient">resilient — Highest Success Rate First</option>
                    <option value="quality">quality — Curated Frontier Order</option>
                  </select>
                  <div class="row mt-2">
                    <div class="flex-1">
                      <label class="mt-0">Default Persona</label>
                      <select id="mgrPersona"><option value="kawaii">kawaii</option><option value="off">neutral</option></select>
                    </div>
                    <div class="flex-1">
                      <label class="mt-0">Auto-Skills</label>
                      <select id="mgrAutoSkills"><option value="true">ON</option><option value="false">OFF</option></select>
                    </div>
                  </div>
                  <label>Disabled Providers (comma-separated)</label>
                  <input id="mgrDisabledProv" placeholder="none">
                  <label>Priority Boost (comma-separated)</label>
                  <input id="mgrPriorityProv" placeholder="auto">
                </div>
                <div>
                  <div class="row">
                    <div class="flex-1"><label class="mt-0">Global RPM (0=∞)</label><input id="mgrGlobalRpm" type="number" value="0"></div>
                    <div class="flex-1"><label class="mt-0">Timeout (ms)</label><input id="mgrTimeoutMs" type="number" value="60000"></div>
                    <div class="flex-1"><label class="mt-0">Max Candidates</label><input id="mgrMaxCands" type="number" value="12"></div>
                  </div>
                  <label>Runtime Flags</label>
                  <div class="flag-grid">
                    <label class="check"><input id="mgrMaint" type="checkbox"> Maintenance</label>
                    <label class="check"><input id="mgrForceAuto" type="checkbox"> Force Auto</label>
                    <label class="check"><input id="mgrEdgeCache" type="checkbox" checked> Edge Cache</label>
                    <label class="check"><input id="mgrSemCache" type="checkbox" checked> Semantic Cache</label>
                    <label class="check"><input id="mgrRedact" type="checkbox" checked> Secret Redact</label>
                    <label class="check"><input id="mgrVerified" type="checkbox" checked> Verified Tools</label>
                    <label class="check"><input id="mgrLowReason" type="checkbox" checked> Fast Thinking</label>
                    <label class="check"><input id="mgrAutoSwap" type="checkbox" checked> Auto-Swap</label>
                    <label class="check"><input id="mgrWarmBaton" type="checkbox" checked> Warm-Baton</label>
                    <label class="check"><input id="mgrAdaptiveRunway" type="checkbox" checked> Adaptive Runway</label>
                    <label class="check"><input id="mgrStreamShield" type="checkbox" checked> Stream Shield</label>
                  </div>
                  <label>Enabled Endpoints</label>
                  <div class="flag-grid">
                    <label class="check"><input id="ep_chat" type="checkbox" checked> chat</label>
                    <label class="check"><input id="ep_anthropic" type="checkbox" checked> anthropic</label>
                    <label class="check"><input id="ep_responses" type="checkbox" checked> responses</label>
                    <label class="check"><input id="ep_agent" type="checkbox" checked> agent</label>
                    <label class="check"><input id="ep_pipelines" type="checkbox" checked> pipelines</label>
                    <label class="check"><input id="ep_mcp" type="checkbox" checked> mcp</label>
                    <label class="check"><input id="ep_pics" type="checkbox" checked> pics</label>
                    <label class="check"><input id="ep_videos" type="checkbox" checked> videos</label>
                  </div>
                </div>
              </div>
              <div class="row mt-3">
                <button class="compact" onclick="saveManagerUI()">Apply Policy</button>
                <button class="sec compact" onclick="mgrAction('clear_cooldowns')">Clear Cooldowns</button>
                <button class="sec compact" onclick="mgrAction('clear_dead_models')">Reset Dead Models</button>
                <button class="sec compact" onclick="mgrAction('clear_sticky_sessions')">Clear Sticky Pins</button>
                <button class="sec compact" onclick="mgrAction('flush_cache')">Flush Cache</button>
                <button class="sec compact" onclick="mgrAction('reset_telemetry')">Reset Telemetry</button>
              </div>
              <pre id="mgrOut">Manager synced.</pre>
            </div>

            <div class="card">
              <h2>Quota Manager &amp; Saver</h2>
              <div id="quotaInfo" class="sub">Loading quota state...</div>
              <div class="row">
                <button class="compact" onclick="toggleQuotaSaver(true)">Enable Saver</button>
                <button class="sec compact" onclick="toggleQuotaSaver(false)">Disable Saver</button>
                <button class="sec compact" onclick="runCanaryHealerUI()">Run Canary Healer</button>
                <button class="sec compact" onclick="recommendCodingModelUI()">Check Runway</button>
              </div>
              <pre id="quotaCanaryOut" class="hidden"></pre>
            </div>
          </div>

          <!-- SECTION 4: AUTOMATION -->
          <div class="studio-sec" data-sec="automation">
            <div class="grid">
              <div class="card">
                <h2>Cloud Skills Registry</h2>
                <p class="sub">Invoke via <code>skill:&lt;id&gt;</code>, MCP prompts, or <code>/v1/agent/run</code>.</p>
                <label>Skill ID</label>
                <input id="skId" placeholder="e.g. nextjs-expert">
                <label>Preferred Group</label>
                <select id="skGroup"><option value="coding">coding</option><option value="agent">agent</option><option value="assistant">assistant</option></select>
                <label>System Instructions</label>
                <textarea id="skPrompt" placeholder="You are an expert in..."></textarea>
                <button onclick="saveSkillUI()">Save Skill</button>
                <div id="skList" class="sub mt-2"></div>
              </div>

              <div class="card">
                <h2>Remote MCP Server Hub</h2>
                <p class="sub">Register public <code>https://</code> MCP servers for agent tool execution.</p>
                <label>MCP Server ID</label>
                <input id="mcpId" placeholder="e.g. docs-mcp">
                <label>Remote MCP URL</label>
                <input id="mcpUrl" placeholder="https://example.com/mcp">
                <label>Optional Bearer Token</label>
                <input id="mcpTok" type="password" placeholder="Optional">
                <button onclick="saveMcpUI()">Register MCP</button>
                <div id="mcpList" class="sub mt-2"></div>
              </div>
            </div>

            <div class="grid">
              <div class="card">
                <h2>Smart Pipeline Runner</h2>
                <p class="sub">Run multi-stage pipelines (parallel branches, skill chaining, JSON, agents).</p>
                <label>Pipeline</label>
                <select id="pipeSelect"></select>
                <label>Input Prompt</label>
                <textarea id="pipeInput" placeholder="Enter code, feature idea, or problem..."></textarea>
                <button onclick="runPipelineUI()">Run Pipeline</button>
                <div id="pipeMeta" class="sub mt-2"></div>
                <pre id="pipeOut">Ready.</pre>
              </div>

              <div class="card">
                <h2>Custom Pipelines</h2>
                <p class="sub">Supports <code>llm</code>, <code>parallel</code>, <code>json</code>, and <code>agent</code> stages.</p>
                <label>Pipeline ID</label>
                <input id="pipeNewId" placeholder="e.g. pr-release-check">
                <label>Pipeline Name</label>
                <input id="pipeNewName" placeholder="PR Release Readiness">
                <label>Steps JSON</label>
                <textarea id="pipeNewSteps">[{"id":"s1","type":"llm","group":"coding","skill":"code-review","promptTemplate":"Summarize risks in:\n{{input}}"},{"id":"s2","type":"json","group":"agent","promptTemplate":"Output JSON {ready:boolean,notes:string} from:\n{{prev}}"}]</textarea>
                <button onclick="savePipelineUI()">Save Pipeline</button>
                <div id="pipeList" class="sub mt-2"></div>
              </div>
            </div>

            <div class="card">
              <h2>Render Companion &amp; Cron Scheduler</h2>
              <div id="renderInfo" class="sub">Connect to inspect Render companion status.</div>
              <label>Render Service URL (optional override)</label>
              <input id="rbUrl" placeholder="https://ai-gateway-render.onrender.com">
              <div class="flag-grid mt-2">
                <label class="check"><input id="rbKeepWarm" type="checkbox" checked> Keep-Warm (10m)</label>
                <label class="check"><input id="rbOffPipe" type="checkbox" checked> Offload Pipelines</label>
                <label class="check"><input id="rbOffAgent" type="checkbox" checked> Offload Deep Agents</label>
              </div>
              <div class="row mt-2">
                <button class="compact" onclick="saveRenderBridgeUI()">Save Bridge</button>
                <button class="sec compact" onclick="pingRenderUI()">Ping /health</button>
                <button class="sec compact" onclick="probeRenderUI()">Run Provider Probe</button>
              </div>
              <label>Add Recurring Cron Job</label>
              <div class="row">
                <input id="scId" class="flex-1" placeholder="job-id">
                <select id="scType" class="flex-1"><option value="novel_publish_prep">novel_publish_prep</option><option value="probe_all">probe_all</option><option value="pipeline">pipeline</option><option value="agent">agent</option><option value="evolve_cycle">evolve_cycle</option></select>
                <input id="scDaily" class="flex-1" placeholder="UTC HH:MM">
              </div>
              <input id="scInput" class="mt-2" placeholder="Prompt or chapter notes...">
              <button class="sec compact" style="margin-top:8px" onclick="saveScheduleUI()">Save Schedule</button>
              <div id="scList" class="sub mt-2"></div>
            </div>
          </div>

          <!-- SECTION 5: ADVANCED -->
          <div class="studio-sec" data-sec="advanced">
            <div class="card">
              <h2>Alerts &amp; Telegram Bot</h2>
              <p class="sub">Configure webhook notifications (Discord/Slack) and the 2-way Telegram bot webhook.</p>
              <div class="grid">
                <div>
                  <label class="mt-0">Webhook URL</label>
                  <input id="alWebhook" placeholder="https://discord.com/api/webhooks/...">
                </div>
                <div>
                  <label class="mt-0">Telegram Bot Token</label>
                  <input id="alTgTok" type="password" placeholder="123456:ABC...">
                  <label>Telegram Chat ID</label>
                  <input id="alTgChat" placeholder="e.g. 123456789">
                </div>
              </div>
              <div class="row mt-2">
                <button class="compact" onclick="saveAlerts()">Save Alerts</button>
                <button class="sec compact" onclick="testAlert()">Send Test</button>
                <button class="sec compact" onclick="activateTelegramBotUI()">Activate Telegram Webhook</button>
              </div>
              <pre id="alOut">Alerts not configured.</pre>
            </div>

            <div class="card">
              <h2>Evolution &amp; Feature Synthesizer</h2>
              <p class="sub">Promote/quarantine models from telemetry, stage synthesized Skills/Pipelines, or inspect client sync.</p>
              <div id="evoSummary" class="sub">Connect to inspect evolution state.</div>
              <div class="row">
                <input id="evoGoal" class="flex-2" placeholder="Describe a skill or pipeline to synthesize...">
                <select id="evoKind" class="flex-1"><option value="auto">auto</option><option value="skill">skill</option><option value="pipeline">pipeline</option></select>
              </div>
              <div class="row mt-2">
                <button class="compact" onclick="synthesizeUI()">Synthesize</button>
                <button class="sec compact" onclick="runEvoCycleUI()">Run Cycle</button>
                <button class="sec compact" onclick="rollbackEvoUI()">Rollback</button>
                <button class="sec compact" onclick="viewClientSyncUI()">View Client Sync</button>
              </div>
              <div id="evoStaging" class="sub mt-2"></div>
              <pre id="evoOut">Ready.</pre>
            </div>

            <div class="card">
              <h2>Novel Publish-Prep Pack</h2>
              <p class="sub">Format chapters for Royal Road, ScribbleHub, and Inkstone (stored in <code>publishprep:v1</code>).</p>
              <div class="row">
                <input id="pubChNum" type="number" placeholder="Ch #" style="width:92px">
                <input id="pubTitle" class="flex-1" placeholder="Chapter title">
              </div>
              <label>Chapter Content / Draft</label>
              <textarea id="pubContent" placeholder="Paste chapter text here..."></textarea>
              <div class="row mt-2">
                <button class="compact" onclick="genPublishPackUI()">Generate Pack</button>
                <button class="sec compact" onclick="copyPackField('royalRoadHtml')">Copy Royal Road HTML</button>
                <button class="sec compact" onclick="copyPackField('announcementPost')">Copy Teaser</button>
              </div>
              <pre id="pubOut">No publish packs generated yet.</pre>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</div>

<script>
const $ = id => document.getElementById(id);
$('token').value = localStorage.getItem('gw_token') || '';

function headers() {
  const t = $('token').value.trim();
  return { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) };
}

function saveToken() {
  const tok = $('token').value.trim();
  localStorage.setItem('gw_token', tok);
  if ($('quickTok')) $('quickTok').value = tok;
  if ($('sbConn')) $('sbConn').innerHTML = tok ? '<span class="status-dot ok"></span>Connected' : '<span class="status-dot warn"></span>Token required';
  if (tok) {
    loadChatDropdowns();
    refreshAll();
    showToast('Connected to Sentient Gateway');
  } else {
    showToast('Cleared token');
  }
}

async function refreshAll() {
  try {
    const r = await fetch('/v1/status', { headers: headers() });
    const j = await r.json();
    if (!r.ok) {
      $('connMsg').textContent = 'Auth error: ' + (j.error?.message || r.status);
      return;
    }
    $('connMsg').textContent = 'Connected at ' + j.now;
    $('bindingsInfo').textContent =
      'Workers AI: ' + (j.bindings?.workersAI ? 'ACTIVE' : 'OFF') +
      ' | KV Persistence: ' + (j.bindings?.kvState ? 'ACTIVE' : 'OFF') +
      ' | Last Auto-Update: ' + (j.autoUpdate?.syncedAt || 'pending') +
      ' | Sources: ' + ((j.autoUpdate?.sources || []).join(', ') || 'none') +
      ' | Auto-Discovered — Coding: ' + (j.autoUpdate?.groupDiscoveryCounts?.coding || 0) +
      ', Agent: ' + (j.autoUpdate?.groupDiscoveryCounts?.agent || 0) +
      ', Assistant: ' + (j.autoUpdate?.groupDiscoveryCounts?.assistant || 0) +
      ', Text: ' + (j.autoUpdate?.groupDiscoveryCounts?.text || 0) +
      ' | Pruned: ' + ((j.autoUpdate?.changes?.pruned || []).length + (j.autoUpdate?.deadModels || []).length);

    const q = j.quota || {};
    $('quotaInfo').textContent =
      'Quota Saver: ' + (q.config?.enabled ? 'ACTIVE' : 'OFF') +
      ' | Day: ' + (q.day || '-') +
      ' | Workers AI Neurons: ' + (q.workersAiNeuronsToday || 0) + ' / ' + (q.workersAiSoftCap || 8500) +
      (q.workersAiReserveActive ? ' (RESERVE MODE)' : '') +
      ' | Compacted Requests: ' + (q.compactedRequests || 0) +
      ' | Saved Est. Tokens: ' + (q.savedTokensEst || 0);

    const t = j.telemetry || {};
    $('telemetryInfo').textContent =
      'Requests: ' + (t.totalRequests || 0) + ' (OK: ' + (t.ok || 0) + ', Fail: ' + (t.fail || 0) + ')' +
      ' | Edge Cache Hits: ' + (t.cacheHits || 0) +
      ' | Sticky Sessions: ' + (j.activeStickySessions || 0) +
      ' | Tokens: ' + ((t.promptTokens || 0) + (t.completionTokens || 0));
    const lb = (j.modelLeaderboard || []).slice(0, 6).map(m =>
      m.target + ' (' + m.ewmaLatencyMs + 'ms, ' + Math.round(m.ewmaSuccess * 100) + '% ok)'
    ).join(' · ');
    $('leaderboard').textContent = lb ? ('Fastest EWMA Models: ' + lb) : 'Fastest EWMA Models: collecting samples...';

    const rows = Object.entries(j.providers || {}).map(([id, p]) => {
      const healthy = p.availableKeys > 0;
      const statusTxt = p.lastStatus ? ('HTTP ' + p.lastStatus + (p.lastLatencyMs ? ' (' + p.lastLatencyMs + 'ms)' : '')) : (p.cooldowns?.length ? p.cooldowns[0].reason : 'Idle');
      return '<tr><td><span class="dot ' + (healthy ? 'ok' : 'bad') + '"></span>' + p.label + ' <small style="color:var(--muted)">(' + id + ')</small></td>' +
        '<td>' + p.availableKeys + ' / ' + p.totalKeys + ' (' + (p.liveCatalogModels || 0) + ' live)</td>' +
        '<td>' + (p.kvKeysCount || 0) + '</td>' +
        '<td>' + p.ok + ' / ' + p.fail + '</td>' +
        '<td>' + statusTxt + '</td></tr>';
    }).join('');
    $('statusRows').innerHTML = rows;

    const kvSel = $('kvProv');
    if (kvSel && j.providers) {
      const blocked = new Set(['puter', 'sail', 'blockrun']);
      const curKv = kvSel.value;
      const opts = Object.entries(j.providers)
        .filter(([id, p]) => !blocked.has(id) && !p.binding)
        .map(([id, p]) => '<option value="' + id + '">' + id + ' (' + (p.label || id) + ')</option>')
        .join('');
      if (opts) {
        kvSel.innerHTML = opts;
        if (curKv && j.providers[curKv] && !blocked.has(curKv)) kvSel.value = curKv;
      }
    }

    const aRows = (j.recentLogs || []).map(l => {
      const flags = [l.sticky ? 'sticky' : '', l.redacted ? ('redacted:' + l.redacted) : ''].filter(Boolean).join(', ') || '-';
      return '<tr><td>' + (l.ts || '').slice(11, 19) + '</td><td>' + l.group + '</td><td>' + l.provider + ' / ' + l.model + '</td><td>' + (l.latencyMs ?? '-') + 'ms</td><td>' + flags + '</td><td>' + l.status + '</td></tr>';
    }).join('');
    $('auditRows').innerHTML = aRows || '<tr><td colspan="6" style="color:var(--muted)">No requests logged on this isolate yet.</td></tr>';
    loadVTokens();
    loadSkillsAndMcps();
    loadManagerAndPipelines();
    loadEvolutionUI();
    loadRenderAndSchedulesUI();
    loadDebugLogsUI();
    loadWatchdogUI();
  } catch (e) {
    $('connMsg').textContent = 'Error: ' + e.message;
  }
}

async function loadVTokens() {
  try {
    const r = await fetch('/v1/admin/tokens', { headers: headers() });
    if (!r.ok) return;
    const j = await r.json();
    $('vtList').innerHTML = (j.tokens || []).map(t =>
      '<div>• <b>' + t.label + '</b> (' + t.prefix + ') — ' + t.rpmLimit + ' RPM [' + t.allowedGroups.join(',') + '] <button class="sec" style="margin:2px 0 2px 6px;padding:2px 8px" onclick="delVToken(\\'' + t.id + '\\')">Revoke</button></div>'
    ).join('') || 'No virtual keys created yet.';
  } catch {}
}

async function createVToken() {
  const label = $('vtLabel').value.trim() || 'Client Key';
  const allowedGroups = $('vtGroups').value.split(',').map(s => s.trim()).filter(Boolean);
  const rpmLimit = Number($('vtRpm').value) || 60;
  const r = await fetch('/v1/admin/tokens', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ label, allowedGroups, rpmLimit })
  });
  const j = await r.json();
  $('vtOut').textContent = j.created?.token ? ('SAVE NOW (shown once):\\n' + j.created.token) : JSON.stringify(j, null, 2);
  loadVTokens();
}

async function delVToken(id) {
  await fetch('/v1/admin/tokens/' + encodeURIComponent(id), { method: 'DELETE', headers: headers() });
  loadVTokens();
}

function showCfg(kind) {
  const origin = location.origin;
  const tok = $('token').value.trim() || '<GATEWAY_TOKEN>';
  if (kind === 'opencode') {
    $('cfgOut').textContent = JSON.stringify({
      provider: {
        'cf-gateway': {
          npm: '@ai-sdk/openai-compatible',
          name: 'Cloudflare AI Gateway',
          options: { baseURL: origin + '/v1', apiKey: tok },
          models: {
            auto: { name: 'Smart Auto-Router (Dynamic Task Switching)' },
            coding: { name: 'Coding Agents' },
            agent: { name: 'Agent + Assistant' },
            assistant: { name: 'Assistant' },
            text: { name: 'Fast Text' }
          }
        }
      },
      model: 'cf-gateway/auto',
      small_model: 'cf-gateway/text'
    }, null, 2);
  } else if (kind === 'claude') {
    $('cfgOut').textContent = 'export ANTHROPIC_BASE_URL="' + origin + '"\\nexport ANTHROPIC_AUTH_TOKEN="' + tok + '"\\nexport ANTHROPIC_MODEL="coding"\\nexport ANTHROPIC_SMALL_FAST_MODEL="text"';
  } else if (kind === 'mcp') {
    $('cfgOut').textContent = JSON.stringify({
      mcpServers: {
        'cf-ai-gateway': {
          type: 'http',
          url: origin + '/mcp',
          headers: { Authorization: 'Bearer ' + tok }
        }
      }
    }, null, 2);
  } else {
    $('cfgOut').textContent = 'models:\\n  - name: CF Gateway Coding\\n    provider: openai\\n    model: coding\\n    apiBase: ' + origin + '/v1\\n    apiKey: ' + tok;
  }
}

async function saveAlerts() {
  const r = await fetch('/v1/admin/alerts', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      webhookUrl: $('alWebhook').value.trim(),
      telegramBotToken: $('alTgTok').value.trim(),
      telegramChatId: $('alTgChat').value.trim(),
      enabled: true
    })
  });
  $('alOut').textContent = JSON.stringify(await r.json(), null, 2);
}

async function testAlert() {
  const r = await fetch('/v1/admin/alerts/test', { method: 'POST', headers: headers(), body: '{}' });
  $('alOut').textContent = JSON.stringify(await r.json(), null, 2);
}

async function toggleQuotaSaver(enabled) {
  await fetch('/v1/admin/quota', { method: 'POST', headers: headers(), body: JSON.stringify({ enabled }) });
  refreshAll();
}

async function runCanaryHealerUI() {
  const out = $('quotaCanaryOut');
  out.style.display = 'block';
  out.textContent = 'Running Canary Healer probes on parked models...';
  try {
    const r = await fetch('/v1/admin/quota/canary', { method: 'POST', headers: headers(), body: JSON.stringify({ maxProbes: 3 }) });
    out.textContent = JSON.stringify(await r.json(), null, 2);
    refreshAll();
  } catch (e) { out.textContent = 'Error: ' + e.message; }
}

async function recommendCodingModelUI() {
  const out = $('quotaCanaryOut');
  out.style.display = 'block';
  out.textContent = 'Checking live runway & best coding model...';
  try {
    const r = await fetch('/v1/quota/recommend?group=coding&tools=1', { headers: headers() });
    out.textContent = JSON.stringify(await r.json(), null, 2);
  } catch (e) { out.textContent = 'Error: ' + e.message; }
}

async function loadSkillsAndMcps() {
  try {
    const [skR, mcR] = await Promise.all([
      fetch('/v1/skills', { headers: headers() }),
      fetch('/v1/admin/mcps', { headers: headers() })
    ]);
    if (skR.ok) {
      const skJ = await skR.json();
      $('skList').innerHTML = (skJ.skills || []).map(s =>
        '<div>• <b>' + s.id + '</b> [' + s.group + '] — ' + (s.description || '').slice(0, 80) + '</div>'
      ).join('');
    }
    if (mcR.ok) {
      const mcJ = await mcR.json();
      $('mcpList').innerHTML = (mcJ.mcps || []).map(m =>
        '<div>• <b>' + m.id + '</b> (' + m.url + ') <button class="sec" style="margin:2px;padding:2px 8px" onclick="delMcp(\\'' + m.id + '\\')">Remove</button></div>'
      ).join('') || 'No external MCP servers registered yet.';
    }
  } catch {}
}

async function saveSkillUI() {
  const id = $('skId').value.trim();
  const group = $('skGroup').value;
  const systemPrompt = $('skPrompt').value.trim();
  await fetch('/v1/skills', { method: 'POST', headers: headers(), body: JSON.stringify({ id, name: id, group, systemPrompt }) });
  loadSkillsAndMcps();
}

async function saveMcpUI() {
  const id = $('mcpId').value.trim();
  const url = $('mcpUrl').value.trim();
  const bearerToken = $('mcpTok').value.trim();
  await fetch('/v1/admin/mcps', { method: 'POST', headers: headers(), body: JSON.stringify({ id, name: id, url, ...(bearerToken ? { bearerToken } : {}) }) });
  loadSkillsAndMcps();
}

async function delMcp(id) {
  await fetch('/v1/admin/mcps/' + encodeURIComponent(id), { method: 'DELETE', headers: headers() });
  loadSkillsAndMcps();
}

async function triggerSync() {
  const r = await fetch('/v1/sync', { method: 'POST', headers: headers(), body: '{}' });
  const j = await r.json();
  $('connMsg').textContent = r.ok ? ('Synced: ' + JSON.stringify(j.synced.sources)) : ('Sync failed: ' + r.status);
  refreshAll();
}

async function runTest() {
  const g = $('group').value;
  const prompt = $('prompt').value.trim();
  $('picOut').style.display = 'none';
  $('testMeta').textContent = 'Running...';
  $('testOut').textContent = '';

  if (g === 'pics') {
    const r = await fetch('/v1/pics', { method: 'POST', headers: headers(), body: JSON.stringify({ prompt }) });
    const j = await r.json();
    $('testMeta').textContent = 'Provider: ' + (r.headers.get('x-gateway-provider') || '-') + ' | Model: ' + (r.headers.get('x-gateway-model') || '-');
    if (r.ok && j.data?.[0]?.b64_json) {
      $('picOut').src = 'data:' + (j.data[0].mime_type || 'image/png') + ';base64,' + j.data[0].b64_json;
      $('picOut').style.display = 'block';
      $('testOut').textContent = 'Image generated (' + j.data[0].b64_json.length + ' base64 chars)';
    } else {
      $('testOut').textContent = JSON.stringify(j, null, 2);
    }
    return;
  }

  const r = await fetch('/v1/group/' + g + '/chat/completions', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ model: g, messages: [{ role: 'user', content: prompt }], max_tokens: 512 })
  });
  const j = await r.json();
  $('testMeta').textContent = 'Provider: ' + (r.headers.get('x-gateway-provider') || '-') +
    ' | Model: ' + (r.headers.get('x-gateway-model') || '-') +
    ' | Latency: ' + (r.headers.get('x-gateway-latency-ms') || '-') + 'ms';
  $('testOut').textContent = j.choices?.[0]?.message?.content || JSON.stringify(j, null, 2);
  refreshAll();
}

async function saveKVKeys() {
  const provider = $('kvProv').value;
  const keys = $('kvKeys').value.split(/\\n|,/).map(s => s.trim()).filter(Boolean);
  const r = await fetch('/v1/admin/keys', { method: 'POST', headers: headers(), body: JSON.stringify({ provider, keys }) });
  const j = await r.json();
  $('kvOut').textContent = JSON.stringify(j, null, 2);
  refreshAll();
}

  async function refreshAnalytics() {
    try {
      const r = await fetch('/v1/admin/analytics', { headers: headers() });
      if (!r.ok) return;
      const j = await r.json();
      const a = j.analytics || {};
      const providers = Object.keys(a.providers || {});
      let html = '<b>Usage Analytics (Last 24h)</b><br>';
      for (const p of providers) {
        const d = a.providers[p];
        html += '<div style="margin:4px 0;padding:6px;background:var(--surface-2);border-radius:6px">';
        html += '<b>' + p + '</b>: ' + d.today.reqs + ' reqs, ' + d.today.tokens + ' tokens, ' + d.today.errors + ' errors (' + d.today.errorRate + '%)';
        html += ' | Latency: avg ' + d.latency.avg + 'ms, p95 ' + d.latency.p95 + 'ms';
        html += '</div>';
      }
      $('analyticsInfo').innerHTML = html || 'No analytics data yet.';

      const hr = await fetch('/v1/admin/analytics/health', { headers: headers() });
      if (hr.ok) {
        const hj = await hr.json();
        const h = hj.health || {};
        let hhtml = '<b>Provider Health</b><br>';
        for (const [p, d] of Object.entries(h.providers || {})) {
          const statusColor = d.status === 'degraded' ? '#ef4444' : (d.status === 'active' ? '#22c55e' : 'var(--muted)');
          hhtml += '<div style="margin:4px 0;padding:6px;background:var(--surface-2);border-radius:6px">';
          hhtml += '<span style="color:' + statusColor + '">●</span> <b>' + p + '</b>: ' + d.status;
          hhtml += ' | ' + d.todayReqs + ' reqs, ' + d.errorRate + '% errors';
          hhtml += ' | ' + d.activeKeys + '/' + d.totalKeys + ' keys active';
          if (d.predictions && d.predictions.length > 0) {
            hhtml += ' | <span style="color:#f59e0b">' + d.predictions.length + ' exhaustion warning(s)</span>';
          }
          hhtml += '</div>';
        }
        $('providerHealth').innerHTML = hhtml;
      }

      const ar = await fetch('/v1/admin/analytics/alerts', { headers: headers() });
      if (ar.ok) {
        const aj = await ar.json();
        const alerts = aj.alerts || [];
        if (alerts.length > 0) {
          let ahtml = '<b>Recent Alerts</b><br>';
          for (const alert of alerts.slice(0, 5)) {
            ahtml += '<div style="margin:4px 0;padding:6px;background:var(--surface-2);border-radius:6px;font-size:0.8rem">';
            ahtml += '<span style="color:#f59e0b">' + (alert.ts || '').slice(11, 19) + '</span> ';
            ahtml += '[' + (alert.severity || 'info').toUpperCase() + '] ' + (alert.message || '');
            ahtml += '</div>';
          }
          $('exhaustionAlerts').innerHTML = ahtml;
        } else {
          $('exhaustionAlerts').innerHTML = '<span style="color:#22c55e">No alerts</span>';
        }
      }
    } catch (e) {
      $('analyticsInfo').textContent = 'Error: ' + e.message;
    }
  }

  async function checkAlerts() {
    try {
      const r = await fetch('/v1/admin/analytics/check-alerts', { method: 'POST', headers: headers(), body: '{}' });
      const j = await r.json();
      $('exhaustionAlerts').innerHTML = '<b>Alert check complete:</b> ' + j.count + ' alert(s) found';
      if (j.alerts && j.alerts.length > 0) {
        for (const a of j.alerts) {
          $('exhaustionAlerts').innerHTML += '<br>• ' + a.message;
        }
      }
    } catch (e) {
      $('exhaustionAlerts').textContent = 'Error: ' + e.message;
    }
  }

  if ($('token').value) { refreshAll(); refreshAnalytics(); }

async function loadManagerAndPipelines() {
  try {
    const [mr, pr] = await Promise.all([
      fetch('/v1/admin/manager', { headers: headers() }),
      fetch('/v1/pipelines', { headers: headers() })
    ]);
    if (mr.ok) {
      const mj = await mr.json();
      const m = mj.manager || {};
      $('mgrRoutingMode').value = m.routingMode || 'adaptive';
      $('mgrPersona').value = mj.persona?.defaultPersona || 'off';
      $('mgrAutoSkills').value = String(mj.persona?.autoSkills !== false);
      $('mgrDisabledProv').value = (m.disabledProviders || []).join(', ');
      $('mgrPriorityProv').value = (m.providerPriority || []).join(', ');
      $('mgrGlobalRpm').value = m.globalRpmLimit || 0;
      $('mgrTimeoutMs').value = m.defaultTimeoutMs || 60000;
      $('mgrMaxCands').value = m.maxCandidatesPerRequest || 12;
      $('mgrMaint').checked = Boolean(m.maintenanceMode);
      $('mgrForceAuto').checked = Boolean(m.forceAutoMode);
      $('mgrEdgeCache').checked = m.edgeCacheEnabled !== false;
      $('mgrSemCache').checked = m.semanticCacheEnabled !== false;
      $('mgrRedact').checked = m.secretRedactionEnabled !== false;
      $('mgrVerified').checked = m.verifiedToolsOnly !== false;
      $('mgrLowReason').checked = m.autoReasoningLow !== false;
      $('mgrAutoSwap').checked = m.autoSwapExhaustedPinned !== false;
      $('mgrWarmBaton').checked = m.tpmHeadroomSpreader !== false;
      $('mgrAdaptiveRunway').checked = m.adaptiveRunwayMode !== false;
      $('mgrStreamShield').checked = m.streamContinuationGuard !== false;
      for (const k of ['chat', 'anthropic', 'responses', 'agent', 'pipelines', 'mcp', 'pics', 'videos']) {
        const el = $('ep_' + k);
        if (el) el.checked = m.enabledEndpoints?.[k] !== false;
      }
      $('mgrOut').textContent = 'Epoch v' + (m.cacheEpoch || 1) + ' | Routing=' + m.routingMode + ' | Maint=' + (m.maintenanceMode ? 'ON' : 'OFF') + (m.updatedAt ? (' | Updated ' + m.updatedAt) : '');
    }
    if (pr.ok) {
      const pj = await pr.json();
      const list = pj.pipelines || [];
      const sel = $('pipeSelect');
      const cur = sel.value;
      sel.innerHTML = list.map(p => '<option value="' + p.id + '">' + p.id + ' (' + p.stepsCount + ' steps) — ' + p.name + '</option>').join('');
      if (cur && list.some(p => p.id === cur)) sel.value = cur;
      $('pipeList').innerHTML = list.map(p =>
        '<div>• <b>' + p.id + '</b> (' + p.stepsCount + ' steps)' + (p.builtin ? ' [built-in]' : ' <button class="sec" style="margin:2px;padding:2px 8px" onclick="delPipeline(\\'' + p.id + '\\')">Delete</button>') + ' — ' + (p.description || '') + '</div>'
      ).join('');
    }
  } catch {}
}

async function saveManagerUI() {
  const enabledEndpoints = {};
  for (const k of ['chat', 'anthropic', 'responses', 'agent', 'pipelines', 'mcp', 'pics', 'videos']) {
    const el = $('ep_' + k);
    if (el) enabledEndpoints[k] = el.checked;
  }
  const body = {
    routingMode: $('mgrRoutingMode').value,
    maintenanceMode: $('mgrMaint').checked,
    forceAutoMode: $('mgrForceAuto').checked,
    edgeCacheEnabled: $('mgrEdgeCache').checked,
    semanticCacheEnabled: $('mgrSemCache').checked,
    secretRedactionEnabled: $('mgrRedact').checked,
    verifiedToolsOnly: $('mgrVerified').checked,
    autoReasoningLow: $('mgrLowReason').checked,
    autoSwapExhaustedPinned: $('mgrAutoSwap').checked,
    tpmHeadroomSpreader: $('mgrWarmBaton').checked,
    adaptiveRunwayMode: $('mgrAdaptiveRunway').checked,
    streamContinuationGuard: $('mgrStreamShield').checked,
    globalRpmLimit: Number($('mgrGlobalRpm').value) || 0,
    defaultTimeoutMs: Number($('mgrTimeoutMs').value) || 60000,
    maxCandidatesPerRequest: Number($('mgrMaxCands').value) || 12,
    disabledProviders: $('mgrDisabledProv').value.split(',').map(s => s.trim()).filter(Boolean),
    providerPriority: $('mgrPriorityProv').value.split(',').map(s => s.trim()).filter(Boolean),
    enabledEndpoints,
    persona: {
      defaultPersona: $('mgrPersona').value === 'off' ? null : $('mgrPersona').value,
      autoSkills: $('mgrAutoSkills').value === 'true'
    }
  };
  const r = await fetch('/v1/admin/manager', { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  $('mgrOut').textContent = JSON.stringify(await r.json(), null, 2);
  refreshAll();
}

async function mgrAction(action) {
  const r = await fetch('/v1/admin/manager/action', { method: 'POST', headers: headers(), body: JSON.stringify({ action }) });
  $('mgrOut').textContent = JSON.stringify(await r.json(), null, 2);
  refreshAll();
}

async function runPipelineUI() {
  const id = $('pipeSelect').value;
  const input = $('pipeInput').value.trim();
  if (!id) return;
  $('pipeMeta').textContent = 'Running pipeline ' + id + '...';
  $('pipeOut').textContent = '';
  const r = await fetch('/v1/pipelines/' + encodeURIComponent(id) + '/run', {
    method: 'POST', headers: headers(), body: JSON.stringify({ input })
  });
  const j = await r.json();
  $('pipeMeta').textContent = j.ok ? ('Done in ' + j.durationMs + 'ms | Steps: ' + j.stepsExecuted) : ('Failed (' + r.status + ')');
  $('pipeOut').textContent = j.ok ? (j.output + '\\n\\n--- Trace ---\\n' + JSON.stringify(j.trace, null, 2)) : JSON.stringify(j, null, 2);
  loadManagerAndPipelines();
}

async function savePipelineUI() {
  let steps;
  try { steps = JSON.parse($('pipeNewSteps').value); } catch (e) { $('pipeOut').textContent = 'Invalid Steps JSON: ' + e.message; return; }
  const r = await fetch('/v1/pipelines', {
    method: 'POST', headers: headers(),
    body: JSON.stringify({ id: $('pipeNewId').value.trim(), name: $('pipeNewName').value.trim(), steps })
  });
  $('pipeOut').textContent = JSON.stringify(await r.json(), null, 2);
  loadManagerAndPipelines();
}

async function delPipeline(id) {
  await fetch('/v1/pipelines/' + encodeURIComponent(id), { method: 'DELETE', headers: headers() });
  loadManagerAndPipelines();
}

async function loadEvolutionUI() {
  try {
    const r = await fetch('/v1/admin/evolve', { headers: headers() });
    if (!r.ok) return;
    const j = await r.json();
    const e = j.evolution || {};
    $('evoSummary').textContent =
      'Epoch v' + (e.epoch || 1) +
      ' | Promoted Tool Models: ' + ((e.dynamicVerifiedTools || []).join(', ') || 'none') +
      ' | Quarantined: ' + ((e.quarantinedToolModels || []).join(', ') || 'none') +
      ' | Last Evolved: ' + (e.lastEvolvedAt || 'pending');
    const items = e.staging || [];
    $('evoStaging').innerHTML = items.slice(0, 8).map(p =>
      '<div style="margin:4px 0;padding:6px;background:var(--surface-2);border-radius:6px">' +
      '<b>[' + p.kind + '] ' + p.title + '</b> (' + p.status + ', conf ' + p.confidence + ') — ' + p.reason +
      (p.status === 'pending'
        ? ' <button style="margin:0 4px;padding:2px 8px" onclick="resolveEvoUI(\\'' + p.id + '\\',\\'approve\\')">Approve</button><button class="sec" style="margin:0;padding:2px 8px" onclick="resolveEvoUI(\\'' + p.id + '\\',\\'reject\\')">Reject</button>'
        : '') +
      '</div>'
    ).join('') || 'No staged synthesis proposals yet.';
  } catch {}
}

async function synthesizeUI() {
  const goal = $('evoGoal').value.trim();
  const kind = $('evoKind').value;
  $('evoOut').textContent = 'Synthesizing capability via agent router...';
  const r = await fetch('/v1/admin/evolve/synthesize', {
    method: 'POST', headers: headers(), body: JSON.stringify({ goal, kind })
  });
  $('evoOut').textContent = JSON.stringify(await r.json(), null, 2);
  loadEvolutionUI();
}

async function runEvoCycleUI() {
  const r = await fetch('/v1/admin/evolve/cycle', { method: 'POST', headers: headers(), body: '{}' });
  $('evoOut').textContent = JSON.stringify(await r.json(), null, 2);
  loadEvolutionUI();
}

async function resolveEvoUI(id, decision) {
  const r = await fetch('/v1/admin/evolve/resolve', {
    method: 'POST', headers: headers(), body: JSON.stringify({ id, decision })
  });
  $('evoOut').textContent = JSON.stringify(await r.json(), null, 2);
  loadEvolutionUI();
  loadSkillsAndMcps();
  loadManagerAndPipelines();
}

async function rollbackEvoUI() {
  const r = await fetch('/v1/admin/evolve/rollback', { method: 'POST', headers: headers(), body: '{}' });
  $('evoOut').textContent = JSON.stringify(await r.json(), null, 2);
  loadEvolutionUI();
}

async function viewClientSyncUI() {
  const r = await fetch('/v1/sync/clients', { headers: headers() });
  const j = await r.json();
  $('evoOut').textContent = JSON.stringify({ epoch: j.epoch, counts: j.counts, clients: j.clients }, null, 2);
}

let latestPublishPack = null;
async function loadRenderAndSchedulesUI() {
  try {
    const [rr, sr, pr] = await Promise.all([
      fetch('/v1/admin/render/status', { headers: headers() }),
      fetch('/v1/admin/schedules', { headers: headers() }),
      fetch('/v1/admin/publish-packs', { headers: headers() })
    ]);
    if (rr.ok) {
      const rj = await rr.json();
      const rb = rj.renderBridge || {};
      $('rbUrl').value = rb.url || '';
      $('rbKeepWarm').checked = rb.keepWarm !== false;
      $('rbOffPipe').checked = rb.offloadDeepPipelines !== false;
      $('rbOffAgent').checked = rb.offloadDeepAgents !== false;
      $('renderInfo').textContent = rb.configured
        ? ('URL: ' + rb.url + ' | State: ' + (rb.warm ? 'WARM' : (rb.circuitOpen ? 'WAKING/COOL' : 'IDLE')) + (rb.lastLatencyMs ? (' (' + rb.lastLatencyMs + 'ms)') : ''))
        : 'Render URL not configured yet (set URL above or deploy render/ blueprint + RENDER_URL secret).';
    }
    if (sr.ok) {
      const sj = await sr.json();
      $('scList').innerHTML = (sj.schedules || []).map(s =>
        '<div style="margin:4px 0;padding:5px;background:var(--surface-2);border-radius:6px"><b>' + s.id + '</b> [' + s.taskType + '] ' + (s.dailyUtcHHMM ? ('daily ' + s.dailyUtcHHMM + ' UTC') : ('every ' + s.intervalMinutes + 'm')) + ' — ' + (s.lastStatus || 'pending') +
        ' <button class="sec" style="padding:2px 8px;margin:0 4px" onclick="runScheduleUI(\\'' + s.id + '\\')">Run</button>' +
        '<button class="sec" style="padding:2px 8px;margin:0" onclick="delScheduleUI(\\'' + s.id + '\\')">Del</button></div>'
      ).join('') || 'No cron jobs scheduled yet.';
    }
    if (pr.ok) {
      const pj = await pr.json();
      if (pj.packs?.[0]) {
        latestPublishPack = pj.packs[0];
        $('pubOut').textContent = 'Latest Pack: ' + latestPublishPack.title + ' (' + (latestPublishPack.tags || []).join(', ') + ')\\n\\n' + (latestPublishPack.royalRoadHtml || '').slice(0, 600);
      }
    }
  } catch {}
}

async function saveRenderBridgeUI() {
  const body = {
    renderBridge: {
      url: $('rbUrl').value.trim(),
      keepWarm: $('rbKeepWarm').checked,
      offloadDeepPipelines: $('rbOffPipe').checked,
      offloadDeepAgents: $('rbOffAgent').checked
    }
  };
  await fetch('/v1/admin/manager', { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  loadRenderAndSchedulesUI();
}

async function pingRenderUI() {
  const r = await fetch('/v1/admin/render/status?ping=true', { headers: headers() });
  const j = await r.json();
  $('renderInfo').textContent = JSON.stringify(j.renderBridge);
}

async function probeRenderUI() {
  $('renderInfo').textContent = 'Running 26-provider Render probe...';
  const r = await fetch('/v1/admin/render/probe', { method: 'POST', headers: headers(), body: '{}' });
  $('renderInfo').textContent = JSON.stringify(await r.json());
}

async function saveScheduleUI() {
  const body = {
    id: $('scId').value.trim() || undefined,
    name: $('scId').value.trim() || $('scType').value,
    taskType: $('scType').value,
    dailyUtcHHMM: $('scDaily').value.trim() || null,
    input: $('scInput').value.trim(),
    notifyTelegram: true
  };
  await fetch('/v1/admin/schedules', { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  loadRenderAndSchedulesUI();
}

async function runScheduleUI(id) {
  await fetch('/v1/admin/schedules/' + encodeURIComponent(id) + '/run', { method: 'POST', headers: headers(), body: '{}' });
  loadRenderAndSchedulesUI();
}

async function delScheduleUI(id) {
  await fetch('/v1/admin/schedules/' + encodeURIComponent(id), { method: 'DELETE', headers: headers() });
  loadRenderAndSchedulesUI();
}

async function genPublishPackUI() {
  $('pubOut').textContent = 'Generating multi-platform publish pack...';
  const r = await fetch('/v1/admin/publish-prep', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      chapterNumber: Number($('pubChNum').value) || null,
      title: $('pubTitle').value.trim() || 'Untitled Chapter',
      content: $('pubContent').value.trim(),
      notifyTelegram: true
    })
  });
  const j = await r.json();
  if (j.ok && j.pack) {
    latestPublishPack = j.pack;
    $('pubOut').textContent = JSON.stringify(j.pack, null, 2);
  } else {
    $('pubOut').textContent = JSON.stringify(j, null, 2);
  }
}

function copyPackField(field) {
  if (!latestPublishPack?.[field]) return;
  navigator.clipboard?.writeText(latestPublishPack[field]);
}

async function activateTelegramBotUI() {
  $('alOut').textContent = 'Registering Telegram Bot Webhook...';
  const r = await fetch('/v1/admin/telegram/webhook', { method: 'POST', headers: headers(), body: '{}' });
  $('alOut').textContent = JSON.stringify(await r.json(), null, 2);
}

async function loadDebugLogsUI() {
  try {
    const lvl = $('dbgLevel')?.value || 'all';
    const src = $('dbgSource')?.value || 'all';
    const r = await fetch('/v1/admin/telemetry?render=true&level=' + encodeURIComponent(lvl) + '&source=' + encodeURIComponent(src), { headers: headers() });
    if (!r.ok) return;
    const j = await r.json();
    const rows = (j.debugLogs || []).map(l =>
      (l.ts || '').slice(11, 19) + ' [' + (l.level || 'info').toUpperCase() + '][' + (l.source || 'edge') + '] ' + (l.group || '-') + ' ' + (l.provider || '-') + '/' + (l.model || '-') + ' ' + (l.latencyMs != null ? l.latencyMs + 'ms ' : '') + (l.message || '') + (l.detail ? ' | ' + l.detail : '')
    ).join('\\n');
    $('dbgLogsOut').textContent = rows || 'No matching debug logs yet.';
  } catch {}
}

async function syncAllStackUI() {
  $('dbgLogsOut').textContent = 'Running full-stack synchronization (Catalog + Evolution + KV + Render)...';
  const r = await fetch('/v1/admin/sync/all', { method: 'POST', headers: headers(), body: '{}' });
  const j = await r.json();
  showToast(j.ok ? 'Full stack synchronized' : 'Sync finished with warnings');
  await refreshAll();
}

async function flushLogsUI() {
  await fetch('/v1/admin/logs', { method: 'DELETE', headers: headers() });
  loadDebugLogsUI();
}

async function loadWatchdogUI() {
  try {
    const r = await fetch('/v1/admin/watchdog', { headers: headers() });
    if (!r.ok) return;
    const j = await r.json();
    const w = j.watchdog || {};
    const subs = Object.entries(w.subsystems || {}).map(function (kv) {
      const k = kv[0], v = kv[1] || {};
      const icon = '<span class="status-dot ' + (v.status === 'healthy' ? 'ok' : (v.status === 'isolated' ? 'bad' : 'warn')) + '"></span>';
      return icon + ' ' + k + ':' + (v.status || 'healthy') + (v.consecutiveErrors ? '(' + v.consecutiveErrors + ' err)' : '');
    }).join(' · ');
    const resCount = (w.latestResearch?.arxivPapers?.length || 0) + ' arXiv / ' + (w.latestResearch?.githubUpdates?.length || 0) + ' GitHub';
    $('watchdogInfo').textContent =
      'Heartbeats: ' + (subs || '-') +
      ' | Autopilot: ' + (w.autopilot ? 'ON' : 'OFF') +
      ' | Rollbacks: ' + (w.autoRollbackCount || 0) +
      ' | Research: ' + resCount +
      (w.lastDiagnosis ? ' | Last: ' + w.lastDiagnosis : '');
  } catch {}
}

async function runWatchdogUI() {
  $('dbgLogsOut').textContent = 'Running Watcher AI Self-Heal + arXiv/GitHub Research Scan...';
  const r = await fetch('/v1/admin/watchdog/run', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ trigger: 'dashboard', withAi: true, withResearch: true })
  });
  const j = await r.json();
  showToast(j.ok ? ('Watchdog: ' + ((j.actions || []).length || 0) + ' action(s)') : 'Watchdog finished with warning');
  await refreshAll();
}

async function reviveSubsystemsUI(sub) {
  await fetch('/v1/admin/watchdog/revive', { method: 'POST', headers: headers(), body: JSON.stringify({ subsystem: sub || 'all' }) });
  showToast('Subsystems revived');
  await loadWatchdogUI();
}

async function rollbackWatchdogUI() {
  const r = await fetch('/v1/admin/watchdog/revive', { method: 'POST', headers: headers(), body: JSON.stringify({ rollback: true }) });
  const j = await r.json();
  showToast(j.rolledBack ? '↩ Rolled back to pre-heal checkpoint' : 'No rollback checkpoint needed');
  await refreshAll();
}

// === Modern AI Chatbot WebApp Engine (Streaming SSE, Agentic/Web, Attachments, Mic, TTS) ===
let chatAgentic = true;
let chatAbort = null;
let pendingAtts = [];
let chats = [];
let activeChatId = null;

try {
  chats = JSON.parse(localStorage.getItem('gw_chats_v1') || '[]');
} catch { chats = []; }
if (!Array.isArray(chats) || !chats.length) {
  chats = [{ id: 'c_' + Date.now(), title: 'New Chat', messages: [] }];
}
activeChatId = chats[0].id;
$('quickTok').value = $('token').value || '';

function showToast(msg) {
  const t = $('uiToast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

const THEME_META_COLORS = {
  obsidian: '#09090b',
  slate: '#0b1120',
  warm: '#141312',
  daylight: '#fafafa'
};
const LEGACY_THEME_MAP = { aurora: 'obsidian', cyber: 'obsidian', emerald: 'slate', sakura: 'warm' };

function setTheme(name) {
  const mapped = LEGACY_THEME_MAP[name] || name;
  const t = THEME_META_COLORS[mapped] ? mapped : 'obsidian';
  document.documentElement.setAttribute('data-theme', t);
  if ($('themeSel')) $('themeSel').value = t;
  const tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.setAttribute('content', THEME_META_COLORS[t]);
  try { localStorage.setItem('gw_theme_v1', t); } catch {}
}

setTheme(localStorage.getItem('gw_theme_v1') || 'obsidian');

function switchStudioSection(sec) {
  const valid = ['overview', 'playground', 'routing', 'automation', 'advanced'];
  const target = valid.includes(sec) ? sec : 'overview';
  document.querySelectorAll('.studio-sec').forEach(el => {
    el.classList.toggle('active', el.getAttribute('data-sec') === target);
  });
  document.querySelectorAll('.studio-nav-btn').forEach(el => {
    el.classList.toggle('active', el.getAttribute('data-sec') === target);
  });
  try { localStorage.setItem('gw_studio_sec_v1', target); } catch {}
}

switchStudioSection(localStorage.getItem('gw_studio_sec_v1') || 'overview');

function closeSidebar() {
  $('sidebar').classList.remove('open');
  $('sbBackdrop')?.classList.remove('open');
}

function toggleSidebar() {
  const isDrawer = window.innerWidth <= 960 || (window.innerWidth / Math.max(1, window.innerHeight)) <= 0.9;
  if (isDrawer) {
    const opening = !$('sidebar').classList.contains('open');
    $('sidebar').classList.toggle('open', opening);
    $('sbBackdrop')?.classList.toggle('open', opening);
  } else {
    document.body.classList.toggle('sb-collapsed');
  }
}

document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeSidebar(); closeArtifactDrawer(); } });

function switchTab(tab) {
  const isChat = tab === 'chat';
  $('chatView').style.display = isChat ? 'flex' : 'none';
  $('studioView').style.display = isChat ? 'none' : 'flex';
  $('tabChat').classList.toggle('active', isChat);
  $('tabStudio').classList.toggle('active', !isChat);
  closeSidebar();
}

function currentChat() {
  return chats.find(c => c.id === activeChatId) || chats[0];
}

function saveChats() {
  try { localStorage.setItem('gw_chats_v1', JSON.stringify(chats.slice(0, 25))); } catch {}
}

function newChat() {
  const c = { id: 'c_' + Date.now(), title: 'New Chat', messages: [] };
  chats.unshift(c);
  activeChatId = c.id;
  saveChats();
  renderSidebar();
  renderMessages();
  closeSidebar();
}

function delChat(id, ev) {
  if (ev) ev.stopPropagation();
  chats = chats.filter(c => c.id !== id);
  if (!chats.length) chats.push({ id: 'c_' + Date.now(), title: 'New Chat', messages: [] });
  if (activeChatId === id) activeChatId = chats[0].id;
  saveChats();
  renderSidebar();
  renderMessages();
}

function renderSidebar() {
  $('sbChats').innerHTML = chats.map(c =>
    '<div class="chat-item ' + (c.id === activeChatId ? 'active' : '') + '" onclick="activeChatId=\\'' + c.id + '\\';renderSidebar();renderMessages();closeSidebar()">' +
    '<span>' + escHtml(c.title || 'Chat') + '</span>' +
    '<button class="chat-del" title="Delete chat" onclick="delChat(\\'' + c.id + '\\',event)">×</button></div>'
  ).join('');
  $('sbConn').innerHTML = $('token').value.trim() ? '<span class="status-dot ok"></span>Connected' : '<span class="status-dot warn"></span>Token required';
}

function escHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderMarkdown(text) {
  let s = String(text || '');
  let thinkHtml = '';
  const thinkMatch = s.match(/<think>([\\s\\S]*?)<\\/think>/i);
  if (thinkMatch) {
    thinkHtml = '<details class="think-box"><summary>Thinking process</summary><div>' + escHtml(thinkMatch[1]).replace(/\\n/g, '<br>') + '</div></details>';
    s = s.replace(/<think>[\\s\\S]*?<\\/think>/gi, '').trim();
  }
  const blocks = [];
  s = s.replace(/\`\`\`([a-zA-Z0-9_-]*)\\n?([\\s\\S]*?)\`\`\`/g, (_, lang, code) => {
    const idx = blocks.length;
    const cleanLang = escHtml(lang || 'text');
    blocks.push('<div class="code-wrap" data-lang="' + cleanLang + '"><div class="code-actions"><button class="code-copy" onclick="openArtifactCanvas(this)">Canvas</button><button class="code-copy" onclick="saveShareArtifact(this)">Share</button><button class="code-copy" onclick="copyCode(this)">Copy</button></div><pre><code>' + escHtml(code.trimEnd()) + '</code></pre></div>');
    return '@@CODEBLOCK_' + idx + '@@';
  });
  let html = escHtml(s)
    .replace(/\\*\\*(.+?)\\*\\*/g, '<b>$1</b>')
    .replace(/\`([^\`]+)\`/g, '<code>$1</code>')
    .replace(/\\n/g, '<br>');
  for (let i = 0; i < blocks.length; i++) {
    html = html.replace('@@CODEBLOCK_' + i + '@@', blocks[i]);
  }
  return thinkHtml + html;
}

function copyCode(btn) {
  const code = btn.closest('.code-wrap').querySelector('code')?.textContent || '';
  navigator.clipboard?.writeText(code);
  btn.textContent = 'Copied!';
  setTimeout(() => { btn.textContent = 'Copy'; }, 1200);
}

let activeArtifact = { lang: 'text', content: '', mode: 'preview' };
function ensureArtifactDrawer() {
  if ($('artDrawer')) return $('artDrawer');
  const el = document.createElement('div');
  el.id = 'artDrawer';
  el.className = 'art-drawer';
  el.innerHTML = '<div class="art-head"><strong id="artTitle">Artifact Canvas</strong><div style="display:flex;gap:6px"><button class="sec" style="margin:0;padding:4px 8px;font-size:0.75rem" onclick="toggleArtifactMode()">Code / Preview</button><button class="sec" style="margin:0;padding:4px 8px;font-size:0.75rem" onclick="downloadArtifact()">Download</button><button class="sec" style="margin:0;padding:4px 8px;font-size:0.75rem" onclick="closeArtifactDrawer()">✕</button></div></div><div id="artBody" class="art-body"></div>';
  document.body.appendChild(el);
  return el;
}
function renderArtifactDrawer() {
  const drawer = ensureArtifactDrawer();
  const isWeb = activeArtifact.lang === 'html' || activeArtifact.lang === 'svg';
  $('artTitle').textContent = 'Artifact (' + activeArtifact.lang + ')';
  if (isWeb && activeArtifact.mode === 'preview') {
    const frame = document.createElement('iframe');
    frame.className = 'art-frame';
    frame.sandbox = 'allow-scripts';
    frame.srcdoc = activeArtifact.content;
    $('artBody').innerHTML = '';
    $('artBody').appendChild(frame);
  } else {
    $('artBody').innerHTML = '<pre class="art-code"><code>' + escHtml(activeArtifact.content) + '</code></pre>';
  }
  drawer.classList.add('open');
}
function openArtifactCanvas(btn) {
  const wrap = btn.closest('.code-wrap');
  const lang = (wrap?.getAttribute('data-lang') || 'text').toLowerCase();
  const content = wrap?.querySelector('code')?.textContent || '';
  activeArtifact = { lang, content, mode: (lang === 'html' || lang === 'svg') ? 'preview' : 'code' };
  renderArtifactDrawer();
}
function toggleArtifactMode() {
  activeArtifact.mode = activeArtifact.mode === 'preview' ? 'code' : 'preview';
  renderArtifactDrawer();
}
function closeArtifactDrawer() { $('artDrawer')?.classList.remove('open'); }
function downloadArtifact() {
  const ext = activeArtifact.lang === 'javascript' ? 'js' : (activeArtifact.lang === 'python' ? 'py' : (activeArtifact.lang || 'txt'));
  const blob = new Blob([activeArtifact.content], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'artifact.' + ext;
  a.click();
}
async function saveShareArtifact(btn) {
  if (!$('token').value.trim()) { showToast('Connect your Gateway Token first'); return; }
  const wrap = btn.closest('.code-wrap');
  const lang = (wrap?.getAttribute('data-lang') || 'code').toLowerCase();
  const content = wrap?.querySelector('code')?.textContent || '';
  const kind = (lang === 'html' || lang === 'svg' || lang === 'markdown') ? lang : 'code';
  btn.textContent = 'Saving...';
  try {
    const r = await fetch('/v1/artifacts', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ title: 'Chat ' + lang + ' artifact', kind, language: lang, content })
    });
    const j = await r.json();
    if (r.ok && j.viewerUrl) {
      const link = location.origin + j.viewerUrl + '?api_key=' + encodeURIComponent($('token').value.trim());
      navigator.clipboard?.writeText(link);
      btn.textContent = 'Link Copied!';
      showToast('Artifact saved! Share link copied.');
    } else {
      btn.textContent = 'Error';
    }
  } catch { btn.textContent = 'Error'; }
  setTimeout(() => { btn.textContent = 'Share'; }, 1500);
}
async function loadAgentConfigsUI() {
  if (!$('token').value.trim()) { showToast('Connect your Gateway Token first.'); return; }
  const r = await fetch('/v1/sync/clients', { headers: headers() });
  const j = await r.json();
  if (!r.ok) { $('agentConfigsOut').textContent = JSON.stringify(j, null, 2); return; }
  const c = j.clients || {};
  $('agentConfigsOut').textContent = JSON.stringify({
    opencode: { providerId: c.opencode?.providerId, baseURL: c.opencode?.baseURL, compatibility: c.opencode?.compatibility, defaultModel: c.opencode?.defaultModel },
    claudeCode: c.claudeCode,
    codex: c.codex,
    clineAndCursor: c.clineAndCursor,
    aider: c.aider
  }, null, 2);
}

function speakText(txt) {
  if ('speechSynthesis' in window) {
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(String(txt || '').slice(0, 1500)));
  }
}

function renderMessages() {
  const c = currentChat();
  const box = $('chatMsgs');
  if (!c.messages.length) {
    box.innerHTML = '<div class="welcome-wrap">' +
      '<div class="welcome-mark"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg></div>' +
      '<h1 class="welcome-title">Sentient Gateway</h1>' +
      '<p class="welcome-sub">Edge-native free AI inference console. Route across free providers, run agentic web/MCP tools, or manage keys and telemetry in Studio.</p>' +
      '<div class="welcome-grid">' +
      '<button class="welcome-chip" onclick="quickPrompt(\\'Fetch and summarize https://news.ycombinator.com\\', true)"><strong>Summarize a URL</strong><span>Browse &amp; extract Hacker News</span></button>' +
      '<button class="welcome-chip" onclick="quickPrompt(\\'List active gateway cron schedules and status\\', true)"><strong>Inspect Gateway</strong><span>Check schedules &amp; live status</span></button>' +
      '<button class="welcome-chip" onclick="genChatImage(\\'Minimalist architectural concrete pavilion at twilight, soft warm light, editorial photography\\')"><strong>Generate Image</strong><span>Test /v1/pics free image route</span></button>' +
      '<button class="welcome-chip" onclick="switchTab(\\'studio\\')"><strong>Open Studio</strong><span>Keys, tokens, routing &amp; logs</span></button>' +
      '</div>' +
      '<div class="welcome-hint">Full multi-project workspace available at <a href="https://sentient-web.pages.dev" target="_blank" rel="noopener noreferrer">sentient-web.pages.dev</a></div>' +
      '</div>';
    return;
  }
  box.innerHTML = c.messages.map((m, idx) => {
    const imgs = (m.images || []).map(u => '<img src="' + u + '" class="preview" style="max-height:220px">').join('');
    const body = m.role === 'user' ? escHtml(m.content).replace(/\\n/g, '<br>') : renderMarkdown(m.content);
    const meta = m.role === 'assistant'
      ? '<div class="msg-meta">' + escHtml(m.meta || '') +
        ' <button onclick="navigator.clipboard?.writeText(chats.find(x=>x.id===activeChatId).messages[' + idx + '].content)">Copy</button>' +
        ' <button onclick="speakText(chats.find(x=>x.id===activeChatId).messages[' + idx + '].content)">Speak</button></div>'
      : '';
    return '<div class="msg-row ' + m.role + '"><div class="bubble">' + imgs + body + '</div>' + meta + '</div>';
  }).join('');
  box.scrollTop = box.scrollHeight;
}

let chatResearch = false;
function toggleAgentic() {
  chatAgentic = !chatAgentic;
  $('btnAgentic').classList.toggle('on', chatAgentic);
  $('btnAgentic').textContent = chatAgentic ? 'Agent Tools: ON' : 'Agent Tools: OFF';
}
function toggleResearchMode() {
  chatResearch = !chatResearch;
  $('btnResearch').classList.toggle('on', chatResearch);
  $('btnResearch').textContent = chatResearch ? 'Deep Research: ON' : 'Deep Research';
}

function renderAttStrip() {
  $('attStrip').innerHTML = pendingAtts.map((a, i) =>
    '<div class="att-chip">' +
    (a.type === 'image' ? '<img src="' + a.dataUrl + '">' : '<span class="att-file">FILE</span>') +
    '<span>' + escHtml(a.name.slice(0, 22)) + '</span>' +
    '<button class="sec" style="margin:0;padding:0 5px" onclick="pendingAtts.splice(' + i + ',1);renderAttStrip()">×</button></div>'
  ).join('');
}

async function compressImageFile(file) {
  return new Promise(resolve => {
    const r = new FileReader();
    r.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 1280;
        let w = img.width, h = img.height;
        if (w > max || h > max) {
          const k = max / Math.max(w, h);
          w = Math.round(w * k); h = Math.round(h * k);
        }
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        resolve(cv.toDataURL('image/jpeg', 0.82));
      };
      img.src = r.result;
    };
    r.readAsDataURL(file);
  });
}

async function handleFiles(fileList) {
  for (const f of fileList || []) {
    if (f.type.startsWith('image/')) {
      const dataUrl = await compressImageFile(f);
      pendingAtts.push({ type: 'image', name: f.name || 'image.jpg', dataUrl });
    } else if (f.size < 250000) {
      const text = await f.text();
      pendingAtts.push({ type: 'text', name: f.name || 'file.txt', text: text.slice(0, 18000) });
    }
  }
  renderAttStrip();
}

const compBox = $('composerBox');
compBox.addEventListener('dragover', e => { e.preventDefault(); compBox.classList.add('drag'); });
compBox.addEventListener('dragleave', () => compBox.classList.remove('drag'));
compBox.addEventListener('drop', e => { e.preventDefault(); compBox.classList.remove('drag'); handleFiles(e.dataTransfer.files); });
$('chatInput').addEventListener('paste', e => {
  const items = e.clipboardData?.items || [];
  const imgs = [];
  for (const it of items) { if (it.type.startsWith('image/')) imgs.push(it.getAsFile()); }
  if (imgs.length) handleFiles(imgs);
});

let speechRec = null;
function toggleMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { showToast('SpeechRecognition not supported in this browser — type or attach audio instead.'); return; }
  if (speechRec) { speechRec.stop(); speechRec = null; $('micBtn').classList.remove('recording'); return; }
  speechRec = new SR();
  speechRec.lang = 'en-US';
  speechRec.onresult = ev => {
    const txt = ev.results?.[0]?.[0]?.transcript || '';
    if (txt) $('chatInput').value = ($('chatInput').value ? $('chatInput').value + ' ' : '') + txt;
  };
  speechRec.onend = () => { speechRec = null; $('micBtn').classList.remove('recording'); };
  $('micBtn').classList.add('recording');
  speechRec.start();
}

function quickPrompt(txt, agentOn) {
  if (agentOn !== undefined && chatAgentic !== agentOn) toggleAgentic();
  $('chatInput').value = txt;
  sendChat();
}

function stopChat() {
  if (chatAbort) { chatAbort.abort(); chatAbort = null; }
  $('stopBtn').style.display = 'none';
  $('sendBtn').disabled = false;
}

async function genChatImage(explicitPrompt) {
  const prompt = explicitPrompt || $('chatInput').value.trim();
  if (!prompt) {
    showToast('Enter an image prompt first, then click Image.');
    $('chatInput').focus();
    return;
  }
  if (!$('token').value.trim()) { showToast('Enter your Gateway Token in the top bar first'); $('quickTok').focus(); return; }
  $('chatInput').value = '';
  const c = currentChat();
  c.messages.push({ role: 'user', content: '/img ' + prompt });
  c.messages.push({ role: 'assistant', content: 'Generating image...', meta: 'pics' });
  renderMessages();
  const r = await fetch('/v1/pics', { method: 'POST', headers: headers(), body: JSON.stringify({ prompt }) });
  const j = await r.json();
  const last = c.messages[c.messages.length - 1];
  if (r.ok && j.data?.[0]?.b64_json) {
    last.images = ['data:' + (j.data[0].mime_type || 'image/png') + ';base64,' + j.data[0].b64_json];
    last.content = prompt;
    last.meta = (r.headers.get('x-gateway-provider') || 'pics') + '/' + (r.headers.get('x-gateway-model') || '');
  } else {
    last.content = 'Image error: ' + (j.error?.message || r.status);
  }
  saveChats();
  renderMessages();
}

async function sendChat() {
  const txt = $('chatInput').value.trim();
  if (!txt && !pendingAtts.length) return;
  if (!$('token').value.trim()) { showToast('⚠️ Enter your Gateway Token in the top bar first!'); $('quickTok').focus(); return; }
  if (txt.startsWith('/img ')) { return genChatImage(txt.slice(5).trim()); }

  const atts = pendingAtts.splice(0);
  renderAttStrip();
  $('chatInput').value = '';

  const textAttachments = atts.filter(a => a.type === 'text').map(a => '\\n\\n[File: ' + a.name + ']\\n' + a.text).join('');
  const imageUrls = atts.filter(a => a.type === 'image').map(a => a.dataUrl);
  const combinedText = (txt + textAttachments).trim() || 'Analyze the attached image.';

  const c = currentChat();
  if (c.title === 'New Chat') c.title = (txt || atts[0]?.name || 'Chat').slice(0, 32);
  c.messages.push({ role: 'user', content: combinedText, images: imageUrls });
  const asstMsg = { role: 'assistant', content: '...', meta: 'thinking...' };
  c.messages.push(asstMsg);
  renderSidebar();
  renderMessages();

  const apiMsgs = c.messages.slice(0, -1).map(m => {
    if (m.role === 'user' && m.images?.length) {
      return {
        role: 'user',
        content: [{ type: 'text', text: m.content }, ...m.images.map(u => ({ type: 'image_url', image_url: { url: u } }))]
      };
    }
    return { role: m.role, content: m.content };
  });

  const model = $('chatModel').value || 'auto';
  const persona = $('chatPersona').value || 'kawaii';
  const skill = $('chatSkill').value;
  chatAbort = new AbortController();
  $('stopBtn').style.display = 'inline-flex';
  $('sendBtn').disabled = true;

  try {
    const useAgent = chatAgentic && !imageUrls.length;
    if (chatResearch && !imageUrls.length) {
      asstMsg.meta = 'deep research (plan -> search -> cite)...';
      renderMessages();
      const r = await fetch('/v1/research', {
        method: 'POST',
        headers: headers(),
        signal: chatAbort.signal,
        body: JSON.stringify({ question: combinedText, maxRounds: 2, sourcesPerRound: 4 })
      });
      const j = await r.json();
      if (!r.ok) {
        asstMsg.content = 'Research error (' + r.status + '): ' + (j.error?.message || j.error || r.status);
      } else {
        const srcs = (j.sources || []).map((s, i) => '[' + (i + 1) + '] ' + (s.title || s.url) + ' — ' + s.url).join('\\n');
        asstMsg.content = (j.markdownReport || j.summary || '') + (srcs ? '\\n\\nSources:\\n' + srcs : '');
        asstMsg.meta = 'research · ' + (j.provider || '-') + '/' + (j.model || '-') + ' · ' + (j.sources?.length || 0) + ' source(s)';
      }
    } else if (useAgent) {
      asstMsg.meta = 'agentic web/mcp...';
      renderMessages();
      const r = await fetch('/v1/agent/run', {
        method: 'POST',
        headers: headers(),
        signal: chatAbort.signal,
        body: JSON.stringify({
          messages: apiMsgs,
          group: 'agent',
          ...(skill !== 'auto' ? { skill } : {}),
          max_steps: 5
        })
      });
      const j = await r.json();
      if (!r.ok) {
        asstMsg.content = 'Error (' + r.status + '): ' + (j.error?.message || JSON.stringify(j));
      } else {
        const traceTxt = (j.toolTrace || []).map(t => '\\x60' + t.tool + '\\x60 (' + t.durationMs + 'ms)').join(' · ');
        asstMsg.content = (traceTxt ? traceTxt + '\\n\\n' : '') + (j.reply || '');
        asstMsg.meta = (j.provider || '-') + '/' + (j.model || '-') + ' · ' + (j.steps || 1) + ' step(s)';
      }
    } else {
      const r = await fetch('/v1/chat/completions', {
        method: 'POST',
        headers: headers(),
        signal: chatAbort.signal,
        body: JSON.stringify({
          model,
          persona,
          ...(skill !== 'auto' ? { skill } : {}),
          stream: true,
          messages: apiMsgs
        })
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        asstMsg.content = 'Error (' + r.status + '): ' + (j.error?.message || r.status);
      } else {
        asstMsg.content = '';
        let thinkBuf = '';
        asstMsg.meta = (r.headers.get('x-gateway-provider') || '-') + '/' + (r.headers.get('x-gateway-model') || '-');
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split('\\n');
          buf = lines.pop() || '';
          for (const raw of lines) {
            const line = raw.trim();
            if (!line.startsWith('data:')) continue;
            const p = line.slice(5).trim();
            if (p === '[DONE]') break;
            let ch; try { ch = JSON.parse(p); } catch { continue; }
            const d = ch.choices?.[0]?.delta;
            if (!d) continue;
            if (d.reasoning || d.reasoning_content) thinkBuf += (d.reasoning || d.reasoning_content);
            if (d.content) asstMsg.content = (thinkBuf ? '<think>' + thinkBuf + '</think>\\n' : '') + asstMsg.content.replace(/<think>[\\s\\S]*?<\\/think>\\n?/i, '') + d.content;
            renderMessages();
          }
        }
        if (!asstMsg.content && thinkBuf) asstMsg.content = thinkBuf;
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') asstMsg.content = 'Error: ' + err.message;
  } finally {
    chatAbort = null;
    $('stopBtn').style.display = 'none';
    $('sendBtn').disabled = false;
    saveChats();
    renderMessages();
  }
}

async function loadChatDropdowns() {
  if (!$('token').value.trim()) return;
  try {
    const [mr, sr] = await Promise.all([
      fetch('/v1/models', { headers: headers() }),
      fetch('/v1/skills', { headers: headers() })
    ]);
    if (mr.ok) {
      const mj = await mr.json();
      const opts = (mj.data || []).slice(0, 120).map(m =>
        '<option value="' + escHtml(m.id) + '">' + escHtml(m.id === 'auto' ? 'auto (Smart Router)' : m.id) + '</option>'
      ).join('');
      if (opts) $('chatModel').innerHTML = opts;
    }
    if (sr.ok) {
      const sj = await sr.json();
      $('chatSkill').innerHTML = '<option value="auto">Auto Skill</option>' + (sj.skills || []).map(s =>
        '<option value="' + escHtml(s.id) + '">' + escHtml(s.id + ' — ' + s.name) + '</option>'
      ).join('');
    }
  } catch {}
}

renderSidebar();
renderMessages();
loadChatDropdowns();
</script>
</body>
</html>`;
}
