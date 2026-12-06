import { BrowserLogEntry } from "../types";

export interface BrowserSnapshot {
  url: string;
  title: string;
  text: string;
  links: Array<{ text: string; href: string }>;
  inputs: Array<{ selector: string; type: string; placeholder: string; value: string }>;
}

interface BrowserController {
  getUrl: () => string;
  getLogs: () => BrowserLogEntry[];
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

export async function browserReadPage(): Promise<BrowserSnapshot> {
  const ctrl = requireCtrl();
  const reqId = `br_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const js = `
    (function() {
      try {
        var links = Array.from(document.querySelectorAll('a[href]')).slice(0, 25).map(function(a) {
          return { text: (a.innerText || a.textContent || '').trim().slice(0, 60), href: a.href };
        });
        var inputs = Array.from(document.querySelectorAll('input,textarea,select,button,[role="button"]')).slice(0, 30).map(function(el, i) {
          var idSel = el.id ? '#' + el.id : (el.name ? '[name="' + el.name + '"]' : el.tagName.toLowerCase());
          return {
            selector: idSel,
            type: el.type || el.tagName.toLowerCase(),
            placeholder: (el.placeholder || el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 60),
            value: typeof el.value === 'string' ? el.value.slice(0, 60) : ''
          };
        });
        var text = (document.body && document.body.innerText ? document.body.innerText : '').trim().slice(0, 8000);
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'tool_result',
          reqId: '${reqId}',
          ok: true,
          result: { url: location.href, title: document.title || '', text: text, links: links, inputs: inputs }
        }));
      } catch (e) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'tool_result', reqId: '${reqId}', ok: false, error: String(e) }));
      }
    })(); true;
  `;
  return (await ctrl.runScript(reqId, js)) as BrowserSnapshot;
}

export async function browserClickElement(selectorOrText: string) {
  const ctrl = requireCtrl();
  const reqId = `br_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const q = JSON.stringify(selectorOrText);
  const js = `
    (function() {
      try {
        var q = ${q};
        var el = null;
        try { el = document.querySelector(q); } catch (_) {}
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

export async function browserFillElement(selectorOrLabel: string, value: string) {
  const ctrl = requireCtrl();
  const reqId = `br_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const q = JSON.stringify(selectorOrLabel);
  const v = JSON.stringify(value);
  const js = `
    (function() {
      try {
        var q = ${q}, v = ${v};
        var el = null;
        try { el = document.querySelector(q); } catch (_) {}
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
