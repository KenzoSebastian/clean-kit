import fs from 'node:fs';
import path from 'node:path';
import {
  assertSafeDeleteTarget,
  clearDirectorySafe,
  DAY_MS,
  dirStats,
  HOUR_MS,
  isSymlink,
  MEDIA_EXTS,
  pruneFilesOlderThan,
  removeEmptySubdirs,
} from '../core/fs-safe.mjs';

const BROWSER_TEMP_EXTS = new Set(['.mp4', '.webm', '.mov', '.png', '.jpg', '.jpeg', '.webp']);

function loadAnnotations(annDir) {
  const map = new Map();
  if (!fs.existsSync(annDir)) return map;
  for (const fn of fs.readdirSync(annDir)) {
    if (!fn.endsWith('.pbtxt')) continue;
    const cid = fn.slice(0, -6);
    const full = path.join(annDir, fn);
    try {
      const st = fs.statSync(full);
      const txt = fs.readFileSync(full, 'utf8');
      map.set(cid, {
        pinned: txt.includes('pinned: true'),
        starred: txt.includes('starred: true'),
        mtimeMs: st.mtimeMs,
      });
    } catch {
      // ignore
    }
  }
  return map;
}

function getIdePaths(ctx) {
  const baseSupport = ctx.osId === 'windows' ? ctx.paths.roamingAppData : ctx.paths.appSupport;
  return {
    cachedData: path.join(baseSupport, 'Antigravity IDE', 'CachedData'),
    httpCache: path.join(baseSupport, 'Antigravity IDE', 'Cache', 'Cache_Data'),
    appCaches: [
      path.join(ctx.paths.caches, 'com.google.antigravity-ide.ShipIt'),
      path.join(ctx.paths.caches, 'com.google.antigravity'),
    ],
  };
}

export function createAiAgentRules() {
  return [
    {
      id: 'ai:browser-recordings',
      category: 'ai-agents',
      label: 'Rekaman & Screenshot Sementara Subagent /browser (> 24 jam)',
      description: 'Hapus recording*.mp4/.webm & frame sementara di scratch/.system_generated; .user_uploaded/ 100% aman.',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: '.user_uploaded/, artifact gambar root sesi',
      scan(ctx) {
        const brainDir = path.join(ctx.paths.home, '.gemini', 'antigravity-cli', 'brain');
        if (!fs.existsSync(brainDir)) return { available: false, bytes: 0, files: 0 };
        const res = pruneFilesOlderThan(brainDir, 24 * HOUR_MS, {
          nowMs: ctx.nowMs,
          dryRun: true,
          skipNames: new Set(['.user_uploaded']),
          homeDir: ctx.paths.home,
          filter(full, name) {
            const ext = path.extname(name).toLowerCase();
            const rel = path.relative(brainDir, full);
            const isVideo = ext === '.mp4' || ext === '.webm' || ext === '.mov';
            const isGeneratedFrame =
              BROWSER_TEMP_EXTS.has(ext) &&
              (rel.includes(`${path.sep}scratch${path.sep}`) || rel.includes(`${path.sep}.system_generated${path.sep}`));
            return isVideo || isGeneratedFrame;
          },
        });
        return { available: true, bytes: res.bytes, files: res.files };
      },
      clean(ctx) {
        const brainDir = path.join(ctx.paths.home, '.gemini', 'antigravity-cli', 'brain');
        if (!fs.existsSync(brainDir)) return { bytes: 0, files: 0, skippedLocked: 0 };
        return pruneFilesOlderThan(brainDir, 24 * HOUR_MS, {
          nowMs: ctx.nowMs,
          dryRun: ctx.dryRun,
          preserveRoot: true,
          skipNames: new Set(['.user_uploaded']),
          homeDir: ctx.paths.home,
          filter(full, name) {
            const ext = path.extname(name).toLowerCase();
            const rel = path.relative(brainDir, full);
            const isVideo = ext === '.mp4' || ext === '.webm' || ext === '.mov';
            const isGeneratedFrame =
              BROWSER_TEMP_EXTS.has(ext) &&
              (rel.includes(`${path.sep}scratch${path.sep}`) || rel.includes(`${path.sep}.system_generated${path.sep}`));
            return isVideo || isGeneratedFrame;
          },
        });
      },
    },
    {
      id: 'ai:old-conversations',
      category: 'ai-agents',
      label: 'Riwayat Sesi & Log Teks AI Lama (> 7 hari)',
      description: 'Opt-in manual: hapus .db & log teks sesi > 7 hari (perhatian: judul di sidebar bisa tertinggal; disarankan hapus lewat UI/agy conversations clean).',
      os: ['macos', 'linux', 'windows'],
      tier: 2,
      defaultEnabled: false,
      explicitOnly: true,
      neverTouch: 'Sesi 7 hari terakhir, pinned/starred, .user_uploaded/, config/, bin/',
      scan(ctx) {
        return this.clean({ ...ctx, dryRun: true });
      },
      clean(ctx) {
        const cliRoot = path.join(ctx.paths.home, '.gemini', 'antigravity-cli');
        const convDir = path.join(cliRoot, 'conversations');
        const brainDir = path.join(cliRoot, 'brain');
        const annDir = path.join(cliRoot, 'annotations');
        if (!fs.existsSync(convDir)) return { available: false, bytes: 0, files: 0, skippedLocked: 0 };

        const annotations = loadAnnotations(annDir);
        let bytes = 0;
        let files = 0;
        let skippedLocked = 0;

        for (const fn of fs.readdirSync(convDir)) {
          if (!fn.endsWith('.db')) continue;
          const cid = fn.slice(0, -3);
          const ann = annotations.get(cid);
          if (ann?.pinned || ann?.starred) continue;

          const dbPath = path.join(convDir, fn);
          const brainPath = path.join(brainDir, cid);
          let latestMs = 0;
          try {
            latestMs = fs.statSync(dbPath).mtimeMs;
          } catch {
            continue;
          }
          const bStats = dirStats(brainPath);
          latestMs = Math.max(latestMs, bStats.latestMtimeMs, ann?.mtimeMs || 0);
          if (ctx.nowMs - latestMs <= 7 * DAY_MS) continue;

          for (const suffix of ['', '-wal', '-shm']) {
            const p = dbPath + suffix;
            if (!fs.existsSync(p) || isSymlink(p)) continue;
            try {
              bytes += fs.lstatSync(p).size;
              files += 1;
              if (!ctx.dryRun) {
                assertSafeDeleteTarget(p, convDir, ctx.paths.home);
                fs.unlinkSync(p);
              }
            } catch {
              skippedLocked += 1;
            }
          }

          const annPath = path.join(annDir, `${cid}.pbtxt`);
          if (!ctx.dryRun && fs.existsSync(annPath)) {
            try { fs.unlinkSync(annPath); } catch {}
          }

          if (fs.existsSync(brainPath) && !isSymlink(brainPath)) {
            const res = pruneFilesOlderThan(brainPath, 0, {
              nowMs: ctx.nowMs,
              dryRun: ctx.dryRun,
              preserveRoot: false,
              skipNames: new Set(['.user_uploaded']),
              allowedBase: brainDir,
              homeDir: ctx.paths.home,
              filter(_full, name) {
                return !MEDIA_EXTS.has(path.extname(name).toLowerCase());
              },
            });
            bytes += res.bytes;
            files += res.files;
            skippedLocked += res.skippedLocked;
          }
        }
        return { available: true, bytes, files, skippedLocked };
      },
    },
    {
      id: 'ai:runtime-logs-and-updaters',
      category: 'ai-agents',
      label: 'Log Runtime AI, Sisa Updater (ShipIt / agy.*.old) & IDE CachedData Lama',
      description: 'Bersihkan log > 3 hari, binary lama agy.*.old, folder ShipIt di $TMPDIR, & hash CachedData lama (sisakan terbaru).',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: 'Antigravity IDE/User, Cookies, Local Storage, ~/.gemini/config, agy aktif',
      scan(ctx) {
        return this.clean({ ...ctx, dryRun: true });
      },
      clean(ctx) {
        let bytes = 0;
        let files = 0;
        let skippedLocked = 0;
        let available = false;

        // 1. Runtime logs > 3 hari
        const logDirs = [
          path.join(ctx.paths.home, '.gemini', 'antigravity', 'log'),
          path.join(ctx.paths.home, '.gemini', 'antigravity-cli', 'log'),
          path.join(ctx.paths.home, '.gemini', 'logs'),
        ];
        for (const ld of logDirs) {
          if (!fs.existsSync(ld)) continue;
          available = true;
          const r = pruneFilesOlderThan(ld, 3 * DAY_MS, { nowMs: ctx.nowMs, dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home });
          bytes += r.bytes;
          files += r.files;
          skippedLocked += r.skippedLocked;
        }

        // 2. Sisa binary updater agy.*.old
        const binDirs = [
          ctx.paths.binDir,
          path.join(ctx.paths.home, '.gemini', 'bin'),
          path.join(ctx.paths.home, '.gemini', 'antigravity', 'bin'),
          path.join(ctx.paths.home, '.gemini', 'antigravity-cli', 'bin'),
        ];
        for (const dir of binDirs) {
          if (!fs.existsSync(dir)) continue;
          const mainExists = fs.existsSync(path.join(dir, 'agy')) || fs.existsSync(path.join(dir, 'agy.exe'));
          if (!mainExists) continue;
          available = true;
          for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (!ent.isFile() || !/^agy\.\d+\.old$/.test(ent.name)) continue;
            const full = path.join(dir, ent.name);
            try {
              const st = fs.lstatSync(full);
              if (!ctx.force && ctx.nowMs - st.mtimeMs <= HOUR_MS) continue;
              if (!ctx.dryRun) {
                assertSafeDeleteTarget(full, dir, ctx.paths.home);
                fs.unlinkSync(full);
              }
              bytes += st.size;
              files += 1;
            } catch {
              skippedLocked += 1;
            }
          }
        }

        // 3. Sisa ekstraktor ShipIt di $TMPDIR (> 1 jam)
        if (fs.existsSync(ctx.paths.tmp)) {
          for (const ent of fs.readdirSync(ctx.paths.tmp, { withFileTypes: true })) {
            if (!ent.name.startsWith('com.google.antigravity-ide.ShipIt.')) continue;
            available = true;
            const full = path.join(ctx.paths.tmp, ent.name);
            if (isSymlink(full)) continue;
            try {
              const st = fs.lstatSync(full);
              if (ctx.nowMs - st.mtimeMs <= HOUR_MS) continue;
              const r = ent.isDirectory()
                ? clearDirectorySafe(full, { dryRun: ctx.dryRun, preserveRoot: false, allowedBase: ctx.paths.tmp, homeDir: ctx.paths.home })
                : { bytes: st.size, files: 1, skippedLocked: 0 };
              if (!ent.isDirectory() && !ctx.dryRun) fs.unlinkSync(full);
              bytes += r.bytes;
              files += r.files;
              skippedLocked += r.skippedLocked;
            } catch {
              skippedLocked += 1;
            }
          }
        }

        // 4. Antigravity IDE CachedData (sisakan 1 versi terbaru) + HTTP Cache & ShipIt cache
        const ide = getIdePaths(ctx);
        if (fs.existsSync(ide.cachedData)) {
          available = true;
          const dirs = [];
          for (const ent of fs.readdirSync(ide.cachedData, { withFileTypes: true })) {
            if (!ent.isDirectory()) continue;
            const full = path.join(ide.cachedData, ent.name);
            if (isSymlink(full)) continue;
            try {
              dirs.push({ full, mtimeMs: fs.statSync(full).mtimeMs });
            } catch {}
          }
          dirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
          for (const old of dirs.slice(1)) {
            const r = clearDirectorySafe(old.full, { dryRun: ctx.dryRun, preserveRoot: false, allowedBase: ide.cachedData, homeDir: ctx.paths.home });
            bytes += r.bytes;
            files += r.files;
            skippedLocked += r.skippedLocked;
          }
        }

        for (const target of [ide.httpCache, ...ide.appCaches]) {
          if (!fs.existsSync(target)) continue;
          available = true;
          const r = ctx.force
            ? clearDirectorySafe(target, { dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home })
            : pruneFilesOlderThan(target, 3 * DAY_MS, { nowMs: ctx.nowMs, dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home });
          bytes += r.bytes;
          files += r.files;
          skippedLocked += r.skippedLocked;
        }

        // 5. Dump internal .system_generated/{logs,steps,tasks,messages} (> 3 hari; jaga >= 24 jam bahkan saat --force)
        const brainDir = path.join(ctx.paths.home, '.gemini', 'antigravity-cli', 'brain');
        const dumpMaxAge = ctx.force ? DAY_MS : 3 * DAY_MS;
        if (fs.existsSync(brainDir)) {
          for (const ent of fs.readdirSync(brainDir, { withFileTypes: true })) {
            if (!ent.isDirectory()) continue;
            const sysGenDir = path.join(brainDir, ent.name, '.system_generated');
            if (!fs.existsSync(sysGenDir) || isSymlink(sysGenDir)) continue;
            for (const sub of ['logs', 'steps', 'tasks', 'messages']) {
              const target = path.join(sysGenDir, sub);
              if (!fs.existsSync(target) || isSymlink(target)) continue;
              available = true;
              const r = pruneFilesOlderThan(target, dumpMaxAge, {
                nowMs: ctx.nowMs,
                dryRun: ctx.dryRun,
                preserveRoot: true,
                allowedBase: sysGenDir,
                homeDir: ctx.paths.home,
              });
              bytes += r.bytes;
              files += r.files;
              skippedLocked += r.skippedLocked;
            }
          }
        }

        // 6. Backup conversation_summaries.db.bak (> 3 hari)
        for (const subDir of ['antigravity-cli', 'antigravity']) {
          const bakPath = path.join(ctx.paths.home, '.gemini', subDir, 'conversation_summaries.db.bak');
          if (!fs.existsSync(bakPath) || isSymlink(bakPath)) continue;
          available = true;
          try {
            const st = fs.lstatSync(bakPath);
            if (!ctx.force && ctx.nowMs - st.mtimeMs <= 3 * DAY_MS) continue;
            if (!ctx.dryRun) {
              assertSafeDeleteTarget(bakPath, path.dirname(bakPath), ctx.paths.home);
              fs.unlinkSync(bakPath);
            }
            bytes += st.size;
            files += 1;
          } catch {
            skippedLocked += 1;
          }
        }

        return { available, bytes, files, skippedLocked };
      },
    },
  ];
}
