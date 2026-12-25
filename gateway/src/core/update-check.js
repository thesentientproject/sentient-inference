/**
 * GitHub Release update checking: parse the companion release manifest, compare
 * versions, select the right platform asset, and verify its published SHA-256.
 * No downloads happen here; apply/rollback lives in update-apply.js.
 */

export class UpdateManifestError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UpdateManifestError';
  }
}

export class UpdateCheckError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UpdateCheckError';
  }
}

function isLocalHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  } catch {
    return false;
  }
}

export function parseManifest(raw) {
  let manifest = raw;
  if (typeof raw === 'string') {
    try { manifest = JSON.parse(raw); } catch { throw new UpdateManifestError('manifest is not valid JSON'); }
  }
  if (!manifest || typeof manifest !== 'object') throw new UpdateManifestError('manifest must be a JSON object');
  if (manifest.schemaVersion !== 1) throw new UpdateManifestError('unsupported manifest schemaVersion');
  if (typeof manifest.repo !== 'string' || !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(manifest.repo)) {
    throw new UpdateManifestError('manifest.repo must be owner/repo');
  }
  if (typeof manifest.tag !== 'string' || !manifest.tag) throw new UpdateManifestError('manifest.tag is required');
  if (!Array.isArray(manifest.platforms) || manifest.platforms.length === 0) {
    throw new UpdateManifestError('manifest.platforms must be a non-empty array');
  }
  const platforms = manifest.platforms.map((platform, index) => {
    if (!platform || typeof platform !== 'object') throw new UpdateManifestError(`platforms[${index}] must be an object`);
    if (typeof platform.id !== 'string' || !platform.id) throw new UpdateManifestError(`platforms[${index}].id is required`);
    if (typeof platform.version !== 'string' || !platform.version) throw new UpdateManifestError(`platforms[${index}].version is required`);
    if (typeof platform.url !== 'string' || (!platform.url.startsWith('https://') && !isLocalHttpUrl(platform.url))) {
      throw new UpdateManifestError(`platforms[${index}].url must be HTTPS (loopback http allowed for local fixtures)`);
    }
    const sha256 = String(platform.sha256 || '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new UpdateManifestError(`platforms[${index}].sha256 must be a SHA-256 hex digest`);
    return {
      ...platform,
      id: platform.id,
      arch: platform.arch || 'any',
      version: platform.version,
      url: platform.url,
      sha256,
      notes: typeof platform.notes === 'string' ? platform.notes : ''
    };
  });
  return { ...manifest, platforms };
}

function parseVersion(version) {
  const text = String(version || '').trim().replace(/^v/i, '');
  const [core, prerelease] = text.split('-');
  const nums = core.split('.').map(part => (/^\d+$/.test(part) ? Number(part) : NaN));
  if (nums.some(part => Number.isNaN(part))) return null;
  return { nums, pre: prerelease ? prerelease.split('.') : [] };
}

export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) throw new UpdateManifestError(`invalid version: ${left} / ${right}`);
  const length = Math.max(a.nums.length, b.nums.length);
  for (let i = 0; i < length; i++) {
    const diff = (a.nums[i] || 0) - (b.nums[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  if (!a.pre.length && !b.pre.length) return 0;
  if (!a.pre.length) return 1;
  if (!b.pre.length) return -1;
  const preLength = Math.max(a.pre.length, b.pre.length);
  for (let i = 0; i < preLength; i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xNum = /^\d+$/.test(x);
    const yNum = /^\d+$/.test(y);
    if (xNum && yNum) {
      const diff = Number(x) - Number(y);
      if (diff !== 0) return diff > 0 ? 1 : -1;
      continue;
    }
    if (xNum) return -1;
    if (yNum) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function selectPlatform(manifest, platform, arch) {
  if (!manifest || !Array.isArray(manifest.platforms)) return null;
  const wantedArch = arch || 'any';
  return manifest.platforms.find(
    p => p.id === platform && (p.arch === wantedArch || p.arch === 'any')
  ) || manifest.platforms.find(p => p.id === platform) || null;
}

export function verifySha256(actual, expected) {
  const normalize = value => String(value || '').toLowerCase().replace(/^sha256:/, '');
  const a = normalize(actual);
  const e = normalize(expected);
  if (!/^[a-f0-9]{64}$/.test(a) || !/^[a-f0-9]{64}$/.test(e)) return false;
  if (a.length !== e.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ e.charCodeAt(i);
  return diff === 0;
}

export async function checkForUpdate({
  repo,
  currentVersion,
  platform,
  arch = 'any',
  token = '',
  apiBase = 'https://api.github.com',
  fetchImpl = globalThis.fetch,
  now = Date.now(),
  cache = null,
  cacheTtlMs = 60000
} = {}) {
  if (!repo || !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) {
    throw new UpdateCheckError('UPDATE_REPO must be set to owner/repo');
  }
  if (!currentVersion) throw new UpdateCheckError('current version is required');
  const cacheKey = `${repo}|${platform}|${arch}|${currentVersion}`;
  if (cache && cache.has(cacheKey)) {
    const entry = cache.get(cacheKey);
    if (entry && entry.expiresAt > now) return entry.value;
  }

  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'sentient-update-check'
  };
  if (token) headers.authorization = `Bearer ${token}`;

  let apiRoot = String(apiBase);
  while (apiRoot.endsWith('/')) apiRoot = apiRoot.slice(0, -1);
  const releaseRes = await fetchImpl(`${apiRoot}/repos/${repo}/releases/latest`, {
    headers,
    redirect: 'follow'
  });
  if (!releaseRes.ok) throw new UpdateCheckError(`GitHub release check failed: HTTP ${releaseRes.status}`);
  const release = await releaseRes.json();
  if (release.prerelease) {
    const value = { currentVersion, latestVersion: release.tag_name, updateAvailable: false, reason: 'prerelease', platform, arch };
    if (cache) cache.set(cacheKey, { expiresAt: now + cacheTtlMs, value });
    return value;
  }

  const manifestAsset = (release.assets || []).find(asset => asset.name === 'update-manifest.json');
  if (!manifestAsset) throw new UpdateManifestError('release does not contain update-manifest.json');
  const manifestRes = await fetchImpl(manifestAsset.url, {
    headers: { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    redirect: 'follow'
  });
  if (!manifestRes.ok) throw new UpdateCheckError(`manifest download failed: HTTP ${manifestRes.status}`);
  const manifest = parseManifest(await manifestRes.text());
  if (manifest.repo !== repo) throw new UpdateManifestError('manifest repo does not match the configured repo');
  if (manifest.tag !== release.tag_name) throw new UpdateManifestError('manifest tag does not match the release');

  const target = selectPlatform(manifest, platform, arch);
  const latestVersion = target?.version || manifest.tag;
  const base = {
    currentVersion,
    latestVersion,
    platform,
    arch,
    manifest,
    target,
    url: target?.url,
    sha256: target?.sha256,
    notes: target?.notes || release.body || '',
    releasedAt: manifest.publishedAt || release.published_at || null
  };

  let value;
  if (!target) {
    value = { ...base, updateAvailable: false, reason: 'no_platform_asset' };
  } else {
    const cmp = compareVersions(currentVersion, latestVersion);
    const belowMin = manifest.minVersion && compareVersions(currentVersion, manifest.minVersion) < 0;
    if (cmp < 0) {
      value = { ...base, updateAvailable: true, required: Boolean(belowMin), reason: belowMin ? 'minimum_version' : 'available' };
    } else if (cmp > 0) {
      value = { ...base, updateAvailable: false, reason: 'downgrade' };
    } else {
      value = { ...base, updateAvailable: false, reason: 'up_to_date' };
    }
  }

  if (cache) cache.set(cacheKey, { expiresAt: now + cacheTtlMs, value });
  return value;
}