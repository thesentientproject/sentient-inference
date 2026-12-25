#!/usr/bin/env node
/**
 * Update checker tests: manifest schema, version comparison, platform asset
 * selection, GitHub release flow, minimum versions, and caching. No network or
 * tokens required.
 */
import fs from 'node:fs/promises';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { handleDoctorMessage, parseDoctorCommand } from '../src/core/doctor-bot.js';
import { createNodeUpdater } from './node-updater.mjs';
import {
  parseManifest,
  compareVersions,
  selectPlatform,
  verifySha256,
  checkForUpdate
} from '../src/core/update-check.js';

const results = [];
const ok = (name, cond, detail = '') => { results.push({ name, pass: !!cond, detail }); if (!cond) console.log(`FAIL ${name} — ${detail}`); };
const throws = (fn, pattern) => { try { fn(); return false; } catch (err) { return pattern.test(err.message); } };
const rejects = async (fn, pattern) => { try { await fn(); return false; } catch (err) { return pattern.test(err.message); } };

const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json' }
});

function makeFetch({ release, manifest, calls = [] }) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers || {} });
    if (String(url).includes('/releases/latest')) return jsonResponse(release);
    if (String(url).includes('update-manifest.json')) {
      return new Response(typeof manifest === 'string' ? manifest : JSON.stringify(manifest), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
}

const fixture = JSON.parse(await fs.readFile(fileURLToPath(new URL('./fixtures/update-manifest.json', import.meta.url)), 'utf8'));
const manifest = parseManifest(fixture);
const release = {
  tag_name: fixture.tag,
  prerelease: false,
  body: 'Release notes',
  published_at: fixture.publishedAt,
  assets: [{ name: 'update-manifest.json', url: 'https://example.com/update-manifest.json' }]
};

ok('manifest parses and normalizes arch', manifest.platforms.length === 2 && manifest.platforms[1].arch === 'any' && manifest.platforms[0].sha256 === fixture.platforms[0].sha256);
ok('manifest rejects bad schema', throws(() => parseManifest({ ...fixture, schemaVersion: 2 }), /schemaVersion/));
ok('manifest rejects missing sha', throws(() => parseManifest({ ...fixture, platforms: [{ ...fixture.platforms[0], sha256: 'zz' }] }), /sha256/));
ok('manifest rejects non-HTTPS url', throws(() => parseManifest({ ...fixture, platforms: [{ ...fixture.platforms[0], url: 'http://example.com/a' }] }), /HTTPS/));
ok('manifest rejects empty platforms', throws(() => parseManifest({ ...fixture, platforms: [] }), /non-empty/));

ok('compare versions orders releases/prereleases', compareVersions('1.0.0', '1.1.0') === -1
  && compareVersions('1.10.0', '1.9.0') === 1
  && compareVersions('v1.2.3', '1.2.3') === 0
  && compareVersions('1.0.1', '1.0.1-alpha.1') === 1);
ok('compare rejects invalid versions', throws(() => compareVersions('x', '1.0.0'), /invalid version/));

ok('selects exact platform/arch', selectPlatform(manifest, 'android', 'arm64')?.version === '1.2.0');
ok('falls back to arch-agnostic platform', selectPlatform(manifest, 'android', 'x64')?.id === 'android');
ok('returns null for missing platform', selectPlatform(manifest, 'ios', 'arm64') === null);

ok('verifySha256 accepts uppercase/prefix and rejects mismatch', verifySha256(`sha256:${fixture.platforms[0].sha256.toUpperCase()}`, fixture.platforms[0].sha256)
  && !verifySha256('a'.repeat(64), fixture.platforms[0].sha256));

const calls = [];
const fetchImpl = makeFetch({ release, manifest: fixture, calls });
const result = await checkForUpdate({
  repo: 'example/companion',
  currentVersion: '1.1.0',
  platform: 'android',
  arch: 'arm64',
  token: 'secret-token',
  fetchImpl,
  cache: new Map(),
  now: 1000
});
ok('check reports update and asset', result.updateAvailable && result.latestVersion === '1.2.0'
  && result.url === fixture.platforms[0].url && result.sha256 === fixture.platforms[0].sha256
  && result.required === false && result.reason === 'available');
ok('check sends token only to GitHub server-side', calls.some(call => call.headers.authorization === 'Bearer secret-token'));
ok('check returns parsed manifest/tag', result.manifest.tag === 'v1.2.0' && result.manifest.repo === 'example/companion');

const upToDate = await checkForUpdate({
  repo: 'example/companion',
  currentVersion: '1.2.0',
  platform: 'android',
  arch: 'arm64',
  fetchImpl: makeFetch({ release, manifest: fixture }),
  cache: new Map()
});
ok('up-to-date is not an update', !upToDate.updateAvailable && upToDate.reason === 'up_to_date');

const downgrade = await checkForUpdate({
  repo: 'example/companion',
  currentVersion: '9.9.9',
  platform: 'android',
  arch: 'arm64',
  fetchImpl: makeFetch({ release, manifest: fixture }),
  cache: new Map()
});
ok('downgrade is ignored', !downgrade.updateAvailable && downgrade.reason === 'downgrade');

const prerelease = await checkForUpdate({
  repo: 'example/companion',
  currentVersion: '1.0.0',
  platform: 'android',
  arch: 'arm64',
  fetchImpl: makeFetch({ release: { ...release, prerelease: true }, manifest: fixture }),
  cache: new Map()
});
ok('prereleases are skipped', !prerelease.updateAvailable && prerelease.reason === 'prerelease');

const minManifest = { ...fixture, minVersion: '9.0.0' };
const minimum = await checkForUpdate({
  repo: 'example/companion',
  currentVersion: '1.0.0',
  platform: 'android',
  arch: 'arm64',
  fetchImpl: makeFetch({ release, manifest: minManifest }),
  cache: new Map()
});
ok('minimum version marks update required', minimum.updateAvailable && minimum.required === true && minimum.reason === 'minimum_version');

const noPlatform = await checkForUpdate({
  repo: 'example/companion',
  currentVersion: '1.0.0',
  platform: 'ios',
  arch: 'arm64',
  fetchImpl: makeFetch({ release, manifest: fixture }),
  cache: new Map()
});
ok('missing platform asset is explicit', !noPlatform.updateAvailable && noPlatform.reason === 'no_platform_asset');

const cache = new Map();
let callsAfterCache = 0;
const countingFetch = async (url, init) => { callsAfterCache++; return makeFetch({ release, manifest: fixture })(url, init); };
await checkForUpdate({ repo: 'example/companion', currentVersion: '1.0.0', platform: 'android', arch: 'arm64', fetchImpl: countingFetch, cache, now: 1000 });
await checkForUpdate({ repo: 'example/companion', currentVersion: '1.0.0', platform: 'android', arch: 'arm64', fetchImpl: countingFetch, cache, now: 2000 });
ok('cache avoids repeat GitHub calls', callsAfterCache === 2, `${callsAfterCache} calls`);

ok('missing repo rejects', await rejects(() => checkForUpdate({ repo: '', currentVersion: '1.0.0', platform: 'android' }), /UPDATE_REPO/));
ok('manifest repo mismatch rejects', await rejects(() => checkForUpdate({
  repo: 'other/repo',
  currentVersion: '1.0.0',
  platform: 'android',
  fetchImpl: makeFetch({ release, manifest: fixture })
}), /manifest repo/));
ok('missing manifest asset rejects', await rejects(() => checkForUpdate({
  repo: 'example/companion',
  currentVersion: '1.0.0',
  platform: 'android',
  fetchImpl: makeFetch({ release: { ...release, assets: [] }, manifest: fixture })
}), /update-manifest.json/));

const memoryStore = () => {
  const data = new Map();
  return {
    memoryKv: {
      get: async key => data.get(key) ?? null,
      put: async (key, value) => { data.set(key, value); },
      delete: async key => { data.delete(key); }
    }
  };
};

ok('parse doctor commands', parseDoctorCommand('/doctor')?.command === 'doctor'
  && parseDoctorCommand('/update approve abc')?.command === 'update_approve' && parseDoctorCommand('/update approve abc').id === 'abc'
  && parseDoctorCommand('/update ignore')?.command === 'update_ignore'
  && parseDoctorCommand('hello') === null);

const checkUpdate = async () => ({
  currentVersion: '1.0.0',
  latestVersion: '1.2.0',
  updateAvailable: true,
  required: false,
  reason: 'available',
  platform: 'android',
  arch: 'arm64',
  url: 'https://example.com/app.apk',
  sha256: 'a'.repeat(64),
  notes: 'Test update',
  manifest: { tag: 'v1.2.0', repo: 'example/companion' }
});
const checkUpToDate = async () => ({ ...await checkUpdate(), updateAvailable: false, reason: 'up_to_date' });

const baseEnv = {
  UPDATE_REPO: 'example/companion',
  UPDATE_ADMIN_CHATS: '42',
  GATEWAY_VERSION: '1.0.0',
  UPDATE_PLATFORM: 'android',
  UPDATE_ARCH: 'arm64'
};
const baseCtx = {
  channel: 'telegram',
  peer: { id: '42' },
  sender: { id: '7' },
  env: baseEnv,
  store: memoryStore(),
  checkImpl: checkUpdate,
  updater: null
};

const denied = await handleDoctorMessage({ ...baseCtx, peer: { id: '43' }, sender: { id: '8' }, text: '/update' });
ok('doctor rejects non-admin', denied?.reply === 'Not authorized.');

const applied = [];
const updater = {
  apply: async ({ approval }) => {
    applied.push(approval.id);
    return { ok: true, message: `swapped ${approval.version}` };
  }
};
const pending = await handleDoctorMessage({ ...baseCtx, text: '/update', updater });
ok('doctor creates approval', Boolean(pending?.approvalId)
  && /1\.2\.0/.test(pending.reply)
  && /SHA-256/.test(pending.reply)
  && new RegExp(`/update approve ${pending.approvalId}`).test(pending.reply));

const approved = await handleDoctorMessage({ ...baseCtx, text: `/update approve ${pending.approvalId}`, updater });
ok('doctor approves and applies', applied.length === 1 && approved?.result?.ok && /Applied 1\.2\.0/.test(approved.reply));

const again = await handleDoctorMessage({ ...baseCtx, text: `/update approve ${pending.approvalId}`, updater });
ok('approval is single-use', again?.reply === 'Approval already used.');

const expiredStore = memoryStore();
const expiredPending = await handleDoctorMessage({ ...baseCtx, store: expiredStore, text: '/update', now: 1000 });
const expired = await handleDoctorMessage({
  ...baseCtx,
  store: expiredStore,
  text: `/update approve ${expiredPending.approvalId}`,
  now: 1000 + 15 * 60 * 1000 + 1,
  updater
});
ok('expired approval rejected', expired?.reply === 'Approval expired.' && applied.length === 1);

const otherStore = memoryStore();
const otherPending = await handleDoctorMessage({ ...baseCtx, store: otherStore, text: '/update', now: 2000 });
const wrongAdmin = await handleDoctorMessage({
  ...baseCtx,
  store: otherStore,
  peer: { id: '43' },
  sender: { id: '9' },
  text: `/update approve ${otherPending.approvalId}`,
  now: 2100,
  env: { ...baseEnv, UPDATE_ADMIN_CHATS: '42,43' },
  updater
});
ok('approval is bound to admin/chat', wrongAdmin?.reply === 'Approval is not for this admin/chat.' && applied.length === 1);

const noApplyStore = memoryStore();
const noApply = await handleDoctorMessage({ ...baseCtx, store: noApplyStore, text: '/update', now: 3000 });
ok('doctor offers link when apply disabled', /Apply is not enabled/.test(noApply.reply) && /https:\/\/example.com\/app.apk/.test(noApply.reply));
const approveDisabled = await handleDoctorMessage({ ...baseCtx, store: noApplyStore, text: `/update approve ${noApply.approvalId}`, now: 3100 });
ok('approve without updater refuses', approveDisabled?.reply === 'Apply is not enabled on this deployment.');

const doctor = await handleDoctorMessage({ ...baseCtx, text: '/doctor', checkImpl: checkUpToDate });
ok('/doctor reports status', /up to date \(1\.2\.0\)/.test(doctor.reply));

const noRepo = await handleDoctorMessage({ ...baseCtx, env: { ...baseEnv, UPDATE_REPO: '' }, text: '/doctor' });
ok('doctor reports unconfigured', /not configured/.test(noRepo.reply));

// ---- pilot: local release fixture, CLI, apply, rollback, lock, checksum ----
const runCli = args => new Promise(resolve => {
  execFile(process.execPath, [new URL('../../tools/update-check.mjs', import.meta.url).pathname, ...args], { timeout: 20000 }, (err, stdout, stderr) => {
    resolve({ code: err ? Number(err.code) || 1 : 0, stdout, stderr });
  });
});

function startPilotServer({ artifact, healthScript = [] }) {
  let body = Buffer.from(artifact);
  let sha = crypto.createHash('sha256').update(body).digest('hex');
  let tampered = false;
  let base = '';
  let queue = [...healthScript];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const json = (code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (url.pathname === '/repos/example/companion/releases/latest') {
      json(200, {
        tag_name: 'v1.2.0',
        prerelease: false,
        body: 'Pilot release',
        published_at: new Date().toISOString(),
        assets: [{ name: 'update-manifest.json', url: `${base}/update-manifest.json` }]
      });
    } else if (url.pathname === '/update-manifest.json') {
      json(200, {
        schemaVersion: 1,
        repo: 'example/companion',
        tag: 'v1.2.0',
        publishedAt: new Date().toISOString(),
        minVersion: '1.1.0',
        platforms: [{
          id: 'android',
          arch: 'arm64',
          version: '1.2.0',
          url: `${base}/artifact.apk`,
          sha256: sha,
          size: body.length,
          notes: 'Pilot release'
        }]
      });
    } else if (url.pathname === '/artifact.apk') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(tampered ? Buffer.from('tampered-artifact') : body);
    } else if (url.pathname === '/health') {
      json(200, { ok: Boolean(queue.length ? queue.shift() : true) });
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    base = `http://127.0.0.1:${server.address().port}`;
    resolve({
      base,
      setTampered: value => { tampered = value; },
      setArtifact: async next => {
        body = Buffer.from(next);
        sha = crypto.createHash('sha256').update(body).digest('hex');
      },
      close: () => new Promise(r => server.close(r))
    });
  }));
}

function memoryKv() {
  const data = new Map();
  return {
    data,
    async get(key) { return data.get(key) ?? null; },
    async put(key, value) { data.set(key, typeof value === 'string' ? value : JSON.stringify(value)); },
    async delete(key) { data.delete(key); }
  };
}

const auditEvents = kv => [...kv.data.entries()]
  .filter(([key]) => key.startsWith('doctor:audit:'))
  .map(([, value]) => JSON.parse(value));
const hasAudit = (kv, event) => auditEvents(kv).some(entry => entry.event === event);

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sentient-update-'));
const pilotServers = [];
try {
  const cliServer = await startPilotServer({ artifact: 'apk-pilot-1.2.0' });
  pilotServers.push(cliServer);
  const cliArgs = ['--api-base', cliServer.base, '--repo', 'example/companion', '--platform', 'android', '--arch', 'arm64', '--current', '1.0.0', '--json', '--download'];
  const cli = await runCli(cliArgs);
  const goodSha = crypto.createHash('sha256').update(Buffer.from('apk-pilot-1.2.0')).digest('hex');
  ok('CLI reports update and verifies download', cli.code === 0 && /"updateAvailable": true/.test(cli.stdout) && cli.stdout.includes(goodSha));

  cliServer.setTampered(true);
  const badCli = await runCli(cliArgs);
  ok('CLI rejects checksum mismatch', badCli.code === 1 && /checksum mismatch/.test(badCli.stderr));
  cliServer.setTampered(false);

  const okTarget = path.join(tmpRoot, 'ok-target.txt');
  await fs.writeFile(okTarget, '1.0.0\n');
  const okKv = memoryKv();
  const okServer = await startPilotServer({ artifact: 'apk-pilot-1.2.0', healthScript: [true] });
  pilotServers.push(okServer);
  const okUpdater = createNodeUpdater({
    target: okTarget,
    backupDir: path.join(tmpRoot, 'ok-backups'),
    restartCmd: 'true',
    healthUrl: `${okServer.base}/health`,
    kv: okKv
  });
  const okCtx = {
    channel: 'telegram',
    peer: { id: '42' },
    sender: { id: '7' },
    env: {
      UPDATE_REPO: 'example/companion',
      UPDATE_ADMIN_CHATS: '42',
      GATEWAY_VERSION: '1.0.0',
      UPDATE_PLATFORM: 'android',
      UPDATE_ARCH: 'arm64'
    },
    store: memoryStore(),
    kv: okKv,
    checkImpl: opts => checkForUpdate({ ...opts, apiBase: okServer.base }),
    updater: okUpdater
  };
  const okPending = await handleDoctorMessage({ ...okCtx, text: '/update' });
  const okApplied = await handleDoctorMessage({ ...okCtx, text: `/update approve ${okPending.approvalId}` });
  ok('bot applies approved release with checksum',
    okApplied.result?.ok === true
    && (await fs.readFile(okTarget, 'utf8')) === 'apk-pilot-1.2.0'
    && hasAudit(okKv, 'update:applied')
    && !hasAudit(okKv, 'update:rolled_back'));

  const rbTarget = path.join(tmpRoot, 'rb-target.txt');
  await fs.writeFile(rbTarget, '1.0.0\n');
  const rbKv = memoryKv();
  const rbServer = await startPilotServer({ artifact: 'apk-pilot-1.3.0', healthScript: [false, true] });
  pilotServers.push(rbServer);
  const rbUpdater = createNodeUpdater({
    target: rbTarget,
    backupDir: path.join(tmpRoot, 'rb-backups'),
    restartCmd: 'true',
    healthUrl: `${rbServer.base}/health`,
    kv: rbKv
  });
  const rbCtx = {
    ...okCtx,
    store: memoryStore(),
    kv: rbKv,
    updater: rbUpdater,
    checkImpl: opts => checkForUpdate({ ...opts, apiBase: rbServer.base })
  };
  const rbPending = await handleDoctorMessage({ ...rbCtx, text: '/update' });
  const rbApplied = await handleDoctorMessage({ ...rbCtx, text: `/update approve ${rbPending.approvalId}` });
  ok('bot rolls back when health check fails',
    rbApplied.result?.ok === false
    && rbApplied.result.rolledBack === true
    && (await fs.readFile(rbTarget, 'utf8')) === '1.0.0\n'
    && hasAudit(rbKv, 'update:rolled_back'));

  const ctTarget = path.join(tmpRoot, 'ct-target.txt');
  await fs.writeFile(ctTarget, '1.0.0\n');
  const ctKv = memoryKv();
  const ctServer = await startPilotServer({ artifact: 'apk-concurrent', healthScript: [true] });
  pilotServers.push(ctServer);
  const ctUpdater = createNodeUpdater({
    target: ctTarget,
    backupDir: path.join(tmpRoot, 'ct-backups'),
    restartCmd: 'true',
    healthUrl: `${ctServer.base}/health`,
    kv: ctKv
  });
  const concurrentApproval = {
    id: 'concurrency',
    repo: 'example/companion',
    tag: 'v1.2.0',
    version: '1.2.0',
    platform: 'android',
    arch: 'arm64',
    url: `${ctServer.base}/artifact.apk`,
    sha256: crypto.createHash('sha256').update(Buffer.from('apk-concurrent')).digest('hex'),
    notes: ''
  };
  const [firstApply, secondApply] = await Promise.allSettled([
    ctUpdater.apply({ approval: concurrentApproval }),
    ctUpdater.apply({ approval: concurrentApproval })
  ]);
  ok('concurrent applies are locked',
    firstApply.status === 'fulfilled'
    && secondApply.status === 'rejected'
    && secondApply.reason?.code === 'update_in_progress',
    `first=${firstApply.status} second=${secondApply.status} ${secondApply.reason?.message || ''}`);

  const badShaTarget = path.join(tmpRoot, 'badsha-target.txt');
  await fs.writeFile(badShaTarget, '1.0.0\n');
  const badShaKv = memoryKv();
  const badShaUpdater = createNodeUpdater({
    target: badShaTarget,
    backupDir: path.join(tmpRoot, 'badsha-backups'),
    restartCmd: 'true',
    healthUrl: `${okServer.base}/health`,
    kv: badShaKv
  });
  const badShaResult = await badShaUpdater.apply({ approval: { ...concurrentApproval, sha256: 'a'.repeat(64) } });
  ok('apply rejects checksum mismatch without replacing',
    badShaResult.ok === false
    && badShaResult.rolledBack === false
    && (await fs.readFile(badShaTarget, 'utf8')) === '1.0.0\n');

  const adminTarget = path.join(tmpRoot, 'admin-target.txt');
  await fs.writeFile(adminTarget, '1.0.0\n');
  const adminKv = memoryKv();
  const adminUpdater = createNodeUpdater({
    target: adminTarget,
    backupDir: path.join(tmpRoot, 'admin-backups'),
    restartCmd: 'true',
    healthUrl: `${okServer.base}/health`,
    kv: adminKv,
    adminToken: 's3cret'
  });
  let denied = null;
  try { await adminUpdater.apply({ approval: concurrentApproval }); } catch (err) { denied = err; }
  ok('apply requires admin token',
    denied?.code === 'admin_denied'
    && (await fs.readFile(adminTarget, 'utf8')) === '1.0.0\n');
  const adminOk = await adminUpdater.apply({ approval: concurrentApproval, adminToken: 's3cret' });
  ok('apply works with admin token', adminOk.ok === true);
} finally {
  await Promise.all(pilotServers.map(server => server.close()));
  await fs.rm(tmpRoot, { recursive: true, force: true });
}

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  console.log('\nFailures:');
  for (const f of failed) console.log(`- ${f.name}: ${f.detail}`);
  process.exitCode = 1;
}