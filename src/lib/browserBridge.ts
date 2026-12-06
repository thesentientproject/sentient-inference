import { BrowserLogEntry, BrowserNetworkEntry } from "../types";

export interface BrowserSnapshot {
  url: string;
  title: string;
  text: string;
  interactive: Array<{ ref: string; tag: string; label: string; selector: string; value?: string }>;
  links: Array<{ text: string; href: string }>;
}

interface BrowserController {
  getUrl: () => string;
  getLogs: () => BrowserLogEntry[];
  getNetworkLogs: () => BrowserNetworkEntry[];
  navigate: (url: string) => Promise<{ url: string; title: string }>;
  runScript: (reqId: string, script: string) => Promise<unknown>;
}

let activeController: BrowserController | null = null;
const pendingScripts = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

export function registerBrowserController(ctrl: BrowserController | null) {
  activeController = ctrl;
}

export function resolveBrowserMessage(payload: { reqId?: string; ok?: boolean; result?: unknown; error?: string }) {
  if (!payload?.reqId) return false;
  const entry = pendingScripts.get(payload.reqId);
  if (!entry) return false;
  clearTimeout(entry.timer);
  pendingScripts.delete(payload.reqId);
  if (payload.ok === false) {
    entry.reject(new Error(payload.error || "Browser script failed"));
  } else {
    entry.resolve(payload.result);
  }
  return true;
}

export function createPendingBrowserCall(reqId: string, timeoutMs = 12000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingScripts.delete(reqId);
      reject(new Error("Browser action timed out (12s)"));
    }, timeoutMs);
    pendingScripts.set(reqId, { resolve, reject, timer });
  });
}

function requireCtrl(): BrowserController {
  if (!activeController) {
    throw new Error("In-app Browser engine is not mounted yet.");
  }
  return activeController;
}

export async function browserOpenUrl(url: string) {
  const clean = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
  return requireCtrl().navigate(clean);
}

/** Extracts text, links, and browser-use style indexed interactive elements (@e1, @e2...). */
export async function browserReadPage(): Promise<BrowserSnapshot> {
  const ctrl = requireCtrl();
  const reqId = `br_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const js = `
    (function() {
      try {
        var links = Array.from(document.querySelectorAll('a[href]')).slice(0, 25).map(function(a) {
          return { text: (a.innerText || a.textContent || '').trim().slice(0, 60), href: a.href };
        });
        var interactive = [];
        var nodes = document.querySelectorAll('a[href],button,input,textarea,select,[role="button"],[role="link"]');
        var idx = 1;
        for (var i = 0; i < nodes.length && interactive.length < 40; i++) {
          var el = nodes[i];
          var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
          if (rect.width === 0 && rect.height === 0) continue;
          var ref = 'e' + (idx++);
          el.setAttribute('data-sentinel-ref', ref);
          var idSel = el.id ? '#' + el.id : '[data-sentinel-ref="' + ref + '"]';
          var label = (el.placeholder || el.innerText || el.value || el.getAttribute('aria-label') || el.name || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
          interactive.push({
            ref: '@' + ref,
            tag: (el.type ? el.tagName.toLowerCase() + ':' + el.type : el.tagName.toLowerCase()),
            label: label,
            selector: idSel,
            value: typeof el.value === 'string' && el.value ? el.value.slice(0, 50) : undefined
          });
        }
        var text = (document.body && document.body.innerText ? document.body.innerText : '').trim().slice(0, 8000);
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'tool_result',
          reqId: '${reqId}',
          ok: true,
          result: { url: location.href, title: document.title || '', text: text, interactive: interactive, links: links }
        }));
      } catch (e) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'tool_result', reqId: '${reqId}', ok: false, error: String(e) }));
      }
    })(); true;
  `;
  return (await ctrl.runScript(reqId, js)) as BrowserSnapshot;
}

export async function browserClickElement(selectorOrRefOrText: string) {
  const ctrl = requireCtrl();
  const reqId = `br_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const q = JSON.stringify(selectorOrRefOrText);
  const js = `
    (function() {
      try {
        var q = ${q};
        var el = null;
        if (/^@?e\\d+$/i.test(q.trim())) {
          el = document.querySelector('[data-sentinel-ref="' + q.trim().replace(/^@/, '').toLowerCase() + '"]');
        }
        if (!el) { try { el = document.querySelector(q); } catch (_) {} }
        if (!el) {
          var low = q.toLowerCase();
          var candidates = Array.from(document.querySelectorAll('a,button,[role="button"],input[type="submit"],input[type="button"],label'));
          el = candidates.find(function(c) {
            return ((c.innerText || c.value || c.getAttribute('aria-label') || '').toLowerCase().indexOf(low) !== -1);
          });
        }
        if (!el) throw new Error('Element not found: ' + q);
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.click();
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'tool_result', reqId: '${reqId}', ok: true,
          result: { clicked: (el.innerText || el.value || el.tagName).trim().slice(0, 80), url: location.href }
        }));
      } catch (e) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'tool_result', reqId: '${reqId}', ok: false, error: String(e) }));
      }
    })(); true;
  `;
  return ctrl.runScript(reqId, js);
}

export async function browserFillElement(selectorOrRefOrLabel: string, value: string) {
  const ctrl = requireCtrl();
  const reqId = `br_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const q = JSON.stringify(selectorOrRefOrLabel);
  const v = JSON.stringify(value);
  const js = `
    (function() {
      try {
        var q = ${q}, v = ${v};
        var el = null;
        if (/^@?e\\d+$/i.test(q.trim())) {
          el = document.querySelector('[data-sentinel-ref="' + q.trim().replace(/^@/, '').toLowerCase() + '"]');
        }
        if (!el) { try { el = document.querySelector(q); } catch (_) {} }
        if (!el) {
          var low = q.toLowerCase();
          el = Array.from(document.querySelectorAll('input,textarea')).find(function(i) {
            var meta = ((i.placeholder || '') + ' ' + (i.name || '') + ' ' + (i.getAttribute('aria-label') || '')).toLowerCase();
            return meta.indexOf(low) !== -1;
          });
        }
        if (!el) throw new Error('Input not found: ' + q);
        el.focus();
        var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
          || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
        if (setter && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) setter.call(el, v);
        else el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'tool_result', reqId: '${reqId}', ok: true, result: { filled: q, length: v.length }
        }));
      } catch (e) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'tool_result', reqId: '${reqId}', ok: false, error: String(e) }));
      }
    })(); true;
  `;
  return ctrl.runScript(reqId, js);
}

export async function browserEvalJs(code: string) {
  const ctrl = requireCtrl();
  const reqId = `br_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const wrapped = `
    (function() {
      try {
        var out = (function() { return eval(${JSON.stringify(code)}); })();
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'tool_result', reqId: '${reqId}', ok: true, result: out === undefined ? 'undefined' : out
        }));
      } catch (e) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'tool_result', reqId: '${reqId}', ok: false, error: String(e) }));
      }
    })(); true;
  `;
  return ctrl.runScript(reqId, wrapped);
}

export function browserGetLogs(): BrowserLogEntry[] {
  return activeController ? activeController.getLogs() : [];
}

export function browserGetNetworkLogs(): BrowserNetworkEntry[] {
  return activeController ? activeController.getNetworkLogs() : [];
}
