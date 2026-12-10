import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;

export const MEDIA_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.mov',
  '.avi', '.mkv', '.webm', '.pdf', '.svg', '.mp3', '.wav',
  '.m4a', '.ico', '.bmp', '.tiff',
]);

/**
 * Prevents accidental deletion of root, home directory, or paths outside an expected parent.
 */
export function assertSafeDeleteTarget(targetPath, allowedBase, homeDir = os.homedir()) {
  const resolved = path.resolve(targetPath);
  const resolvedHome = path.resolve(homeDir);
  const root = path.parse(resolved).root;

  if (!resolved || resolved === root || resolved === resolvedHome) {
    throw new Error(`Blokir keamanan: dilarang menghapus path sistem/root/home (${resolved})`);
  }

  const segments = resolved.slice(root.length).split(path.sep).filter(Boolean);
  if (segments.length < 2) {
    throw new Error(`Blokir keamanan: kedalaman path terlalu dangkal (${resolved})`);
  }

  if (allowedBase) {
    const resolvedBase = path.resolve(allowedBase);
    if (resolved !== resolvedBase && !resolved.startsWith(`${resolvedBase}${path.sep}`)) {
      throw new Error(`Blokir keamanan: path di luar batas aman (${resolved} vs ${resolvedBase})`);
    }
  }
  return resolved;
}

export function isSymlink(targetPath) {
  try {
    return fs.lstatSync(targetPath).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Walks a directory safely without ever following symlinks.
 */
export function dirStats(dirPath, { skipNames = new Set() } = {}) {
  let bytes = 0;
  let files = 0;
  let latestMtimeMs = 0;
  if (!dirPath || !fs.existsSync(dirPath) || isSymlink(dirPath)) {
    return { bytes, files, latestMtimeMs };
  }

  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (skipNames.has(ent.name)) continue;
      const full = path.join(cur, ent.name);
      try {
        const st = fs.lstatSync(full);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          stack.push(full);
        } else {
          latestMtimeMs = Math.max(latestMtimeMs, st.mtimeMs);
          bytes += st.size;
          files += 1;
        }
      } catch {
        // skip unreadable/locked entry
      }
    }
  }
  return { bytes, files, latestMtimeMs };
}

export function removeEmptySubdirs(rootDir, { preserveRoot = true, skipNames = new Set() } = {}) {
  if (!rootDir || !fs.existsSync(rootDir) || isSymlink(rootDir)) return;
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (skipNames.has(ent.name)) continue;
    const full = path.join(rootDir, ent.name);
    if (ent.isDirectory() && !isSymlink(full)) {
      removeEmptySubdirs(full, { preserveRoot: false, skipNames });
    }
  }
  if (!preserveRoot) {
    try {
      if (fs.readdirSync(rootDir).length === 0) fs.rmdirSync(rootDir);
    } catch {
      // ignore locked/protected container dirs
    }
  }
}

/**
 * Safely deletes files older than maxAgeMs inside dirPath (never follows symlinks).
 * Counts locked files (EBUSY/EPERM/EACCES) instead of aborting.
 */
export function pruneFilesOlderThan(
  dirPath,
  maxAgeMs,
  { nowMs = Date.now(), dryRun = false, preserveRoot = true, skipNames = new Set(), filter = null, allowedBase = null, homeDir = os.homedir() } = {}
) {
  let files = 0;
  let bytes = 0;
  let skippedLocked = 0;
  if (!dirPath || !fs.existsSync(dirPath) || isSymlink(dirPath)) {
    return { files, bytes, skippedLocked };
  }
  assertSafeDeleteTarget(dirPath, allowedBase || dirPath, homeDir);

  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      skippedLocked += 1;
      continue;
    }
    for (const ent of entries) {
      if (skipNames.has(ent.name)) continue;
      const full = path.join(cur, ent.name);
      try {
        const st = fs.lstatSync(full);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          stack.push(full);
          continue;
        }
        if (maxAgeMs > 0 && nowMs - st.mtimeMs <= maxAgeMs) continue;
        if (filter && !filter(full, ent.name, st)) continue;

        if (!dryRun) {
          assertSafeDeleteTarget(full, allowedBase || dirPath, homeDir);
          fs.unlinkSync(full);
        }
        files += 1;
        bytes += st.size;
      } catch (err) {
        if (err && ['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) {
          skippedLocked += 1;
        }
      }
    }
  }

  if (!dryRun) {
    removeEmptySubdirs(dirPath, { preserveRoot, skipNames });
  }
  return { files, bytes, skippedLocked };
}

/**
 * Safely clears all files inside a directory without following symlinks.
 */
export function clearDirectorySafe(dirPath, { dryRun = false, preserveRoot = true, skipNames = new Set(), allowedBase = null, homeDir = os.homedir() } = {}) {
  return pruneFilesOlderThan(dirPath, 0, {
    dryRun,
    preserveRoot,
    skipNames,
    allowedBase: allowedBase || dirPath,
    homeDir,
  });
}

/**
 * Deletes whole immediate subfolders of `parentDir` whose newest file (or the
 * folder itself) has not changed for longer than `minAgeMs`.
 *
 * WHY whole folders: caches of downloaded binaries, toolchains, or shadow Git
 * checkpoints are only valid as a unit. Pruning single files by age could leave
 * a half-deleted binary/repo that the owning tool still trusts and then crashes
 * on. Removing the entire stale unit makes the tool simply re-download/rebuild.
 *
 * @param {string} parentDir
 * @param {number} minAgeMs
 * @param {{ nowMs: number, dryRun: boolean, paths: { home: string } }} ctx
 */
export function pruneStaleSubfolders(parentDir, minAgeMs, ctx) {
  if (!parentDir || !fs.existsSync(parentDir) || isSymlink(parentDir)) {
    return { available: false, bytes: 0, files: 0, skippedLocked: 0 };
  }
  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;
  let entries = [];
  try {
    entries = fs.readdirSync(parentDir, { withFileTypes: true });
  } catch {
    // unreadable parent (EACCES/EPERM): report it without aborting the whole rule
    return { available: true, bytes, files, skippedLocked: 1 };
  }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const full = path.join(parentDir, ent.name);
    if (isSymlink(full)) continue;
    try {
      const dirMtime = fs.statSync(full).mtimeMs;
      const stats = dirStats(full);
      const latestMs = Math.max(dirMtime, stats.latestMtimeMs);
      if (ctx.nowMs - latestMs <= minAgeMs) continue;
      const r = clearDirectorySafe(full, {
        dryRun: ctx.dryRun,
        preserveRoot: false,
        allowedBase: parentDir,
        homeDir: ctx.paths.home,
      });
      bytes += r.bytes;
      files += r.files;
      skippedLocked += r.skippedLocked;
    } catch {
      skippedLocked += 1;
    }
  }
  return { available: true, bytes, files, skippedLocked };
}
