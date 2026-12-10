import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function getStorePaths(stateDir) {
  return {
    stateDir,
    configPath: path.join(stateDir, 'config.json'),
    statePath: path.join(stateDir, 'state.json'),
    lockPath: path.join(stateDir, '.lock'),
    logPath: path.join(stateDir, 'clean-kit.log'),
  };
}

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function readJsonSafe(filePath, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

const CORRUPT_LOCK_GRACE_MS = 30 * 1000;

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM = the process exists but belongs to another user: still alive.
    return err?.code === 'EPERM';
  }
}

/**
 * Classifies an existing lock file:
 * - `'held'`  → a live owner protects it (honour it);
 * - `'stale'` → its owner is gone (safe to remove and retry);
 * - `'gone'`  → the file vanished between our EEXIST and this read (just retry,
 *               never unlink: a third process may have created a fresh lock).
 *
 * A lock is stale when its owner PID is dead, when it is older than `staleMs`,
 * or when it was created before the current boot (a PID recorded before a reboot
 * may now belong to an unrelated process). An unreadable lock gets a short grace
 * window because its creator may not have finished writing the JSON yet.
 */
function inspectLock(lockPath, staleMs) {
  let raw = '';
  try {
    raw = fs.readFileSync(lockPath, 'utf8');
  } catch (err) {
    return err?.code === 'ENOENT' ? 'gone' : 'stale';
  }
  try {
    const info = JSON.parse(raw);
    if (!info || !info.pid || info.pid === process.pid) return 'stale';
    const startedAt = Number(info.startedAt) || 0;
    const bootedAt = Date.now() - os.uptime() * 1000;
    if (Date.now() - startedAt >= staleMs || startedAt < bootedAt) return 'stale';
    return isProcessAlive(info.pid) ? 'held' : 'stale';
  } catch {
    try {
      return Date.now() - fs.statSync(lockPath).mtimeMs < CORRUPT_LOCK_GRACE_MS ? 'held' : 'stale';
    } catch {
      return 'gone';
    }
  }
}

/**
 * Acquires an exclusive lock file.
 *
 * WHY `wx` (O_CREAT|O_EXCL): the old read-then-write let two runs (nightly job +
 * manual `--clean`) both "win" the lock. Creation is now atomic; a stale lock is
 * removed and creation retried. The stale-takeover itself still has a tiny window,
 * which is acceptable because every rule tolerates a concurrent run.
 */
export function acquireLock(lockPath, staleMs = 2 * 60 * 60 * 1000) {
  ensureDir(path.dirname(lockPath));
  const payload = JSON.stringify({ pid: process.pid, startedAt: Date.now() });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeSync(fd, payload);
      } finally {
        fs.closeSync(fd);
      }
      return true;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
    }
    const status = inspectLock(lockPath, staleMs);
    if (status === 'held') return false;
    if (status === 'stale') {
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // someone else removed it first; retry creation
      }
    }
  }
  return false;
}

/**
 * Releases the lock only when this process owns it, so a run that finishes late
 * never deletes the lock of a newer run that legitimately took over.
 */
export function releaseLock(lockPath) {
  try {
    const info = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (info?.pid === process.pid) fs.unlinkSync(lockPath);
  } catch {
    // missing, unreadable, or not ours: leave it alone
  }
}
