import { getStContext } from './memory-bridge.js';

export const CURRENT_VERSION = '1.3.8';
export const REPO_URL = 'https://github.com/jgu75968-boop/ST-Director-Planner';
const GITHUB_API_MANIFEST_URL = 'https://api.github.com/repos/jgu75968-boop/ST-Director-Planner/contents/manifest.json';
const REMOTE_MANIFEST_URL = 'https://raw.githubusercontent.com/jgu75968-boop/ST-Director-Planner/main/manifest.json';

export function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function detectExtensionFolderName(moduleUrl = import.meta.url) {
  try {
    const u = new URL(moduleUrl);
    const match = u.pathname.match(/\/third-party\/([^/]+)\//i);
    if (match && match[1]) {
      return decodeURIComponent(match[1]);
    }
  } catch {
    // ignore
  }
  return 'ST-Director-Planner';
}

async function tryStVersionEndpoint(headers, extensionName, isGlobal, signal) {
  const resp = await fetch('/api/extensions/version', {
    method: 'POST',
    headers,
    body: JSON.stringify({ extensionName, global: isGlobal }),
    signal,
  });
  if (!resp.ok) return null;
  const data = await resp.json().catch(() => null);
  if (!data || !data.currentCommitHash) return null;
  return {
    scope: isGlobal ? 'global' : 'local',
    isUpToDate: Boolean(data.isUpToDate),
    currentCommitHash: String(data.currentCommitHash || ''),
    currentBranchName: String(data.currentBranchName || ''),
  };
}

async function checkStGitVersion(timeoutMs) {
  const ctx = getStContext();
  if (!ctx) return null;
  const headers = typeof ctx.getRequestHeaders === 'function'
    ? ctx.getRequestHeaders()
    : { 'Content-Type': 'application/json' };
  const extensionName = detectExtensionFolderName();

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const localRes = await tryStVersionEndpoint(headers, extensionName, false, ctrl.signal).catch(() => null);
    if (localRes) return localRes;
    const globalRes = await tryStVersionEndpoint(headers, extensionName, true, ctrl.signal).catch(() => null);
    return globalRes;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRemoteManifestVersion(timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // Prefer GitHub REST API first (bypasses raw.githubusercontent.com 5-min Fastly CDN cache)
    const apiResp = await fetch(GITHUB_API_MANIFEST_URL, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github.raw+json' },
      cache: 'no-store',
      signal: ctrl.signal,
    }).catch(() => null);

    if (apiResp && apiResp.ok) {
      const manifest = await apiResp.json().catch(() => null);
      const ver = String(manifest?.version || '').trim();
      if (ver) return { ok: true, remoteVersion: ver, error: '' };
    }

    const rawResp = await fetch(`${REMOTE_MANIFEST_URL}?t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (!rawResp.ok) {
      return { ok: false, remoteVersion: '', error: `HTTP ${rawResp.status}` };
    }
    const manifest = await rawResp.json();
    const remoteVersion = String(manifest?.version || '').trim();
    return { ok: true, remoteVersion, error: '' };
  } catch (err) {
    return {
      ok: false,
      remoteVersion: '',
      error: err?.name === 'AbortError' ? '连接 GitHub 超时' : String(err?.message || err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks for updates using both SillyTavern's real-time git fetch endpoint (`/api/extensions/version`)
 * and GitHub manifest metadata (via GitHub API to avoid CDN cache lag).
 */
export async function checkRemoteUpdate({ timeoutMs = 8000 } = {}) {
  const [gitStatus, manifestRes] = await Promise.all([
    checkStGitVersion(timeoutMs).catch(() => null),
    fetchRemoteManifestVersion(timeoutMs),
  ]);

  const remoteVersion = manifestRes.remoteVersion || '';
  const semverNewer = Boolean(remoteVersion && compareSemver(remoteVersion, CURRENT_VERSION) > 0);
  const gitHasNewCommits = Boolean(gitStatus && gitStatus.isUpToDate === false);
  const hasUpdate = semverNewer || gitHasNewCommits;

  if (manifestRes.ok || gitStatus) {
    return {
      ok: true,
      currentVersion: CURRENT_VERSION,
      remoteVersion: remoteVersion || (gitHasNewCommits ? '新提交' : CURRENT_VERSION),
      hasUpdate,
      gitHasNewCommits,
      error: '',
    };
  }

  return {
    ok: false,
    currentVersion: CURRENT_VERSION,
    remoteVersion: '',
    hasUpdate: false,
    gitHasNewCommits: false,
    error: manifestRes.error || '无法连接更新源',
  };
}

async function tryStUpdateEndpoint(headers, extensionName, isGlobal) {
  const resp = await fetch('/api/extensions/update', {
    method: 'POST',
    headers,
    body: JSON.stringify({ extensionName, global: isGlobal }),
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    return { ok: false, status: resp.status, text: text || resp.statusText };
  }

  const data = await resp.json().catch(() => ({}));
  return { ok: true, data };
}

/**
 * Triggers SillyTavern's native `/api/extensions/update` endpoint, automatically trying both
 * user-scoped (`global: false`) and global-scoped (`global: true`) directories.
 */
export async function triggerStExtensionUpdate() {
  const ctx = getStContext();
  const headers = typeof ctx?.getRequestHeaders === 'function'
    ? ctx.getRequestHeaders()
    : { 'Content-Type': 'application/json' };
  const extensionName = detectExtensionFolderName();

  const first = await tryStUpdateEndpoint(headers, extensionName, false);
  if (first.ok) {
    return {
      ok: true,
      scope: 'local',
      isUpToDate: Boolean(first.data?.isUpToDate),
      shortCommitHash: String(first.data?.shortCommitHash || ''),
      extensionName,
    };
  }

  const second = await tryStUpdateEndpoint(headers, extensionName, true);
  if (second.ok) {
    return {
      ok: true,
      scope: 'global',
      isUpToDate: Boolean(second.data?.isUpToDate),
      shortCommitHash: String(second.data?.shortCommitHash || ''),
      extensionName,
    };
  }

  const errMsg = second.text || first.text || '更新接口返回失败';
  const likelyManualInstall = /not a git|git repository|ENOENT|404|exist/i.test(errMsg);
  return {
    ok: false,
    likelyManualInstall,
    error: errMsg,
    extensionName,
  };
}
