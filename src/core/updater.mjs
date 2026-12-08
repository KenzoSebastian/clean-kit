import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getStorePaths, readJsonSafe, writeJsonAtomic } from './config.mjs';
import { localDateKey } from './format.mjs';

const REPO_HTTPS = 'https://github.com/KenzoSebastian/clean-kit.git';

function gitExec(cwd, args, { timeout = 20000 } = {}) {
  return spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes',
    },
  });
}

function getRepoMeta(repoRoot) {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) {
    return { isGit: false, reason: 'Bukan repositori Git' };
  }
  const gitDir = path.join(repoRoot, '.git');
  const inProgress = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD'].some((m) =>
    fs.existsSync(path.join(gitDir, m))
  );
  if (inProgress) {
    return { isGit: true, busy: true, reason: 'Sedang ada rebase/merge manual' };
  }
  const branchRes = gitExec(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 5000 });
  const branch = (branchRes.stdout || '').trim();
  if (branchRes.status !== 0 || !branch || branch === 'HEAD') {
    return { isGit: true, busy: true, reason: 'Detached HEAD' };
  }
  const originRes = gitExec(repoRoot, ['remote', 'get-url', 'origin'], { timeout: 5000 });
  if (originRes.status !== 0 || !(originRes.stdout || '').trim()) {
    return { isGit: true, busy: true, reason: 'Tidak ada remote origin' };
  }
  const statusRes = gitExec(repoRoot, ['status', '--porcelain'], { timeout: 5000 });
  const dirtyLines = (statusRes.stdout || '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  return { isGit: true, busy: false, branch, dirtyCount: dirtyLines.length };
}

function revCount(repoRoot, range) {
  const res = gitExec(repoRoot, ['rev-list', '--count', range], { timeout: 5000 });
  return res.status === 0 ? Number((res.stdout || '').trim() || '0') : 0;
}

function recordUpdateTimestamps(stateDir, { fetched = false, updated = false, autoPullSucceeded = false } = {}) {
  const store = getStorePaths(stateDir);
  const state = readJsonSafe(store.statePath, {});
  const nowIso = new Date().toISOString();
  const next = { ...state };
  if (fetched) next.lastFetchAt = nowIso;
  if (updated) next.lastUpdateAt = nowIso;
  if (autoPullSucceeded) next.lastAutoPullDate = localDateKey();
  writeJsonAtomic(store.statePath, next);
}

export function isEphemeralInstallRoot(currentRoot) {
  const normalized = path.resolve(currentRoot);
  return (
    normalized.includes(`${path.sep}_npx${path.sep}`) ||
    normalized.includes(`${path.sep}node_modules${path.sep}`) ||
    normalized.startsWith(path.resolve(os.tmpdir()))
  );
}

/**
 * Ensures npx / ephemeral runs install into a persistent Git-backed clone (~/.clean-kit/app)
 * so nightly auto-pull and --fetch/--pull work cleanly across devices.
 */
export function resolvePersistentInstallRoot(currentRoot, stateDir) {
  const normalized = path.resolve(currentRoot);
  if (!isEphemeralInstallRoot(normalized)) return normalized;

  const dest = path.join(stateDir, 'app');
  if (fs.existsSync(path.join(dest, '.git'))) {
    const meta = getRepoMeta(dest);
    if (meta.isGit && !meta.busy && meta.dirtyCount === 0) {
      gitExec(dest, ['pull', '--ff-only', 'origin', meta.branch]);
    }
    return dest;
  }

  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const cloneRes = gitExec(path.dirname(dest), ['clone', '--branch', 'main', REPO_HTTPS, dest], { timeout: 30000 });
  if (cloneRes.status === 0) {
    return dest;
  }

  fs.cpSync(normalized, dest, { recursive: true });
  return dest;
}

export function inspectRepoUpdate(repoRoot, stateDir) {
  const meta = getRepoMeta(repoRoot);
  if (!meta.isGit || meta.busy) {
    return { ok: false, reason: meta.reason };
  }

  const fetchRes = gitExec(repoRoot, ['fetch', 'origin', meta.branch]);
  if (fetchRes.status !== 0) {
    return {
      ok: false,
      reason: (fetchRes.stderr || fetchRes.error?.message || 'gagal menghubungi remote').trim(),
    };
  }
  recordUpdateTimestamps(stateDir, { fetched: true });

  const behind = revCount(repoRoot, `HEAD..origin/${meta.branch}`);
  const ahead = revCount(repoRoot, `origin/${meta.branch}..HEAD`);
  let commits = [];
  if (behind > 0) {
    const logRes = gitExec(repoRoot, ['log', '--oneline', '-n', '10', `HEAD..origin/${meta.branch}`], { timeout: 5000 });
    commits = (logRes.stdout || '').split(/\r?\n/).filter(Boolean);
  }

  return {
    ok: true,
    branch: meta.branch,
    behind,
    ahead,
    dirtyCount: meta.dirtyCount,
    commits,
  };
}

export function pullRepoUpdate(repoRoot, stateDir, { autoPull = false } = {}) {
  const meta = getRepoMeta(repoRoot);
  if (!meta.isGit || meta.busy) {
    return { ok: false, updated: false, reason: meta.reason };
  }
  if (meta.dirtyCount > 0) {
    return {
      ok: false,
      updated: false,
      dirtyCount: meta.dirtyCount,
      reason: `Ada ${meta.dirtyCount} perubahan lokal belum di-commit; lewati pull.`,
    };
  }

  const fetchRes = gitExec(repoRoot, ['fetch', 'origin', meta.branch]);
  if (fetchRes.status !== 0) {
    return {
      ok: false,
      updated: false,
      reason: (fetchRes.stderr || fetchRes.error?.message || 'offline / fetch gagal').trim(),
    };
  }
  recordUpdateTimestamps(stateDir, { fetched: true, autoPullSucceeded: false });

  const behind = revCount(repoRoot, `HEAD..origin/${meta.branch}`);
  if (behind === 0) {
    if (autoPull) recordUpdateTimestamps(stateDir, { autoPullSucceeded: true });
    return { ok: true, updated: false, behind: 0, branch: meta.branch };
  }

  const pullRes = gitExec(repoRoot, ['pull', '--ff-only', 'origin', meta.branch]);
  if (pullRes.status !== 0) {
    return {
      ok: false,
      updated: false,
      branch: meta.branch,
      reason: (pullRes.stderr || pullRes.error?.message || 'pull --ff-only gagal').trim(),
    };
  }

  recordUpdateTimestamps(stateDir, { updated: true, autoPullSucceeded: autoPull });
  return { ok: true, updated: true, behind, branch: meta.branch };
}
