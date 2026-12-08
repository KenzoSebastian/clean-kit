import fs from 'node:fs';
import path from 'node:path';
import { clearDirectorySafe, DAY_MS, dirStats, HOUR_MS, isSymlink, pruneFilesOlderThan } from '../core/fs-safe.mjs';

function getChromeRoots(ctx) {
  if (ctx.osId === 'macos') {
    return {
      osCache: [
        path.join(ctx.paths.caches, 'Google'),
        path.join(ctx.paths.caches, 'BraveSoftware'),
        path.join(ctx.paths.caches, 'Microsoft Edge'),
      ],
      chromeUserData: path.join(ctx.paths.appSupport, 'Google', 'Chrome'),
    };
  }
  if (ctx.osId === 'windows') {
    return {
      osCache: [
        path.join(ctx.paths.localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Cache'),
        path.join(ctx.paths.localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache'),
      ],
      chromeUserData: path.join(ctx.paths.localAppData, 'Google', 'Chrome', 'User Data'),
    };
  }
  return {
    osCache: [
      path.join(ctx.paths.caches, 'google-chrome'),
      path.join(ctx.paths.caches, 'chromium'),
      path.join(ctx.paths.caches, 'BraveSoftware'),
    ],
    chromeUserData: path.join(ctx.paths.appSupport, 'google-chrome'),
  };
}

function getProfileSwCacheDirs(chromeUserData) {
  const dirs = [];
  if (!chromeUserData || !fs.existsSync(chromeUserData)) return dirs;
  for (const ent of fs.readdirSync(chromeUserData, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const sw = path.join(chromeUserData, ent.name, 'Service Worker');
    for (const sub of ['CacheStorage', 'ScriptCache']) {
      const target = path.join(sw, sub);
      if (fs.existsSync(target) && !isSymlink(target)) dirs.push(target);
    }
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
        const { chromeUserData } = getChromeRoots(ctx);
        const dirs = getProfileSwCacheDirs(chromeUserData);
        const crx = path.join(chromeUserData, 'component_crx_cache');
        if (fs.existsSync(crx)) dirs.push(crx);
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
        const { chromeUserData } = getChromeRoots(ctx);
        const dirs = getProfileSwCacheDirs(chromeUserData);
        const crx = path.join(chromeUserData, 'component_crx_cache');
        if (fs.existsSync(crx)) dirs.push(crx);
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
