import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { clearDirectorySafe, DAY_MS, dirStats, isSymlink, pruneFilesOlderThan, pruneStaleSubfolders } from '../core/fs-safe.mjs';

const BUN_THRESHOLD_BYTES = 250 * 1024 * 1024; // 250 MB

function makeDirCacheRule({ id, label, description, os, resolveDirs, ageMs, tier = 1, defaultEnabled = true, neverTouch = '' }) {
  return {
    id,
    category: 'dev-caches',
    label,
    description,
    os,
    tier,
    defaultEnabled,
    neverTouch,
    scan(ctx) {
      const dirs = resolveDirs(ctx).filter((d) => d && fs.existsSync(d));
      if (dirs.length === 0) return { available: false, bytes: 0, files: 0 };
      let bytes = 0;
      let files = 0;
      for (const dir of dirs) {
        const res = ctx.force
          ? clearDirectorySafe(dir, { dryRun: true, homeDir: ctx.paths.home })
          : pruneFilesOlderThan(dir, ageMs, { nowMs: ctx.nowMs, dryRun: true, homeDir: ctx.paths.home });
        bytes += res.bytes;
        files += res.files;
      }
      return { available: true, bytes, files };
    },
    clean(ctx) {
      const dirs = resolveDirs(ctx).filter((d) => d && fs.existsSync(d));
      let bytes = 0;
      let files = 0;
      let skippedLocked = 0;
      for (const dir of dirs) {
        const res = ctx.force
          ? clearDirectorySafe(dir, { dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home })
          : pruneFilesOlderThan(dir, ageMs, { nowMs: ctx.nowMs, dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home });
        bytes += res.bytes;
        files += res.files;
        skippedLocked += res.skippedLocked;
      }
      return { bytes, files, skippedLocked };
    },
  };
}

const TOOL_DOWNLOAD_STALE_MS = 30 * DAY_MS;

/**
 * Download caches of dev tools that re-fetch automatically when an entry is missing:
 * node-gyp headers, Next.js SWC binaries, DotSlash artifacts, Electron /
 * electron-builder zips, Deno remote & npm modules, Composer, NuGet HTTP cache,
 * and Vercel CLI builders. Paths follow each tool's own per-OS cache location.
 */
function resolveToolDownloadCacheDirs(ctx) {
  const home = ctx.paths.home;
  if (ctx.osId === 'windows') {
    const local = ctx.paths.localAppData;
    return [
      path.join(local, 'node-gyp', 'Cache'),
      path.join(local, 'next-swc'),
      path.join(local, 'dotslash'),
      path.join(local, 'electron', 'Cache'),
      path.join(local, 'electron-builder', 'Cache'),
      path.join(local, 'deno'),
      path.join(local, 'Composer'),
      path.join(local, 'NuGet', 'v3-cache'),
      path.join(local, 'com.vercel.cli'),
    ];
  }
  const cacheRoot = ctx.paths.caches; // macOS ~/Library/Caches, Linux $XDG_CACHE_HOME
  return [
    ...['node-gyp', 'next-swc', 'dotslash', 'electron', 'electron-builder', 'deno', 'composer', 'com.vercel.cli']
      .map((name) => path.join(cacheRoot, name)),
    path.join(home, '.composer', 'cache'),
    path.join(home, '.local', 'share', 'NuGet', 'v3-cache'),
    path.join(home, '.local', 'share', 'NuGet', 'http-cache'),
  ];
}

/**
 * Non-forced runs delete only *whole* stale entries (no file touched for 30 days)
 * plus loose top-level files of that age, so a binary/package that is still in use
 * is never left half-deleted. `--force` empties the caches completely.
 */
function runToolDownloadCaches(ctx) {
  const seen = new Set();
  let available = false;
  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;
  for (const dir of resolveToolDownloadCacheDirs(ctx)) {
    const resolved = path.resolve(dir);
    if (seen.has(resolved) || !fs.existsSync(resolved) || isSymlink(resolved)) continue;
    seen.add(resolved);
    available = true;
    const parts = ctx.force
      ? [clearDirectorySafe(resolved, { dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home })]
      : [
        pruneStaleSubfolders(resolved, TOOL_DOWNLOAD_STALE_MS, ctx),
        pruneFilesOlderThan(resolved, TOOL_DOWNLOAD_STALE_MS, {
          nowMs: ctx.nowMs,
          dryRun: ctx.dryRun,
          preserveRoot: true,
          homeDir: ctx.paths.home,
          filter: (full) => path.dirname(full) === resolved,
        }),
      ];
    for (const r of parts) {
      bytes += r.bytes;
      files += r.files;
      skippedLocked += r.skippedLocked || 0;
    }
  }
  return { available, bytes, files, skippedLocked };
}

/**
 * Playwright / Puppeteer browser binaries.
 *
 * WHY not age-based: a downloaded browser's files are never modified after
 * install, so "older than N days" would eventually delete the browser that is
 * still in use and break every test/MCP run until a manual reinstall. Instead we
 * remove only *superseded versions*:
 * - Puppeteer `~/.cache/puppeteer/<browser>/<platform>-<version>/` → keep the
 *   highest version per browser.
 * - Playwright `ms-playwright/<name>-<revision>/` → keep the highest revision per
 *   name, plus every revision still required by an installed Playwright package
 *   (Playwright's own `.links` registry → `<package>/browsers.json`).
 * `--force` follows the same keep rules: it never deletes the browser in use.
 */
function versionParts(name) {
  const m = name.match(/(\d+(?:\.\d+)*)$/);
  return m ? m[1].split('.').map(Number) : [];
}

function compareVersionDesc(a, b) {
  const va = versionParts(a);
  const vb = versionParts(b);
  for (let i = 0; i < Math.max(va.length, vb.length); i++) {
    const diff = (vb[i] ?? -1) - (va[i] ?? -1);
    if (diff !== 0) return diff;
  }
  return 0;
}

function listDirNames(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((ent) => ent.isDirectory() && !ent.name.startsWith('.') && !isSymlink(path.join(dir, ent.name)))
      .map((ent) => ent.name);
  } catch {
    return [];
  }
}

/** Revisions (`chromium-1140`, `chromium_headless_shell-1140`, …) still referenced by installed Playwright packages. */
function readPlaywrightLinkedRevisions(root) {
  const required = new Set();
  const linksDir = path.join(root, '.links');
  let linkFiles = [];
  try {
    linkFiles = fs.readdirSync(linksDir);
  } catch {
    return required;
  }
  for (const file of linkFiles) {
    try {
      const pkgDir = fs.readFileSync(path.join(linksDir, file), 'utf8').trim();
      const manifest = JSON.parse(fs.readFileSync(path.join(pkgDir, 'browsers.json'), 'utf8'));
      for (const b of manifest.browsers || []) {
        if (b && b.name && b.revision) required.add(`${String(b.name).replace(/-/g, '_')}-${b.revision}`);
      }
    } catch {
      // stale link (project deleted) or unreadable manifest → contributes nothing
    }
  }
  return required;
}

function collectBrowserVersionGroups(ctx) {
  const groups = [];
  const playwrightRoots = [
    path.join(ctx.paths.caches, 'ms-playwright'),
    path.join(ctx.paths.localAppData, 'ms-playwright'),
    path.join(ctx.paths.home, '.cache', 'ms-playwright'),
  ];
  const seen = new Set();
  for (const root of playwrightRoots.map((p) => path.resolve(p))) {
    if (seen.has(root) || !fs.existsSync(root) || isSymlink(root)) continue;
    seen.add(root);
    const linked = readPlaywrightLinkedRevisions(root);
    const byName = new Map();
    for (const name of listDirNames(root)) {
      const key = name.replace(/-\d+$/, '');
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(name);
    }
    for (const names of byName.values()) groups.push({ parent: root, names, keep: linked });
  }
  const puppeteerRoot = path.join(ctx.paths.home, '.cache', 'puppeteer');
  if (fs.existsSync(puppeteerRoot) && !isSymlink(puppeteerRoot)) {
    for (const browser of listDirNames(puppeteerRoot)) {
      const parent = path.join(puppeteerRoot, browser);
      groups.push({ parent, names: listDirNames(parent), keep: new Set() });
    }
  }
  return groups;
}

function runBrowserBinaryCache(ctx) {
  const groups = collectBrowserVersionGroups(ctx);
  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;
  for (const { parent, names, keep } of groups) {
    const [newest, ...older] = [...names].sort(compareVersionDesc);
    if (!newest) continue;
    for (const name of older) {
      if (keep.has(name)) continue;
      const r = clearDirectorySafe(path.join(parent, name), {
        dryRun: ctx.dryRun,
        preserveRoot: false,
        allowedBase: parent,
        homeDir: ctx.paths.home,
      });
      bytes += r.bytes;
      files += r.files;
      skippedLocked += r.skippedLocked;
    }
  }
  return { available: groups.length > 0, bytes, files, skippedLocked };
}

export function createDevCacheRules() {
  return [
    {
      id: 'dev:bun-cache',
      category: 'dev-caches',
      label: 'Bun Download Cache',
      description: 'Cache paket unduhan Bun (~/.bun/install/cache); paket global tetap utuh.',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: '~/.bun/install/global',
      scan(ctx) {
        const dir = path.join(ctx.paths.home, '.bun', 'install', 'cache');
        if (!fs.existsSync(dir)) return { available: false, bytes: 0, files: 0 };
        const st = dirStats(dir);
        const eligible = ctx.force || st.bytes > BUN_THRESHOLD_BYTES;
        return {
          available: true,
          bytes: eligible ? st.bytes : 0,
          files: eligible ? st.files : 0,
          detail: eligible ? '' : 'di bawah ambang 250 MB',
        };
      },
      clean(ctx) {
        const dir = path.join(ctx.paths.home, '.bun', 'install', 'cache');
        if (!fs.existsSync(dir)) return { bytes: 0, files: 0, skippedLocked: 0 };
        const st = dirStats(dir);
        if (!ctx.force && st.bytes <= BUN_THRESHOLD_BYTES) return { bytes: 0, files: 0, skippedLocked: 0 };
        if (!ctx.dryRun) {
          const res = spawnSync('bun', ['pm', 'cache', 'rm'], { stdio: 'ignore' });
          if (res.status !== 0) {
            return clearDirectorySafe(dir, { dryRun: false, preserveRoot: true, homeDir: ctx.paths.home });
          }
        }
        return { bytes: st.bytes, files: st.files, skippedLocked: 0 };
      },
    },
    makeDirCacheRule({
      id: 'dev:npm-cache',
      label: 'npm & npx Cache',
      description: 'Cache unduhan npm (_cacache, _npx, _logs) yang aman dibangun ulang.',
      os: ['macos', 'linux', 'windows'],
      ageMs: 3 * DAY_MS,
      resolveDirs: (ctx) => {
        const npmRoot = ctx.osId === 'windows'
          ? path.join(ctx.paths.localAppData, 'npm-cache')
          : path.join(ctx.paths.home, '.npm');
        return ctx.osId === 'windows'
          ? [npmRoot]
          : [path.join(npmRoot, '_cacache'), path.join(npmRoot, '_npx'), path.join(npmRoot, '_logs')];
      },
    }),
    makeDirCacheRule({
      id: 'dev:pnpm-yarn-cache',
      label: 'pnpm & Yarn Cache',
      description: 'Cache paket lokal pnpm & Yarn (> 7 hari).',
      os: ['macos', 'linux', 'windows'],
      ageMs: 7 * DAY_MS,
      resolveDirs: (ctx) => [
        path.join(ctx.paths.caches, 'pnpm'),
        path.join(ctx.paths.caches, 'Yarn'),
        path.join(ctx.paths.home, '.cache', 'yarn'),
      ],
    }),
    makeDirCacheRule({
      id: 'dev:homebrew-cache',
      label: 'Homebrew Cache',
      description: 'Arsip installer Homebrew lama (> 7 hari).',
      os: ['macos', 'linux'],
      ageMs: 7 * DAY_MS,
      resolveDirs: (ctx) => [
        path.join(ctx.paths.caches, 'Homebrew'),
        path.join(ctx.paths.home, '.cache', 'Homebrew'),
      ],
    }),
    makeDirCacheRule({
      id: 'dev:python-rust-cache',
      label: 'Python (pip/uv) & Rust (cargo) Cache',
      description: 'Cache wheel Python & registry download Cargo (> 7 hari).',
      os: ['macos', 'linux', 'windows'],
      ageMs: 7 * DAY_MS,
      resolveDirs: (ctx) => [
        path.join(ctx.paths.caches, 'pip'),
        path.join(ctx.paths.caches, 'uv'),
        path.join(ctx.paths.home, '.cache', 'pip'),
        path.join(ctx.paths.home, '.cache', 'uv'),
        path.join(ctx.paths.home, '.cargo', 'registry', 'cache'),
      ],
    }),
    makeDirCacheRule({
      id: 'dev:typescript-node-cache',
      label: 'TypeScript, Node Compile & Hyperframes Cache',
      description: 'Cache kompilasi TypeScript, Node V8 compile cache, & cache hyperframes.',
      os: ['macos', 'linux', 'windows'],
      ageMs: 3 * DAY_MS,
      resolveDirs: (ctx) => [
        path.join(ctx.paths.caches, 'typescript'),
        path.join(ctx.paths.home, '.cache', 'typescript'),
        path.join(ctx.paths.home, '.cache', 'hyperframes'),
        path.join(ctx.paths.tmp, 'node-compile-cache'),
      ],
    }),
    {
      id: 'dev:playwright-puppeteer',
      category: 'dev-caches',
      label: 'Playwright & Puppeteer Browser Cache',
      description: 'Hapus versi lama browser unduhan Playwright/Puppeteer; versi terbaru & versi yang masih dipakai proyek selalu disisakan.',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: 'Versi browser terbaru per jenis, versi yang masih tercatat di ms-playwright/.links, .links/',
      scan(ctx) {
        return runBrowserBinaryCache({ ...ctx, dryRun: true });
      },
      clean(ctx) {
        return runBrowserBinaryCache(ctx);
      },
    },
    {
      id: 'dev:tool-download-caches',
      category: 'dev-caches',
      label: 'Cache Unduhan Tool Dev (node-gyp, Next.js SWC, DotSlash, Electron, Deno, Composer, NuGet, Vercel)',
      description: 'Binary & paket unduhan yang tidak dipakai > 30 hari dihapus per folder utuh; tool-nya mengunduh ulang otomatis saat dibutuhkan.',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: 'Login/config tool (mis. Vercel auth.json di Application Support), ~/.nuget/packages, ~/.composer/auth.json, project vendor/ & node_modules/',
      scan(ctx) {
        return runToolDownloadCaches({ ...ctx, dryRun: true });
      },
      clean(ctx) {
        return runToolDownloadCaches(ctx);
      },
    },
    makeDirCacheRule({
      id: 'dev:xcode-gradle-cache',
      label: 'Xcode DerivedData, CoreSimulator, CocoaPods, Gradle & Go Cache',
      description: 'Cache build native mobile/backend lama (> 14 hari); rebuild berikutnya mungkin butuh compile ulang.',
      os: ['macos', 'linux', 'windows'],
      tier: 2,
      defaultEnabled: false,
      neverTouch: 'Xcode Archives, Provisioning Profiles, Source Code, ~/.m2',
      ageMs: 14 * DAY_MS,
      resolveDirs: (ctx) => {
        const base = [
          path.join(ctx.paths.home, '.gradle', 'caches'),
          path.join(ctx.paths.home, '.cache', 'go-build'),
          path.join(ctx.paths.caches, 'go-build'),
        ];
        if (ctx.osId === 'macos') {
          base.push(
            path.join(ctx.paths.home, 'Library', 'Developer', 'Xcode', 'DerivedData'),
            path.join(ctx.paths.home, 'Library', 'Developer', 'CoreSimulator', 'Caches'),
            path.join(ctx.paths.caches, 'CocoaPods')
          );
        }
        return base;
      },
    }),
  ];
}
