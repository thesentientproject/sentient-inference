/**
 * Reference update panel for the static companion web app.
 *
 * It only reads the gateway's public /v1/update/check endpoint. It never
 * applies an update, writes files, or handles secrets. Android/web installs
 * and self-hosted applies remain user/admin-confirmed.
 *
 * Usage (module script):
 *   <script type="module" src="/update-panel.js"
 *           data-api-base="https://gateway.example.com"
 *           data-current="1.2.0"
 *           data-platform="android"
 *           data-arch="arm64"
 *           data-allow-reload="true"></script>
 *   ... <div id="update-panel"></div>
 *
 * Or import and mount it:
 *   import { mountUpdatePanel } from './update-panel.js';
 *   await mountUpdatePanel({ apiBase, currentVersion, platform, arch, host: element });
 */

const DEFAULTS = {
  apiBase: '',
  currentVersion: '',
  platform: 'android',
  arch: 'arm64',
  selector: '#update-panel',
  host: null,
  allowReload: false
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showError(host, message) {
  host.replaceChildren(el('p', 'update-panel__error', message));
  return null;
}

export async function mountUpdatePanel(options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const host = opts.host || document.querySelector(opts.selector);
  if (!host) return null;

  const params = new URLSearchParams({
    platform: opts.platform,
    arch: opts.arch,
    current: opts.currentVersion
  });
  const base = String(opts.apiBase).replace(/\/+$/, '');

  let response;
  try {
    response = await fetch(`${base}/v1/update/check?${params}`, { headers: { accept: 'application/json' } });
  } catch {
    return showError(host, 'Update check unavailable.');
  }
  if (!response.ok) return showError(host, `Update check failed (HTTP ${response.status}).`);

  let status;
  try {
    status = await response.json();
  } catch {
    return showError(host, 'Update check returned an invalid response.');
  }

  host.replaceChildren();
  host.append(el('h3', 'update-panel__title',
    status.updateAvailable ? `Update available: ${status.latestVersion}` : `Up to date (${status.latestVersion})`));

  if (status.updateAvailable) {
    if (status.required) {
      host.append(el('p', 'update-panel__warning', 'This version is below the minimum required version.'));
    }
    if (status.notes) host.append(el('p', 'update-panel__notes', status.notes));
    host.append(el('p', 'update-panel__meta', `SHA-256: ${status.sha256 || 'n/a'}`));

    const actions = el('div', 'update-panel__actions');
    const link = el('a', 'update-panel__button', 'Download / open release');
    link.href = status.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    actions.append(link);
    if (opts.allowReload) {
      const reload = el('button', 'update-panel__button', 'Reload');
      reload.type = 'button';
      reload.addEventListener('click', () => location.reload());
      actions.append(reload);
    }
    host.append(actions);
    host.append(el('p', 'update-panel__hint',
      'Apply requires an admin-approved update on self-hosted gateways; Android and web installs are user-confirmed.'));
  } else {
    host.append(el('p', 'update-panel__hint', `Reason: ${status.reason || 'up_to_date'}`));
  }

  return status;
}

const script = document.querySelector('script[data-update-panel]');
if (script) {
  const options = {
    apiBase: script.dataset.apiBase || '',
    currentVersion: script.dataset.current || '',
    platform: script.dataset.platform || 'android',
    arch: script.dataset.arch || 'arm64',
    selector: script.dataset.selector || '#update-panel',
    allowReload: script.dataset.allowReload === 'true'
  };
  const start = () => mountUpdatePanel(options);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}