import fs from 'node:fs';
import path from 'node:path';
import { clearDirectorySafe, DAY_MS, dirStats, HOUR_MS, isSymlink, pruneFilesOlderThan } from '../core/fs-safe.mjs';

function collectProfileSubdirs(baseDir, subPaths) {
  const dirs = [];
  if (!baseDir || !fs.existsSync(baseDir) || isSymlink(baseDir)) return dirs;
  let entries = [];
  try {
    entries = fs.readdirSync(baseDir, { withFileTypes: true });
  } catch {
    return dirs;
  }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    for (const rel of subPaths) {
      const target = path.join(baseDir, ent.name, ...rel);
      if (fs.existsSync(target) && !isSymlink(target)) dirs.push(target);
    }
  }
  return dirs;
}

function getChromeRoots(ctx) {
  if (ctx.osId === 'macos') {
    const userDataDirs = [
      path.join(ctx.paths.appSupport, 'Google', 'Chrome'),
      path.join(ctx.paths.appSupport, 'BraveSoftware', 'Brave-Browser'),
      path.join(ctx.paths.appSupport, 'Microsoft Edge'),
    ];
    return {
      osCache: [
        path.join(ctx.paths.caches, 'Google'),
        path.join(ctx.paths.caches, 'BraveSoftware'),
        path.join(ctx.paths.caches, 'Microsoft Edge'),
      ],
      chromeUserData: userDataDirs[0],
      userDataDirs,
      firefoxCacheRoots: [path.join(ctx.paths.caches, 'Firefox', 'Profiles')],
    };
  }
  if (ctx.osId === 'windows') {
    const userDataDirs = [
      path.join(ctx.paths.localAppData, 'Google', 'Chrome', 'User Data'),
      path.join(ctx.paths.localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data'),
      path.join(ctx.paths.localAppData, 'Microsoft', 'Edge', 'User Data'),
    ];
    const osCache = [];
    for (const u of userDataDirs) {
      osCache.push(...collectProfileSubdirs(u, [['Cache', 'Cache_Data'], ['Cache'], ['Code Cache']]));
    }
    return {
      osCache,
      chromeUserData: userDataDirs[0],
      userDataDirs,
      firefoxCacheRoots: [path.join(ctx.paths.localAppData, 'Mozilla', 'Firefox', 'Profiles')],
    };
  }
  const userDataDirs = [
    path.join(ctx.paths.appSupport, 'google-chrome'),
    path.join(ctx.paths.appSupport, 'BraveSoftware', 'Brave-Browser'),
    path.join(ctx.paths.appSupport, 'microsoft-edge'),
  ];
  return {
    osCache: [
      path.join(ctx.paths.caches, 'google-chrome'),
      path.join(ctx.paths.caches, 'chromium'),
      path.join(ctx.paths.caches, 'BraveSoftware'),
      path.join(ctx.paths.caches, 'microsoft-edge'),
    ],
    chromeUserData: userDataDirs[0],
    userDataDirs,
    firefoxCacheRoots: [path.join(ctx.paths.home, '.cache', 'mozilla', 'firefox')],
  };
}

function getProfileSwCacheDirs(userDataDirs) {
  const dirs = [];
  for (const base of userDataDirs) {
    dirs.push(
      ...collectProfileSubdirs(base, [
        ['Service Worker', 'CacheStorage'],
        ['Service Worker', 'ScriptCache'],
      ])
    );
    const crx = path.join(base, 'component_crx_cache');
    if (fs.existsSync(crx) && !isSymlink(crx)) dirs.push(crx);
  }
  return dirs;
}

export function createBrowserRules() {
  return [
    {
      id: 'browser:os-caches',
      category: 'browsers',
      label: 'Browser OS Disk Cache (Chrome / Brave / Edge)',
      description: 'Cache HTTP & GPU browser; cookies, login, history, & bookmark tidak tersentuh.',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: 'Cookies, Login Data, Bookmarks, Local Storage',
      scan(ctx) {
        const dirs = getChromeRoots(ctx).osCache.filter((d) => fs.existsSync(d));
        if (dirs.length === 0) return { available: false, bytes: 0, files: 0 };
        let bytes = 0;
        let files = 0;
        for (const d of dirs) {
          const r = ctx.force
            ? clearDirectorySafe(d, { dryRun: true, homeDir: ctx.paths.home })
            : pruneFilesOlderThan(d, 3 * DAY_MS, { nowMs: ctx.nowMs, dryRun: true, homeDir: ctx.paths.home });
          bytes += r.bytes;
          files += r.files;
        }
        return { available: true, bytes, files };
      },
      clean(ctx) {
        const dirs = getChromeRoots(ctx).osCache.filter((d) => fs.existsSync(d));
        let bytes = 0;
        let files = 0;
        let skippedLocked = 0;
        for (const d of dirs) {
          const r = ctx.force
            ? clearDirectorySafe(d, { dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home })
            : pruneFilesOlderThan(d, 3 * DAY_MS, { nowMs: ctx.nowMs, dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home });
          bytes += r.bytes;
          files += r.files;
          skippedLocked += r.skippedLocked;
        }
        return { bytes, files, skippedLocked };
      },
    },
    {
      id: 'browser:chrome-sw-and-crx',
      category: 'browsers',
      label: 'Chrome Service Worker Cache & Component Cache',
      description: 'Cache aset offline Service Worker (CacheStorage/ScriptCache) & component_crx_cache.',
      os: ['macos', 'linux', 'windows'],
      tier: 2,
      defaultEnabled: true,
      neverTouch: 'Service Worker/Database, Cookies, Login Data, Extensions',
      scan(ctx) {
        const dirs = getProfileSwCacheDirs(getChromeRoots(ctx).userDataDirs);
        if (dirs.length === 0) return { available: false, bytes: 0, files: 0 };
        let bytes = 0;
        let files = 0;
        for (const d of dirs) {
          const r = ctx.force
            ? clearDirectorySafe(d, { dryRun: true, homeDir: ctx.paths.home })
            : pruneFilesOlderThan(d, 7 * DAY_MS, { nowMs: ctx.nowMs, dryRun: true, homeDir: ctx.paths.home });
          bytes += r.bytes;
          files += r.files;
        }
        return { available: true, bytes, files };
      },
      clean(ctx) {
        const dirs = getProfileSwCacheDirs(getChromeRoots(ctx).userDataDirs);
        let bytes = 0;
        let files = 0;
        let skippedLocked = 0;
        for (const d of dirs) {
          const r = ctx.force
            ? clearDirectorySafe(d, { dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home })
            : pruneFilesOlderThan(d, 7 * DAY_MS, { nowMs: ctx.nowMs, dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home });
          bytes += r.bytes;
          files += r.files;
          skippedLocked += r.skippedLocked;
        }
        return { bytes, files, skippedLocked };
      },
    },
    {
      id: 'browser:firefox-cache',
      category: 'browsers',
      label: 'Firefox Disk Cache (cache2)',
      description: 'Cache HTTP Firefox di seluruh profil; bookmark, login, cookies, & ekstensi tetap aman.',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: 'places.sqlite, logins.json, cookies.sqlite, extensions',
      scan(ctx) {
        const dirs = [];
        for (const root of getChromeRoots(ctx).firefoxCacheRoots) {
          dirs.push(...collectProfileSubdirs(root, [['cache2']]));
        }
        if (dirs.length === 0) return { available: false, bytes: 0, files: 0 };
        let bytes = 0;
        let files = 0;
        for (const d of dirs) {
          const r = ctx.force
            ? clearDirectorySafe(d, { dryRun: true, homeDir: ctx.paths.home })
            : pruneFilesOlderThan(d, 3 * DAY_MS, { nowMs: ctx.nowMs, dryRun: true, homeDir: ctx.paths.home });
          bytes += r.bytes;
          files += r.files;
        }
        return { available: true, bytes, files };
      },
      clean(ctx) {
        const dirs = [];
        for (const root of getChromeRoots(ctx).firefoxCacheRoots) {
          dirs.push(...collectProfileSubdirs(root, [['cache2']]));
        }
        let bytes = 0;
        let files = 0;
        let skippedLocked = 0;
        for (const d of dirs) {
          const r = ctx.force
            ? clearDirectorySafe(d, { dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home })
            : pruneFilesOlderThan(d, 3 * DAY_MS, { nowMs: ctx.nowMs, dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home });
          bytes += r.bytes;
          files += r.files;
          skippedLocked += r.skippedLocked;
        }
        return { bytes, files, skippedLocked };
      },
    },
    {
      id: 'browser:chrome-ai-model',
      category: 'browsers',
      label: 'Chrome On-Device AI Model (OptGuideOnDeviceModel)',
      description: 'Model AI lokal Gemini Nano bawaan Chrome (~4 GB); tidak menyentuh login/bookmark.',
      os: ['macos', 'linux', 'windows'],
      tier: 2,
      defaultEnabled: true,
      neverTouch: 'Profiles, Cookies, Login Data, Bookmarks',
      scan(ctx) {
        const dir = path.join(getChromeRoots(ctx).chromeUserData, 'OptGuideOnDeviceModel');
        if (!fs.existsSync(dir)) return { available: false, bytes: 0, files: 0 };
        const st = dirStats(dir);
        return { available: true, bytes: st.bytes, files: st.files };
      },
      clean(ctx) {
        const dir = path.join(getChromeRoots(ctx).chromeUserData, 'OptGuideOnDeviceModel');
        if (!fs.existsSync(dir)) return { bytes: 0, files: 0, skippedLocked: 0 };
        let bytes = 0;
        let files = 0;
        let skippedLocked = 0;
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, ent.name);
          if (isSymlink(full)) continue;
          try {
            const st = fs.lstatSync(full);
            if (!ctx.force && ctx.nowMs - st.mtimeMs <= HOUR_MS) continue;
            if (ent.isDirectory()) {
              const r = clearDirectorySafe(full, { dryRun: ctx.dryRun, preserveRoot: false, allowedBase: dir, homeDir: ctx.paths.home });
              bytes += r.bytes;
              files += r.files;
              skippedLocked += r.skippedLocked;
            } else {
              if (!ctx.dryRun) fs.unlinkSync(full);
              bytes += st.size;
              files += 1;
            }
          } catch (err) {
            if (err && ['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) skippedLocked += 1;
          }
        }
        return { bytes, files, skippedLocked };
      },
    },
  ];
}
