import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { clearDirectorySafe, DAY_MS, dirStats, pruneFilesOlderThan } from '../core/fs-safe.mjs';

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
    makeDirCacheRule({
      id: 'dev:playwright-puppeteer',
      label: 'Playwright & Puppeteer Browser Cache',
      description: 'Binary browser headless Playwright/Puppeteer lama (> 14 hari).',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      ageMs: 14 * DAY_MS,
      resolveDirs: (ctx) => [
        path.join(ctx.paths.caches, 'ms-playwright'),
        path.join(ctx.paths.localAppData, 'ms-playwright'),
        path.join(ctx.paths.home, '.cache', 'ms-playwright'),
        path.join(ctx.paths.home, '.cache', 'puppeteer'),
      ],
    }),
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
