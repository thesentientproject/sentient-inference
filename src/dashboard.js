export function renderDashboardHTML(initialTab = 'chat') {
  const startChat = initialTab !== 'studio';
  return `<!DOCTYPE html>
<html lang="en" data-theme="aurora">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#080c17">
<link rel="icon" type="image/png" href="https://thesentientproject.github.io/assets/favicon.png">
<link rel="apple-touch-icon" href="https://thesentientproject.github.io/assets/avatar-dark.png">
<link rel="manifest" href="/manifest.webmanifest">
<title>Sentient AI — Unified Gateway &amp; Cloud Control Studio</title>
<style>
  :root, html[data-theme="aurora"] {
    --bg: #070b15; --bg-glow: radial-gradient(circle at 18% 8%, rgba(243,128,32,.14), transparent 45%), radial-gradient(circle at 86% 12%, rgba(124,58,237,.16), transparent 48%);
    --panel: #0d1425; --card: rgba(18, 26, 48, 0.88); --surface: #141d35; --surface-2: #0a1020; --surface-hover: #1b2747;
    --code-bg: #060a14; --topbar-bg: rgba(13,20,37,.84); --border: rgba(148,163,184,.2);
    --text: #eef2ff; --heading: #ffffff; --muted: #93a3cc;
    --accent: #f38020; --accent2: #7c3aed; --accent-ink: #111111;
    --user-bubble: linear-gradient(135deg, #2563eb, #4f46e5); --user-ink: #ffffff;
    --ok: #22c55e; --bad: #ef4444; --shadow: 0 10px 30px rgba(0,0,0,.35);
  }
  html[data-theme="cyber"] {
    --bg: #04070e; --bg-glow: radial-gradient(circle at 20% 0%, rgba(6,182,212,.18), transparent 45%), radial-gradient(circle at 85% 90%, rgba(236,72,153,.14), transparent 45%);
    --panel: #080f1e; --card: rgba(11, 18, 34, 0.9); --surface: #0f1b33; --surface-2: #060b16; --surface-hover: #15284a;
    --code-bg: #03060c; --topbar-bg: rgba(8,15,30,.86); --border: rgba(34,211,238,.24);
    --text: #e0f7ff; --heading: #ffffff; --muted: #7cb3c9;
    --accent: #06b6d4; --accent2: #ec4899; --accent-ink: #041017;
    --user-bubble: linear-gradient(135deg, #0891b2, #6366f1); --user-ink: #ffffff;
    --ok: #22c55e; --bad: #f43f5e; --shadow: 0 10px 32px rgba(0,0,0,.45);
  }
  html[data-theme="sakura"] {
    --bg: #0f0815; --bg-glow: radial-gradient(circle at 18% 12%, rgba(244,114,182,.18), transparent 48%), radial-gradient(circle at 84% 8%, rgba(167,139,250,.15), transparent 44%);
    --panel: #170e21; --card: rgba(28, 17, 40, 0.88); --surface: #251736; --surface-2: #120b1a; --surface-hover: #33204a;
    --code-bg: #0b0610; --topbar-bg: rgba(23,14,33,.86); --border: rgba(244,114,182,.24);
    --text: #fdf2f8; --heading: #ffffff; --muted: #caa3c7;
    --accent: #f472b6; --accent2: #a78bfa; --accent-ink: #1a0714;
    --user-bubble: linear-gradient(135deg, #ec4899, #8b5cf6); --user-ink: #ffffff;
    --ok: #34d399; --bad: #fb7185; --shadow: 0 10px 30px rgba(0,0,0,.38);
  }
  html[data-theme="emerald"] {
    --bg: #040d0b; --bg-glow: radial-gradient(circle at 15% 10%, rgba(16,185,129,.16), transparent 46%), radial-gradient(circle at 85% 20%, rgba(56,189,248,.12), transparent 46%);
    --panel: #071612; --card: rgba(11, 29, 24, 0.9); --surface: #102a23; --surface-2: #06120f; --surface-hover: #173c32;
    --code-bg: #030a08; --topbar-bg: rgba(7,22,18,.86); --border: rgba(52,211,153,.22);
    --text: #ecfdf5; --heading: #ffffff; --muted: #82baa7;
    --accent: #10b981; --accent2: #38bdf8; --accent-ink: #03150e;
    --user-bubble: linear-gradient(135deg, #059669, #0284c7); --user-ink: #ffffff;
    --ok: #34d399; --bad: #f87171; --shadow: 0 10px 30px rgba(0,0,0,.4);
  }
  html[data-theme="daylight"] {
    --bg: #f3f6fc; --bg-glow: radial-gradient(circle at 18% 8%, rgba(79,70,229,.08), transparent 45%), radial-gradient(circle at 85% 10%, rgba(243,128,32,.08), transparent 45%);
    --panel: #ffffff; --card: rgba(255, 255, 255, 0.92); --surface: #edf2fb; --surface-2: #f8fafd; --surface-hover: #e2e9f7;
    --code-bg: #0f172a; --topbar-bg: rgba(255,255,255,.88); --border: rgba(15,23,42,.12);
    --text: #0f172a; --heading: #090d16; --muted: #556482;
    --accent: #4f46e5; --accent2: #f38020; --accent-ink: #ffffff;
    --user-bubble: linear-gradient(135deg, #4f46e5, #2563eb); --user-ink: #ffffff;
    --ok: #16a34a; --bad: #dc2626; --shadow: 0 8px 24px rgba(15,23,42,.08);
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: var(--bg); background-image: var(--bg-glow); background-attachment: fixed; color: var(--text); line-height: 1.5; -webkit-text-size-adjust: 100%; }
  .shell { display: flex; height: 100vh; height: 100dvh; overflow: hidden; padding-top: env(safe-area-inset-top); padding-left: env(safe-area-inset-left); padding-right: env(safe-area-inset-right); }
  .sidebar { width: clamp(240px, 21vw, 290px); background: var(--panel); border-right: 1px solid var(--border); display: flex; flex-direction: column; flex-shrink: 0; transition: transform .22s ease, margin-left .22s ease; z-index: 40; }
  body.sb-collapsed .sidebar { margin-left: calc(-1 * clamp(240px, 21vw, 290px)); }
  .sb-backdrop { display: none; position: fixed; inset: 0; background: rgba(0,0,0,.5); backdrop-filter: blur(2px); z-index: 35; }
  .sb-backdrop.open { display: block; }
  .sb-head { padding: 14px; border-bottom: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .brand { font-weight: 700; font-size: 0.96rem; display: flex; align-items: center; gap: 6px; color: var(--heading); }
  .sb-list { flex: 1; overflow-y: auto; padding: 10px; }
  .chat-item { padding: 8px 10px; border-radius: 10px; cursor: pointer; font-size: 0.84rem; color: var(--muted); display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 4px; transition: background .15s; }
  .chat-item:hover, .chat-item.active { background: var(--surface-hover); color: var(--heading); }
  .chat-item span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sb-foot { padding: 10px; padding-bottom: max(10px, env(safe-area-inset-bottom)); border-top: 1px solid var(--border); font-size: 0.78rem; color: var(--muted); }
  .main { flex: 1; display: flex; flex-direction: column; min-width: 0; height: 100%; overflow: hidden; }
  .topbar { min-height: 52px; padding: 6px 14px; border-bottom: 1px solid var(--border); background: var(--topbar-bg); backdrop-filter: blur(12px); display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-shrink: 0; flex-wrap: nowrap; }
  .nav-tabs { display: flex; gap: 6px; flex-shrink: 0; }
  .tab-btn { margin: 0; padding: 6px 11px; border-radius: 9px; border: 1px solid var(--border); background: var(--surface); color: var(--muted); font-size: 0.82rem; font-weight: 600; cursor: pointer; white-space: nowrap; }
  .tab-btn.active { background: linear-gradient(135deg, var(--accent), var(--accent2)); color: var(--accent-ink); border-color: transparent; }
  .top-right { display: flex; gap: 6px; align-items: center; min-width: 0; }
  .top-right select { width: auto; padding: 5px 8px; font-size: 0.78rem; background: var(--surface); }
  .ui-toast { display: none; padding: 7px 14px; font-size: 0.8rem; background: var(--surface); border-bottom: 1px solid var(--accent); color: var(--heading); text-align: center; }
  .ui-toast.show { display: block; }
  .chat-view { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .ctrl-bar { padding: 8px 14px; border-bottom: 1px solid var(--border); background: var(--surface-2); display: flex; gap: 8px; flex-wrap: wrap; align-items: center; flex-shrink: 0; }
  .ctrl-bar select { width: auto; max-width: 210px; padding: 5px 9px; font-size: 0.8rem; background: var(--surface); flex-shrink: 0; }
  .pill-toggle { display: inline-flex; align-items: center; gap: 5px; font-size: 0.8rem; padding: 5px 10px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); color: var(--text); cursor: pointer; margin: 0; white-space: nowrap; flex-shrink: 0; }
  .pill-toggle.on { border-color: var(--ok); background: rgba(34,197,94,.16); color: var(--ok); }
  .msgs { flex: 1; overflow-y: auto; padding: clamp(12px, 2vw, 22px) clamp(10px, 2vw, 20px); display: flex; flex-direction: column; gap: 14px; }
  .msg-row { max-width: clamp(580px, 72vw, 940px); width: 100%; margin: 0 auto; display: flex; flex-direction: column; }
  .msg-row.user { align-items: flex-end; }
  .bubble { padding: 11px 14px; border-radius: 15px; font-size: 0.94rem; max-width: 92%; word-break: break-word; box-shadow: var(--shadow); }
  .msg-row.user .bubble { background: var(--user-bubble); color: var(--user-ink); border-bottom-right-radius: 4px; }
  .msg-row.assistant .bubble { background: var(--card); border: 1px solid var(--border); border-bottom-left-radius: 4px; width: 100%; }
  .welcome-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 8px; margin-top: 10px; }
  .welcome-chip { text-align: left; margin: 0; padding: 8px 10px; border-radius: 10px; background: var(--surface); border: 1px solid var(--border); color: var(--text); font-size: 0.8rem; cursor: pointer; }
  .welcome-chip:hover { border-color: var(--accent); background: var(--surface-hover); }
  .msg-meta { font-size: 0.74rem; color: var(--muted); margin-top: 5px; display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .msg-meta button { margin: 0; padding: 2px 8px; font-size: 0.72rem; background: var(--surface); color: var(--muted); border: 1px solid var(--border); }
  .think-box { background: var(--surface-2); border: 1px dashed var(--border); border-radius: 8px; padding: 6px 10px; margin-bottom: 8px; font-size: 0.8rem; color: var(--muted); }
  .code-wrap { position: relative; margin: 8px 0; }
  .code-actions { position: absolute; top: 6px; right: 6px; display: flex; gap: 4px; z-index: 2; }
  .code-copy { margin: 0; padding: 2px 8px; font-size: 0.72rem; background: var(--surface); color: var(--heading); border: 1px solid var(--border); cursor: pointer; border-radius: 6px; }
  .art-drawer { display: none; position: fixed; top: 0; right: 0; bottom: 0; width: min(640px, 100vw); background: var(--panel); border-left: 1px solid var(--border); z-index: 60; flex-direction: column; box-shadow: -12px 0 40px rgba(0,0,0,.5); }
  .art-drawer.open { display: flex; }
  .art-head { padding: 10px 14px; border-bottom: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--surface-2); }
  .art-body { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .art-frame { flex: 1; width: 100%; border: 0; background: #fff; }
  .art-code { flex: 1; margin: 0; padding: 14px; overflow: auto; background: var(--code-bg); color: #e2e8f0; font-size: 0.82rem; }
  .bubble pre { background: var(--code-bg); color: #e2e8f0; border: 1px solid var(--border); border-radius: 10px; padding: 10px; overflow-x: auto; font-size: 0.82rem; margin: 0; }
  .bubble code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.85em; background: rgba(127,127,127,.14); padding: 1px 5px; border-radius: 4px; }
  .bubble pre code { background: none; padding: 0; color: inherit; }
  .composer-wrap { padding: 10px 14px max(12px, env(safe-area-inset-bottom)); border-top: 1px solid var(--border); background: var(--panel); flex-shrink: 0; }
  .composer { max-width: clamp(580px, 72vw, 940px); margin: 0 auto; background: var(--surface-2); border: 1px solid var(--border); border-radius: 16px; padding: 8px 10px; transition: border-color .15s; }
  .composer:focus-within { border-color: var(--accent); }
  .composer.drag { border-color: var(--accent); background: rgba(243,128,32,.08); }
  .att-strip { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
  .att-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 8px; background: var(--surface); border: 1px solid var(--border); font-size: 0.78rem; }
  .att-chip img { width: 28px; height: 28px; object-fit: cover; border-radius: 4px; }
  .comp-row { display: flex; gap: 6px; align-items: flex-end; }
  .comp-row textarea { min-height: 40px; max-height: 160px; border: 0; background: transparent; padding: 6px 4px; resize: none; flex: 1; outline: none; color: var(--text); }
  .icon-btn { margin: 0; padding: 8px 10px; border-radius: 10px; background: var(--surface); color: var(--text); border: 1px solid var(--border); font-size: 0.86rem; min-height: 36px; display: inline-flex; align-items: center; justify-content: center; }
  .send-btn { margin: 0; padding: 8px 14px; border-radius: 10px; background: var(--accent); color: var(--accent-ink); font-weight: 700; min-height: 36px; }
  .studio-view { flex: 1; overflow-y: auto; padding-bottom: env(safe-area-inset-bottom); }
  .wrap { max-width: 1320px; margin: 0 auto; padding: clamp(12px, 2vw, 22px); }
  h1 { margin: 0 0 6px; font-size: clamp(1.18rem, 2.2vw, 1.5rem); color: var(--heading); display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .badge { font-size: 0.72rem; padding: 3px 9px; border-radius: 999px; background: rgba(243,128,32,.16); color: var(--accent); border: 1px solid var(--border); }
  .sub { color: var(--muted); font-size: 0.86rem; margin-bottom: 14px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 310px), 1fr)); gap: 16px; margin-bottom: 16px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: clamp(12px, 2vw, 18px); box-shadow: var(--shadow); min-width: 0; }
  .card h2 { margin: 0 0 12px; font-size: 1rem; color: var(--heading); }
  label { display: block; font-size: 0.8rem; color: var(--muted); margin: 10px 0 4px; }
  input, select, textarea { width: 100%; padding: 9px 11px; border-radius: 9px; border: 1px solid var(--border); background: var(--surface-2); color: var(--text); font: inherit; font-size: 0.9rem; }
  textarea { min-height: 82px; resize: vertical; }
  button { margin-top: 10px; padding: 8px 13px; border-radius: 9px; border: 0; background: var(--accent); color: var(--accent-ink); font-weight: 600; cursor: pointer; font-size: 0.86rem; }
  button.sec { background: var(--surface); color: var(--text); border: 1px solid var(--border); }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  pre { background: var(--code-bg); color: #e2e8f0; border: 1px solid var(--border); border-radius: 9px; padding: 12px; overflow: auto; font-size: 0.8rem; max-height: 300px; white-space: pre-wrap; word-break: break-word; }
  table { width: 100%; border-collapse: collapse; font-size: 0.83rem; }
  th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-weight: 600; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; }
  .ok { background: var(--ok); } .bad { background: var(--bad); }
  img.preview { max-width: 100%; border-radius: 10px; margin-top: 10px; border: 1px solid var(--border); }

  /* Tablet & Portrait Aspect-Ratio Adaptive Rules */
  @media (max-width: 960px), (max-aspect-ratio: 9/10) {
    body.sb-collapsed .sidebar { margin-left: 0; }
    .sidebar { position: fixed; top: 0; bottom: 0; left: 0; width: min(84vw, 300px); transform: translateX(-100%); box-shadow: none; }
    .sidebar.open { transform: translateX(0); box-shadow: 10px 0 36px rgba(0,0,0,.55); }
    .msg-row, .composer { max-width: 100%; }
  }
  /* Phone Portrait */
  @media (max-width: 640px) {
    .ctrl-bar { flex-wrap: nowrap; overflow-x: auto; -webkit-overflow-scrolling: touch; scrollbar-width: none; padding: 7px 10px; }
    .ctrl-bar::-webkit-scrollbar { display: none; }
    .bubble { max-width: 96%; font-size: 0.92rem; }
    .hide-xs { display: none !important; }
    #quickTok { width: 92px !important; }
    input, textarea, select { font-size: 16px; }
    .tab-btn { padding: 6px 9px; font-size: 0.78rem; }
  }
  /* Short Landscape Phone */
  @media (max-height: 520px) {
    .topbar { min-height: 44px; padding: 4px 10px; }
    .ctrl-bar { padding: 4px 10px; }
    .msgs { padding: 8px 12px; gap: 8px; }
    .composer-wrap { padding: 6px 10px max(6px, env(safe-area-inset-bottom)); }
    .comp-row textarea { min-height: 34px; }
  }
</style>
</head>
<body>
<div id="sbBackdrop" class="sb-backdrop" onclick="closeSidebar()"></div>
<div class="shell">
  <aside id="sidebar" class="sidebar">
    <div class="sb-head">
      <div class="brand">✿ Sentient AI</div>
      <div class="row" style="gap:4px">
        <button class="icon-btn" style="padding:4px 9px" onclick="newChat()">+ New</button>
        <button class="icon-btn" style="padding:4px 8px" title="Close Sidebar" onclick="closeSidebar()">✕</button>
      </div>
    </div>
    <div id="sbChats" class="sb-list"></div>
    <div class="sb-foot">
      <div class="row" style="gap:6px">
        <button class="sec" style="flex:1;margin:0;padding:6px;font-size:0.76rem" onclick="quickPrompt('Fetch and summarize https://news.ycombinator.com', true)">🌐 Browse</button>
        <button class="sec" style="flex:1;margin:0;padding:6px;font-size:0.76rem" onclick="switchTab('studio');$('pubChNum')?.focus()">📚 Publish</button>
      </div>
      <a href="https://sentient-web.pages.dev" target="_blank" rel="noopener noreferrer" style="display:block;margin-top:7px;text-decoration:none"><button class="sec" style="width:100%;margin:0;padding:6px;font-size:0.76rem">✨ Open Sentient WebApp</button></a>
      <div id="sbConn" style="margin-top:8px">Token: checking...</div>
    </div>
  </aside>

  <div class="main">
    <header class="topbar">
      <div class="row" style="gap:6px;flex-wrap:nowrap">
        <button class="icon-btn" title="Toggle Sidebar" onclick="toggleSidebar()">☰</button>
        <div class="nav-tabs">
          <button id="tabChat" class="tab-btn ${startChat ? 'active' : ''}" onclick="switchTab('chat')">💬 <span class="hide-xs">AI </span>Chat</button>
          <button id="tabStudio" class="tab-btn ${startChat ? '' : 'active'}" onclick="switchTab('studio')">⚙️ <span class="hide-xs">Server </span>Studio</button>
        </div>
      </div>
      <div class="top-right">
        <select id="themeSel" title="Theme" onchange="setTheme(this.value)">
          <option value="aurora">🌌 Aurora</option>
          <option value="cyber">💠 Cyber</option>
          <option value="sakura">🌸 Sakura</option>
          <option value="emerald">🌿 Emerald</option>
          <option value="daylight">☀️ Daylight</option>
        </select>
        <input id="quickTok" type="password" placeholder="Token..." style="width:130px;padding:5px 8px;font-size:0.78rem" onchange="$('token').value=this.value;saveToken()">
        <button class="sec" style="margin:0;padding:5px 9px;font-size:0.78rem;white-space:nowrap" onclick="$('token').value=$('quickTok').value||$('token').value;saveToken()">Connect</button>
      </div>
    </header>
    <div id="uiToast" class="ui-toast"></div>

    <section id="chatView" class="chat-view" style="${startChat ? '' : 'display:none'}">
      <div class="ctrl-bar">
        <select id="chatModel" title="Model"><option value="auto">auto (Smart Router)</option></select>
        <select id="chatPersona" title="Persona"><option value="kawaii">✿ Kawaii Jarvis</option><option value="off">Neutral</option></select>
        <select id="chatSkill" title="Skill"><option value="auto">Auto Skill</option></select>
        <button id="btnAgentic" class="pill-toggle on" onclick="toggleAgentic()">🤖 Agent + Web/MCP: ON</button>
        <button id="btnResearch" class="pill-toggle" onclick="toggleResearchMode()">🔬 Deep Research</button>
        <button class="pill-toggle" onclick="genChatImage()">🎨 /img</button>
      </div>
      <div id="chatMsgs" class="msgs"></div>
      <div class="composer-wrap">
        <div id="composerBox" class="composer">
          <div id="attStrip" class="att-strip"></div>
          <div class="comp-row">
            <input id="filePick" type="file" multiple accept="image/*,.txt,.md,.js,.ts,.py,.json,.html,.css,.csv,.log" style="display:none" onchange="handleFiles(this.files)">
            <button class="icon-btn" title="Attach Image or File" onclick="$('filePick').click()">📎</button>
            <button id="micBtn" class="icon-btn" title="Voice Input" onclick="toggleMic()">🎤</button>
            <textarea id="chatInput" placeholder="Message Jarvis ✿ — paste images, drop code files, or share a URL... (Enter to send)" onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();sendChat();}"></textarea>
            <button id="stopBtn" class="icon-btn" style="display:none" onclick="stopChat()">⏹</button>
            <button id="sendBtn" class="send-btn" onclick="sendChat()">Send</button>
          </div>
        </div>
      </div>
    </section>

    <section id="studioView" class="studio-view" style="${startChat ? 'display:none' : ''}">
<div class="wrap">
  <h1>Unified AI Gateway <span class="badge">Cloudflare + Render Hybrid Studio</span></h1>
  <div class="sub">Permanent cloud control panel — manage Whole-Server Policy, Cron Schedules, Smart Pipelines, Evolution, Telegram Bot &amp; Provider Keys.</div>

  <div class="card" style="margin-bottom:16px">
    <div class="row">
      <div style="flex:1;min-width:240px">
        <label style="margin-top:0">Gateway Bearer Token</label>
        <input id="token" type="password" placeholder="Paste GATEWAY_TOKEN (saved locally in this browser)">
      </div>
      <div style="padding-top:18px" class="row">
        <button onclick="saveToken()">Connect</button>
        <button class="sec" onclick="refreshAll()">Refresh Status</button>
        <button class="sec" onclick="triggerSync()">Sync :free Catalog</button>
      </div>
    </div>
    <div id="connMsg" class="sub" style="margin:8px 0 0"></div>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Playground (Chat &amp; Pics)</h2>
      <label>Section / Group</label>
      <select id="group">
        <option value="auto" selected>auto — Smart Auto-Router (Switches by Task)</option>
        <option value="assistant">assistant — General Assistant</option>
        <option value="agent">agent — Agent + Assistant (Tools &amp; Reasoning)</option>
        <option value="coding">coding — Coding Agents (Code &amp; Claude Code)</option>
        <option value="text">text — Fast Text</option>
        <option value="pics">pics — Image Generation (FLUX / Pollinations)</option>
      </select>
      <label>Prompt</label>
      <textarea id="prompt">Write a 3-line TypeScript binary search function.</textarea>
      <div class="row">
        <button onclick="runTest()">Send Request</button>
      </div>
      <div id="testMeta" class="sub" style="margin-top:8px"></div>
      <pre id="testOut">Ready.</pre>
      <img id="picOut" class="preview" style="display:none" alt="Generated output">
    </div>

    <div class="card">
      <h2>Add / Update Keys in Cloudflare KV</h2>
      <div class="sub" style="margin-bottom:6px">Stored permanently in Cloudflare KV alongside Worker Secrets. One key per line (empty clears KV override).</div>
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
        <option value="opencode">opencode (OpenCode Zen, free pool)</option>
        <option value="kilo">kilo (Kilo Gateway, free pool)</option>
        <option value="pollinations">pollinations (Pollinations keyed + keyless)</option>
        <option value="ovh">ovh (OVH AI Endpoints, keyless + optional key)</option>
        <option value="anyapi">anyapi</option>
      </select>
      <label>API Keys (one per line)</label>
      <textarea id="kvKeys" placeholder="sk-..."></textarea>
      <button onclick="saveKVKeys()">Save to Cloudflare KV</button>
      <pre id="kvOut" style="margin-top:10px">No changes yet.</pre>
    </div>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Virtual Client Keys (Scoped &amp; Rate-Limited)</h2>
      <div class="sub" style="margin-bottom:6px">Create separate keys for OpenCode, Kilo Code, or teammates without sharing your master token.</div>
      <label>Label</label>
      <input id="vtLabel" placeholder="e.g. OpenCode Phone">
      <label>Allowed Groups (comma-separated, blank = all)</label>
      <input id="vtGroups" placeholder="coding,agent,assistant,text">
      <label>RPM Limit</label>
      <input id="vtRpm" type="number" value="60">
      <button onclick="createVToken()">Create Virtual Key</button>
      <pre id="vtOut" style="margin-top:10px">No token created in this session.</pre>
      <div id="vtList" class="sub" style="margin-top:8px"></div>
    </div>

    <div class="card">
      <h2>1-Click IDE &amp; MCP Config Snippets</h2>
      <div class="sub" style="margin-bottom:6px">Uses this server URL and the token entered above.</div>
      <div class="row">
        <button class="sec" onclick="showCfg('opencode')">OpenCode</button>
        <button class="sec" onclick="showCfg('claude')">Claude Code</button>
        <button class="sec" onclick="showCfg('continue')">Continue</button>
        <button class="sec" onclick="showCfg('mcp')">Remote MCP</button>
      </div>
      <pre id="cfgOut" style="margin-top:10px">Click a preset above to generate config.</pre>
    </div>
  </div>

  <div class="card" style="margin-bottom:16px">
    <h2>Webhook &amp; Telegram Alerts (401/402 &amp; Model Updates)</h2>
    <div class="grid" style="margin-bottom:0">
      <div>
        <label style="margin-top:0">Discord / Slack / Webhook URL</label>
        <input id="alWebhook" placeholder="https://discord.com/api/webhooks/...">
      </div>
      <div>
        <label style="margin-top:0">Telegram Bot Token</label>
        <input id="alTgTok" type="password" placeholder="123456:ABC...">
        <label>Telegram Chat ID</label>
        <input id="alTgChat" placeholder="e.g. 123456789">
      </div>
    </div>
    <div class="row">
      <button onclick="saveAlerts()">Save Alert Settings</button>
      <button class="sec" onclick="testAlert()">Send Test Alert</button>
      <button onclick="activateTelegramBotUI()">Activate 2-Way Telegram Bot Webhook</button>
    </div>
    <pre id="alOut" style="margin-top:10px">Alerts not configured.</pre>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Cloud Skills Registry (skills:v1)</h2>
      <div class="sub" style="margin-bottom:6px">Use any skill via <code>"model": "skill:&lt;id&gt;"</code>, MCP prompts/resources, or <code>/v1/agent/run</code>.</div>
      <label>Skill ID</label>
      <input id="skId" placeholder="e.g. nextjs-expert">
      <label>Preferred Group</label>
      <select id="skGroup"><option value="coding">coding</option><option value="agent">agent</option><option value="assistant">assistant</option></select>
      <label>System Instructions</label>
      <textarea id="skPrompt" placeholder="You are an expert in..."></textarea>
      <button onclick="saveSkillUI()">Save Cloud Skill</button>
      <div id="skList" class="sub" style="margin-top:10px"></div>
    </div>

    <div class="card">
      <h2>Remote MCP Server Hub (mcps:v1)</h2>
      <div class="sub" style="margin-bottom:6px">Register public <code>https://</code> MCP servers for autonomous execution via <code>POST /v1/agent/run</code>.</div>
      <label>MCP Server ID</label>
      <input id="mcpId" placeholder="e.g. docs-mcp">
      <label>Remote MCP URL (https://)</label>
      <input id="mcpUrl" placeholder="https://example.com/mcp">
      <label>Optional Bearer Token</label>
      <input id="mcpTok" type="password" placeholder="Optional">
      <button onclick="saveMcpUI()">Register Remote MCP</button>
      <div id="mcpList" class="sub" style="margin-top:10px"></div>
    </div>
  </div>

  <div class="card" style="margin-bottom:16px">
    <h2>Whole-Server Manager &amp; Live Control Plane</h2>
    <div class="sub" style="margin-bottom:8px">Master switches controlling every server subsystem, routing strategy, safety guardrails, endpoints, and instant maintenance actions.</div>
    <div class="grid" style="margin-bottom:8px">
      <div>
        <label>Server Routing Mode</label>
        <select id="mgrRoutingMode">
          <option value="adaptive">adaptive — Balanced EWMA Latency + Success</option>
          <option value="fastest">fastest — Aggressively Lowest Latency First</option>
          <option value="resilient">resilient — Highest Reliability / Success Rate First</option>
          <option value="quality">quality — Curated Frontier Order</option>
        </select>
        <label>Default Persona &amp; Auto-Skills</label>
        <div class="row">
          <select id="mgrPersona" style="flex:1"><option value="kawaii">kawaii (Cute &amp; Smart ✿)</option><option value="off">off (Neutral)</option></select>
          <select id="mgrAutoSkills" style="flex:1"><option value="true">Auto-Skills: ON</option><option value="false">Auto-Skills: OFF</option></select>
        </div>
        <label>Disabled Providers (comma-separated, e.g. puter,workers_ai)</label>
        <input id="mgrDisabledProv" placeholder="none">
        <label>Provider Priority Boost (comma-separated, e.g. groq,cohere)</label>
        <input id="mgrPriorityProv" placeholder="auto">
      </div>
      <div>
        <label>Global RPM Limit (0 = unlimited) / Timeout ms / Max Candidates</label>
        <div class="row">
          <input id="mgrGlobalRpm" type="number" value="0" placeholder="Global RPM" style="flex:1">
          <input id="mgrTimeoutMs" type="number" value="60000" placeholder="Timeout ms" style="flex:1">
          <input id="mgrMaxCands" type="number" value="12" placeholder="Max Cands" style="flex:1">
        </div>
        <label>Global Flags (checked = active)</label>
        <div class="row" style="gap:12px;font-size:0.83rem;margin-top:4px">
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="mgrMaint" type="checkbox" style="width:auto"> Maintenance Mode</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="mgrForceAuto" type="checkbox" style="width:auto"> Force Auto Mode</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="mgrEdgeCache" type="checkbox" checked style="width:auto"> Edge Cache</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="mgrSemCache" type="checkbox" checked style="width:auto"> Semantic Cache</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="mgrRedact" type="checkbox" checked style="width:auto"> Secret Redact</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="mgrVerified" type="checkbox" checked style="width:auto"> Verified Tools Gate</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="mgrLowReason" type="checkbox" checked style="width:auto"> Fast Thinking</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="mgrAutoSwap" type="checkbox" checked style="width:auto"> Auto-Swap Exhausted Pinned</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="mgrWarmBaton" type="checkbox" checked style="width:auto"> Warm-Baton Spreader</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="mgrAdaptiveRunway" type="checkbox" checked style="width:auto"> Adaptive Runway</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="mgrStreamShield" type="checkbox" checked style="width:auto"> Stream Shield</label>
        </div>
        <label>Enabled Endpoints</label>
        <div class="row" style="gap:10px;font-size:0.82rem;margin-top:4px">
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="ep_chat" type="checkbox" checked style="width:auto"> chat</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="ep_anthropic" type="checkbox" checked style="width:auto"> anthropic</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="ep_responses" type="checkbox" checked style="width:auto"> responses</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="ep_agent" type="checkbox" checked style="width:auto"> agent</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="ep_pipelines" type="checkbox" checked style="width:auto"> pipelines</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="ep_mcp" type="checkbox" checked style="width:auto"> mcp</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="ep_pics" type="checkbox" checked style="width:auto"> pics</label>
          <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="ep_videos" type="checkbox" checked style="width:auto"> videos</label>
        </div>
      </div>
    </div>
    <div class="row">
      <button onclick="saveManagerUI()">Apply Whole-Server Policy</button>
      <button class="sec" onclick="mgrAction('clear_cooldowns')">Clear All Cooldowns</button>
      <button class="sec" onclick="mgrAction('clear_dead_models')">Reset Dead Models</button>
      <button class="sec" onclick="mgrAction('clear_sticky_sessions')">Clear Sticky Pins</button>
      <button class="sec" onclick="mgrAction('flush_cache')">Flush Edge Cache</button>
      <button class="sec" onclick="mgrAction('reset_telemetry')">Reset Telemetry</button>
    </div>
    <pre id="mgrOut" style="margin-top:10px">Manager synced.</pre>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Smart Pipeline Runner</h2>
      <div class="sub" style="margin-bottom:6px">Execute multi-stage pipelines (parallel branches, skill chaining, structured JSON &amp; agents).</div>
      <label>Pipeline</label>
      <select id="pipeSelect"></select>
      <label>Input Prompt / Payload</label>
      <textarea id="pipeInput" placeholder="Enter code, feature idea, or problem to run through multi-stage pipeline..."></textarea>
      <button onclick="runPipelineUI()">Run Smart Pipeline</button>
      <div id="pipeMeta" class="sub" style="margin-top:8px"></div>
      <pre id="pipeOut" style="margin-top:8px">Ready.</pre>
    </div>

    <div class="card">
      <h2>Create / Manage Custom Pipelines</h2>
      <div class="sub" style="margin-bottom:6px">Save custom multi-stage workflows in Cloudflare KV (supports <code>llm</code>, <code>parallel</code>, <code>json</code>, <code>agent</code>).</div>
      <label>Pipeline ID</label>
      <input id="pipeNewId" placeholder="e.g. pr-release-check">
      <label>Pipeline Name</label>
      <input id="pipeNewName" placeholder="PR Release Readiness">
      <label>Steps JSON</label>
      <textarea id="pipeNewSteps">[{"id":"s1","type":"llm","group":"coding","skill":"code-review","promptTemplate":"Summarize risks in:\n{{input}}"},{"id":"s2","type":"json","group":"agent","promptTemplate":"Output JSON {ready:boolean,notes:string} from:\n{{prev}}"}]</textarea>
      <button onclick="savePipelineUI()">Save Pipeline</button>
      <div id="pipeList" class="sub" style="margin-top:10px"></div>
    </div>
  </div>

  <div class="card" style="margin-bottom:16px">
    <h2>Evolution, Feature Synthesizer &amp; Client Sync (<code>evolution:v1</code>)</h2>
    <div class="sub" style="margin-bottom:8px">Synchronizes tool telemetry, promotes/quarantines models safely, synthesizes new Skills/Pipelines via AI into staging, and exports live client sync bundles.</div>
    <div id="evoSummary" class="sub" style="margin-bottom:8px">Connect to inspect evolution state.</div>
    <label>Goal / Capability to Synthesize (Skill or Multi-Stage Pipeline)</label>
    <div class="row">
      <input id="evoGoal" placeholder="e.g. Kubernetes YAML validator skill, or Novel chapter consistency checker pipeline" style="flex:3;min-width:240px">
      <select id="evoKind" style="flex:1;min-width:130px"><option value="auto">auto</option><option value="skill">skill</option><option value="pipeline">pipeline</option></select>
    </div>
    <div class="row">
      <button onclick="synthesizeUI()">Synthesize Feature</button>
      <button class="sec" onclick="runEvoCycleUI()">Run Evolution Cycle</button>
      <button class="sec" onclick="rollbackEvoUI()">Rollback Snapshot</button>
      <button class="sec" onclick="viewClientSyncUI()">View Client Sync Bundle</button>
    </div>
    <div id="evoStaging" class="sub" style="margin-top:10px"></div>
    <pre id="evoOut" style="margin-top:8px">Ready.</pre>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Render.com Companion &amp; Cron Scheduler</h2>
      <div id="renderInfo" class="sub" style="margin-bottom:6px">Connect to inspect Render companion status.</div>
      <label>Render Service URL (optional override)</label>
      <input id="rbUrl" placeholder="https://ai-gateway-render.onrender.com">
      <div class="row" style="gap:10px;font-size:0.82rem;margin-top:6px">
        <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="rbKeepWarm" type="checkbox" checked style="width:auto"> Keep-Warm (10m)</label>
        <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="rbOffPipe" type="checkbox" checked style="width:auto"> Offload Pipelines</label>
        <label style="margin:0;display:inline-flex;align-items:center;gap:4px"><input id="rbOffAgent" type="checkbox" checked style="width:auto"> Offload Deep Agents</label>
      </div>
      <div class="row">
        <button onclick="saveRenderBridgeUI()">Save Render Bridge</button>
        <button class="sec" onclick="pingRenderUI()">Ping /health</button>
        <button class="sec" onclick="probeRenderUI()">Run 26-Provider Probe</button>
      </div>
      <label>Add Recurring Cron Job (KV <code>schedules:v1</code>)</label>
      <div class="row">
        <input id="scId" placeholder="job-id" style="flex:1">
        <select id="scType" style="flex:1"><option value="novel_publish_prep">novel_publish_prep</option><option value="probe_all">probe_all</option><option value="pipeline">pipeline</option><option value="agent">agent</option><option value="evolve_cycle">evolve_cycle</option></select>
        <input id="scDaily" placeholder="UTC HH:MM (e.g. 11:45)" style="flex:1">
      </div>
      <input id="scInput" placeholder="Chapter title/notes or prompt..." style="margin-top:6px">
      <button class="sec" onclick="saveScheduleUI()">Save Cron Schedule</button>
      <div id="scList" class="sub" style="margin-top:8px"></div>
    </div>

    <div class="card">
      <h2>Novel Publish-Prep Pack (Royal Road / ScribbleHub / Inkstone)</h2>
      <div class="sub" style="margin-bottom:6px">Polishes chapter text and generates ready-to-paste Royal Road HTML, ScribbleHub, Inkstone &amp; announcement posts (ban-safe, zero bot login).</div>
      <div class="row">
        <input id="pubChNum" type="number" placeholder="Ch #" style="width:90px">
        <input id="pubTitle" placeholder="Chapter Title" style="flex:1">
      </div>
      <label>Chapter Content / Draft</label>
      <textarea id="pubContent" placeholder="Paste chapter text here..."></textarea>
      <div class="row">
        <button onclick="genPublishPackUI()">Generate Publish Pack</button>
        <button class="sec" onclick="copyPackField('royalRoadHtml')">Copy Royal Road HTML</button>
        <button class="sec" onclick="copyPackField('announcementPost')">Copy Teaser</button>
      </div>
      <pre id="pubOut" style="margin-top:8px">No publish packs generated yet.</pre>
    </div>
  </div>

  <div class="card" style="margin-bottom:16px">
    <h2>Coding Agents Setup (OpenCode · Claude Code · Codex · Cursor/Cline · Aider)</h2>
    <div class="sub" style="margin-bottom:8px">Copy-ready configs synced from <code>/v1/sync/clients</code>. Uses your gateway endpoint and free-only routing automatically.</div>
    <div class="row" style="margin-bottom:8px">
      <button class="sec" onclick="loadAgentConfigsUI()">Load Config Snippets</button>
    </div>
    <pre id="agentConfigsOut">Click "Load Config Snippets" after connecting your token.</pre>
  </div>

  <div class="card" style="margin-bottom:16px">
    <h2>Quota Manager &amp; Saver</h2>
    <div id="quotaInfo" class="sub">Loading quota state...</div>
    <div class="row">
      <button onclick="toggleQuotaSaver(true)">Enable Quota Saver</button>
      <button class="sec" onclick="toggleQuotaSaver(false)">Disable Quota Saver</button>
      <button class="sec" onclick="runCanaryHealerUI()">Run Canary Healer</button>
      <button class="sec" onclick="recommendCodingModelUI()">Check Live Runway</button>
    </div>
    <pre id="quotaCanaryOut" style="display:none;margin-top:8px"></pre>
  </div>

  <div class="card" style="margin-bottom:16px">
    <h2>Phase 2: Usage Analytics &amp; Health</h2>
    <div id="analyticsInfo" class="sub">Loading analytics...</div>
    <div id="providerHealth" style="margin-top:10px"></div>
    <div id="exhaustionAlerts" style="margin-top:10px"></div>
    <div class="row" style="margin-top:10px">
      <button class="sec" onclick="refreshAnalytics()">Refresh Analytics</button>
      <button class="sec" onclick="checkAlerts()">Check Alerts</button>
    </div>
  </div>

  <div class="card" style="margin-bottom:16px">
    <h2>Telemetry, Debug Logs &amp; Full-Stack Sync</h2>
    <div id="telemetryInfo" class="sub">No telemetry loaded yet.</div>
    <div id="leaderboard" class="sub" style="margin:0 0 10px"></div>
    <div class="row" style="margin-bottom:8px">
      <select id="dbgLevel" style="width:auto" onchange="loadDebugLogsUI()"><option value="all">All Levels</option><option value="error">Errors</option><option value="warn">Warnings</option><option value="info">Info</option></select>
      <select id="dbgSource" style="width:auto" onchange="loadDebugLogsUI()"><option value="all">All Sources</option><option value="edge">Edge</option><option value="render">Render</option><option value="cron">Cron</option><option value="telegram">Telegram</option><option value="sync">Sync</option><option value="watchdog">Watchdog</option></select>
      <button onclick="syncAllStackUI()">🔄 Sync Full Stack</button>
      <button onclick="runWatchdogUI()">🛡 Watcher AI Heal + Evolve</button>
      <button class="sec" onclick="reviveSubsystemsUI('all')">♻ Revive Subsystems</button>
      <button class="sec" onclick="rollbackWatchdogUI()">↩ Rollback</button>
      <button class="sec" onclick="loadDebugLogsUI()">Refresh Logs</button>
      <button class="sec" onclick="flushLogsUI()">Flush Logs</button>
    </div>
    <div id="watchdogInfo" class="sub" style="margin:6px 0 8px">Watchdog heartbeats waiting for connection...</div>
    <pre id="dbgLogsOut">Connect to stream merged Edge + Render + Cron + Telegram logs.</pre>
  </div>

  <div class="card" style="margin-bottom:16px">
    <h2>Recent Requests (Live Audit Log)</h2>
    <div style="overflow:auto">
      <table>
        <thead><tr><th>Time</th><th>Group</th><th>Provider / Model</th><th>Latency</th><th>Flags</th><th>Status</th></tr></thead>
        <tbody id="auditRows"></tbody>
      </table>
    </div>
  </div>

  <div class="card">
    <h2>Live Provider &amp; Binding Health</h2>
    <div id="bindingsInfo" class="sub">Connect with your Gateway Token to load live status.</div>
    <div style="overflow:auto">
      <table>
        <thead><tr><th>Provider</th><th>Active / Total Keys</th><th>KV Keys</th><th>OK / Fail</th><th>Last Status</th></tr></thead>
        <tbody id="statusRows"></tbody>
      </table>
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
  if ($('sbConn')) $('sbConn').textContent = tok ? '✓ Token Connected' : '⚠️ Set Gateway Token';
  if (tok) {
    loadChatDropdowns();
    refreshAll();
    showToast('✓ Connected to Sentient AI Gateway');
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
  showToast(j.ok ? '✓ Full Stack Synchronized' : 'Sync finished with warnings');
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
      const icon = v.status === 'healthy' ? '🟢' : (v.status === 'isolated' ? '🔴' : '🟡');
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
  showToast(j.ok ? ('🛡 Watchdog: ' + ((j.actions || []).length || 0) + ' action(s)') : 'Watchdog finished with warning');
  await refreshAll();
}

async function reviveSubsystemsUI(sub) {
  await fetch('/v1/admin/watchdog/revive', { method: 'POST', headers: headers(), body: JSON.stringify({ subsystem: sub || 'all' }) });
  showToast('♻ Subsystems revived');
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
  aurora: '#080c17',
  cyber: '#04070e',
  sakura: '#0f0815',
  emerald: '#040d0b',
  daylight: '#f3f6fc'
};

function setTheme(name) {
  const t = THEME_META_COLORS[name] ? name : 'aurora';
  document.documentElement.setAttribute('data-theme', t);
  if ($('themeSel')) $('themeSel').value = t;
  const tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.setAttribute('content', THEME_META_COLORS[t]);
  try { localStorage.setItem('gw_theme_v1', t); } catch {}
}

setTheme(localStorage.getItem('gw_theme_v1') || 'aurora');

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

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSidebar(); });

function switchTab(tab) {
  const isChat = tab === 'chat';
  $('chatView').style.display = isChat ? 'flex' : 'none';
  $('studioView').style.display = isChat ? 'none' : 'block';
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
    '<button class="sec" style="margin:0;padding:1px 6px;font-size:0.7rem" onclick="delChat(\\'' + c.id + '\\',event)">×</button></div>'
  ).join('');
  $('sbConn').textContent = $('token').value.trim() ? '✓ Token Connected' : '⚠️ Set Gateway Token';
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
  if (!$('token').value.trim()) { showToast('⚠️ Connect your Gateway Token first!'); return; }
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
    box.innerHTML = '<div class="msg-row assistant"><div class="bubble">Hiii~ I\\'m <b>Jarvis ✿</b> running on your Cloudflare + Render Hybrid Gateway.<br><small style="color:var(--muted)">Adaptive across PC, tablet &amp; phone. Switch 5 themes above, toggle 🤖 Agentic Web Tools, attach images/code files, or launch <a href="https://sentient-web.pages.dev" target="_blank" rel="noopener noreferrer" style="color:var(--accent)">Sentient WebApp</a>!</small>' +
      '<div class="welcome-grid">' +
      '<button class="welcome-chip" onclick="quickPrompt(\\'Fetch and summarize https://news.ycombinator.com\\', true)">🌐 Browse &amp; Summarize Web</button>' +
      '<button class="welcome-chip" onclick="quickPrompt(\\'List active gateway cron schedules and status\\', true)">⏰ Check Cron Schedules</button>' +
      '<button class="welcome-chip" onclick="genChatImage(\\'A sunlit cozy futuristic library overlooking Tokyo twilight, anime art\\')">🎨 /img FLUX Art</button>' +
      '<button class="welcome-chip" onclick="switchTab(\\'studio\\')">⚙️ Open Server Studio</button>' +
      '</div></div></div>';
    return;
  }
  box.innerHTML = c.messages.map((m, idx) => {
    const imgs = (m.images || []).map(u => '<img src="' + u + '" class="preview" style="max-height:220px">').join('');
    const body = m.role === 'user' ? escHtml(m.content).replace(/\\n/g, '<br>') : renderMarkdown(m.content);
    const meta = m.role === 'assistant'
      ? '<div class="msg-meta">' + escHtml(m.meta || '') +
        ' <button onclick="navigator.clipboard?.writeText(chats.find(x=>x.id===activeChatId).messages[' + idx + '].content)">Copy</button>' +
        ' <button onclick="speakText(chats.find(x=>x.id===activeChatId).messages[' + idx + '].content)">🔊 Speak</button></div>'
      : '';
    return '<div class="msg-row ' + m.role + '"><div class="bubble">' + imgs + body + '</div>' + meta + '</div>';
  }).join('');
  box.scrollTop = box.scrollHeight;
}

let chatResearch = false;
function toggleAgentic() {
  chatAgentic = !chatAgentic;
  $('btnAgentic').classList.toggle('on', chatAgentic);
  $('btnAgentic').textContent = chatAgentic ? '🤖 Agent + Web/MCP: ON' : '🤖 Agent + Web/MCP: OFF';
}
function toggleResearchMode() {
  chatResearch = !chatResearch;
  $('btnResearch').classList.toggle('on', chatResearch);
  $('btnResearch').textContent = chatResearch ? '🔬 Deep Research: ON' : '🔬 Deep Research';
}

function renderAttStrip() {
  $('attStrip').innerHTML = pendingAtts.map((a, i) =>
    '<div class="att-chip">' +
    (a.type === 'image' ? '<img src="' + a.dataUrl + '">' : '📄') +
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
  if (speechRec) { speechRec.stop(); speechRec = null; $('micBtn').textContent = '🎤'; return; }
  speechRec = new SR();
  speechRec.lang = 'en-US';
  speechRec.onresult = ev => {
    const txt = ev.results?.[0]?.[0]?.transcript || '';
    if (txt) $('chatInput').value = ($('chatInput').value ? $('chatInput').value + ' ' : '') + txt;
  };
  speechRec.onend = () => { speechRec = null; $('micBtn').textContent = '🎤'; };
  $('micBtn').textContent = '🔴';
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
    showToast('Type an image prompt in the box (or send "/img your idea"), then tap 🎨 /img.');
    $('chatInput').focus();
    return;
  }
  if (!$('token').value.trim()) { showToast('⚠️ Enter your Gateway Token in the top bar first!'); $('quickTok').focus(); return; }
  $('chatInput').value = '';
  const c = currentChat();
  c.messages.push({ role: 'user', content: '/img ' + prompt });
  c.messages.push({ role: 'assistant', content: '🎨 Generating image...', meta: 'FLUX' });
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
        const traceTxt = (j.toolTrace || []).map(t => '🛠 \\x60' + t.tool + '\\x60 (' + t.durationMs + 'ms)').join(' · ');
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
