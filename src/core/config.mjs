import fs from 'node:fs';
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

export function acquireLock(lockPath, staleMs = 10 * 60 * 1000) {
  ensureDir(path.dirname(lockPath));
  try {
    const info = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const age = Date.now() - (info.startedAt || 0);
    if (age < staleMs && info.pid && info.pid !== process.pid) {
      try {
        process.kill(info.pid, 0);
        return false;
      } catch {
        // dead process, overwrite stale lock
      }
    }
  } catch {
    // missing or corrupt lock
  }
  fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedAt: Date.now() }), 'utf8');
  return true;
}

export function releaseLock(lockPath) {
  try {
    if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
  } catch {
    // ignore
  }
}
