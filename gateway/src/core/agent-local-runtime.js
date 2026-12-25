/**
 * Local (Node/Docker/InstaBox) agent runtime: real workspace files and a
 * non-shell, allowlisted command runner. Never imported by the Cloudflare
 * Worker bundle; the local server injects it as env.__AGENT_RUNTIME.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { byteLength, normalizeWorkspacePath, truncateText } from './agent-tools.js';

const MAX_FILE_BYTES = 1024 * 1024;

function splitCommand(command) {
  const args = [];
  let current = '';
  let quote = null;
  let hasValue = false;
  for (let i = 0; i < command.length; i++) {
    const char = command[i];
    if (quote) {
      if (char === quote) { quote = null; continue; }
      if (char === '\\' && quote === '"' && command[i + 1] === '"') { current += '"'; i++; continue; }
      current += char;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; hasValue = true; continue; }
    if (/\s/.test(char)) {
      if (hasValue) { args.push(current); current = ''; hasValue = false; }
      continue;
    }
    current += char;
    hasValue = true;
  }
  if (quote) throw new Error('Unterminated quote in command');
  if (hasValue) args.push(current);
  return args;
}

function sanitizedEnv(workspace) {
  return {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: process.env.HOME || workspace,
    TMPDIR: '/tmp',
    LANG: process.env.LANG || 'C.UTF-8',
    LC_ALL: process.env.LC_ALL || 'C.UTF-8',
    USER: 'agent',
    LOGNAME: 'agent',
    HOSTNAME: 'sentient-agent'
  };
}

function isOutsideWorkspace(absolute, root) {
  const resolved = path.resolve(absolute);
  const relative = path.relative(root, resolved);
  return relative.startsWith('..') || path.isAbsolute(relative);
}

export function createLocalToolRuntime(options = {}) {
  const root = path.resolve(options.workspaceDir || process.cwd());
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const execEnabled = options.execEnabled !== false;
  const execAllowlist = (options.execAllowlist || 'pwd,ls,cat,head,tail,wc,grep,jq,echo')
    .split(',').map(s => s.trim()).filter(Boolean);
  const execTimeoutMs = options.execTimeoutMs || 10000;
  const execMaxOutputChars = options.execMaxOutputChars || 20000;
  const maxFileBytes = options.maxFileBytes || MAX_FILE_BYTES;

  const toRelative = (input) => {
    if (typeof input !== 'string' || !input.trim()) throw new Error('Path is required');
    if (input.includes('\0')) throw new Error('Invalid path');
    if (path.isAbsolute(input)) {
      const resolved = path.resolve(input);
      if (isOutsideWorkspace(resolved, root)) throw new Error('Path escapes the agent workspace');
      return normalizeWorkspacePath(path.relative(root, resolved));
    }
    return normalizeWorkspacePath(input);
  };

  const full = (rel) => path.join(root, rel);

  async function assertFile(rel) {
    const stat = await fs.stat(full(rel));
    if (!stat.isFile()) throw new Error(`Not a file: ${rel}`);
    return stat;
  }

  return {
    kind: 'local',
    async webSearch(query, opts) {
      // Reuse the shared implementation with an injectable fetch.
      const { webSearch } = await import('./agent-tools.js');
      return webSearch(query, { ...opts, fetchImpl });
    },
    async webFetch(url, opts) {
      const { webFetch: fetchText } = await import('./agent-tools.js');
      return fetchText(url, { ...opts, fetchImpl });
    },

    async readFile(p, maxChars = 20000) {
      const rel = toRelative(p);
      await assertFile(rel);
      const text = await fs.readFile(full(rel), 'utf8');
      if (text.includes('\0')) throw new Error(`Binary file (not readable as text): ${rel}`);
      if (byteLength(text) > maxFileBytes) throw new Error(`File too large (max ${maxFileBytes} bytes): ${rel}`);
      return truncateText(text, maxChars);
    },

    async writeFile(p, content, append = false) {
      const rel = toRelative(p);
      const text = String(content ?? '');
      if (byteLength(text) > maxFileBytes) throw new Error(`File too large (max ${maxFileBytes} bytes)`);
      const target = full(rel);
      await fs.mkdir(path.dirname(target), { recursive: true });
      if (append) {
        const existing = await fs.readFile(target, 'utf8').catch(() => '');
        if (byteLength(existing + text) > maxFileBytes) throw new Error(`File too large (max ${maxFileBytes} bytes)`);
        await fs.appendFile(target, text);
        return { path: rel, bytes: byteLength(existing + text), append: true };
      }
      if (byteLength(text) > maxFileBytes) throw new Error(`File too large (max ${maxFileBytes} bytes)`);
      const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
      await fs.writeFile(tmp, text, 'utf8');
      await fs.rename(tmp, target);
      return { path: rel, bytes: byteLength(text), append: false };
    },

    async editFile(p, oldString, newString, replaceAll = false) {
      const rel = toRelative(p);
      const current = await fs.readFile(full(rel), 'utf8');
      if (!current.includes(oldString)) throw new Error(`Text not found in ${rel}`);
      const next = replaceAll ? current.split(oldString).join(newString) : current.replace(oldString, newString);
      if (byteLength(next) > maxFileBytes) throw new Error(`File too large (max ${maxFileBytes} bytes)`);
      const tmp = `${full(rel)}.tmp-${process.pid}-${Date.now()}`;
      await fs.writeFile(tmp, next, 'utf8');
      await fs.rename(tmp, full(rel));
      return { path: rel, replacements: replaceAll ? current.split(oldString).length - 1 : 1 };
    },

    async listDir(p = '', { recursive = false, maxEntries = 200 } = {}) {
      const rel = toRelative(p || '');
      const base = full(rel);
      const entries = [];
      async function walk(dir, prefix) {
        const dirents = await fs.readdir(dir, { withFileTypes: true });
        for (const dirent of dirents) {
          if (entries.length >= maxEntries) return;
          const relative = prefix ? `${prefix}/${dirent.name}` : dirent.name;
          if (dirent.isDirectory()) {
            entries.push({ path: relative, type: 'dir' });
            if (recursive) await walk(path.join(dir, dirent.name), relative);
          } else if (dirent.isFile()) {
            const stat = await fs.stat(path.join(dir, dirent.name));
            entries.push({ path: relative, type: 'file', size: stat.size });
          } else {
            entries.push({ path: relative, type: 'link' });
          }
        }
      }
      await walk(base, rel);
      entries.sort((a, b) => a.path.localeCompare(b.path));
      return entries.slice(0, maxEntries);
    },

    async movePath(from, to) {
      const src = toRelative(from);
      const dest = toRelative(to);
      if (src === dest) throw new Error('Source and destination are the same');
      await fs.rename(full(src), full(dest));
      return { from: src, to: dest };
    },

    async deletePath(p, recursive = false) {
      const rel = toRelative(p);
      const target = full(rel);
      const stat = await fs.stat(target);
      if (stat.isDirectory()) {
        if (!recursive) throw new Error(`Directory not empty (set recursive=true to delete ${rel})`);
        await fs.rm(target, { recursive: true, force: true });
      } else {
        await fs.unlink(target);
      }
      return { path: rel };
    },

    async storeGet(ns, key) {
      // Local files and CLI share the workspace KV only when mounted; by default
      // agent store values live in the KV shim passed by the host. If the local
      // runtime has no kv, fall back to a JSON file inside the workspace.
      const storePath = path.join(root, '.agent-store', `${String(ns || 'agent').replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
      const storeKey = String(key).replace(/[^a-zA-Z0-9_.-]/g, '_');
      try {
        const parsed = JSON.parse(await fs.readFile(storePath, 'utf8'));
        return Object.prototype.hasOwnProperty.call(parsed, storeKey) ? String(parsed[storeKey]) : null;
      } catch (err) {
        if (err?.code === 'ENOENT') return null;
        throw err;
      }
    },
    async storePut(ns, key, value) {
      const storePath = path.join(root, '.agent-store', `${String(ns || 'agent').replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
      const storeKey = String(key).replace(/[^a-zA-Z0-9_.-]/g, '_');
      const text = String(value ?? '');
      if (byteLength(text) > 128 * 1024) throw new Error('Value too large (max 128 KB)');
      let parsed = {};
      try { parsed = JSON.parse(await fs.readFile(storePath, 'utf8')); } catch {}
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) parsed = {};
      parsed[storeKey] = text;
      await fs.mkdir(path.dirname(storePath), { recursive: true });
      const tmp = `${storePath}.tmp-${process.pid}-${Date.now()}`;
      await fs.writeFile(tmp, JSON.stringify(parsed), 'utf8');
      await fs.rename(tmp, storePath);
      return { namespace: ns || 'agent', key: storeKey, bytes: byteLength(text) };
    },
    async storeDelete(ns, key) {
      const storePath = path.join(root, '.agent-store', `${String(ns || 'agent').replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
      const storeKey = String(key).replace(/[^a-zA-Z0-9_.-]/g, '_');
      let parsed = {};
      try { parsed = JSON.parse(await fs.readFile(storePath, 'utf8')); } catch {}
      if (parsed && typeof parsed === 'object') delete parsed[storeKey];
      await fs.writeFile(storePath, JSON.stringify(parsed), 'utf8');
      return { namespace: ns || 'agent', key: storeKey, deleted: true };
    },

    async exec({ command, cwd, timeoutMs } = {}) {
      if (!execEnabled) {
        return { ok: false, error: 'CLI execution is disabled. Set AGENT_EXEC_ENABLED=1 to allow allowlisted commands.' };
      }
      let args;
      try { args = splitCommand(String(command || '')); }
      catch (err) { return { ok: false, error: err.message }; }
      if (!args.length) return { ok: false, error: 'Empty command' };
      const bin = path.basename(args[0]);
      if (!execAllowlist.includes(bin)) {
        return { ok: false, error: `Command not allowed: ${bin}. Add it to AGENT_EXEC_ALLOWLIST to enable it.` };
      }
      let workDir = root;
      if (cwd) {
        const rel = toRelative(cwd);
        workDir = full(rel);
        try { await fs.stat(workDir); } catch { return { ok: false, error: `Working directory not found: ${cwd}` }; }
      }
      for (const arg of args.slice(1)) {
        if (arg.startsWith('/') && isOutsideWorkspace(arg, root)) {
          return { ok: false, error: `Path outside workspace blocked: ${arg}` };
        }
      }
      const limit = Math.max(1000, Math.min(30000, Number(timeoutMs) || execTimeoutMs));
      return new Promise(resolve => {
        const child = spawn(args[0], args.slice(1), {
          cwd: workDir,
          env: sanitizedEnv(root),
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe']
        });
        let stdout = '';
        let stderr = '';
        let done = false;
        const finish = (code, signal) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          const output = truncateText(`${stdout}${stderr}`, execMaxOutputChars);
          resolve({
            ok: code === 0 && !signal,
            output,
            exitCode: code,
            signal: signal || null
          });
        };
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          finish(null, 'timeout');
        }, limit);
        child.stdout.on('data', chunk => { if (stdout.length < execMaxOutputChars * 2) stdout += chunk.toString('utf8'); });
        child.stderr.on('data', chunk => { if (stderr.length < execMaxOutputChars * 2) stderr += chunk.toString('utf8'); });
        child.on('error', err => { if (!done) finish(null, err.message); });
        child.on('close', (code, signal) => finish(code, signal));
      });
    }
  };
}