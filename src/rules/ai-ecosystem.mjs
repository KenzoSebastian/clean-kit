import fs from 'node:fs';
import path from 'node:path';
import {
  assertSafeDeleteTarget,
  clearDirectorySafe,
  DAY_MS,
  isSymlink,
  pruneFilesOlderThan,
  pruneStaleSubfolders,
} from '../core/fs-safe.mjs';

const IDE_APP_NAMES = ['Cursor', 'Windsurf', 'Code', 'Trae', 'Kiro'];
const SHADOW_TASK_EXTENSIONS = [
  'saoudrizwan.claude-dev',
  'rooveterinaryinc.roo-cline',
  'kilocode.kilo-code',
];

function resolveIdeAppSupportBase(ctx) {
  return ctx.osId === 'windows' ? ctx.paths.roamingAppData : ctx.paths.appSupport;
}

function pruneDirAgeOrForce(dir, ageMs, ctx) {
  if (!dir || !fs.existsSync(dir) || isSymlink(dir)) {
    return { available: false, bytes: 0, files: 0, skippedLocked: 0 };
  }
  const r = ctx.force
    ? clearDirectorySafe(dir, { dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home })
    : pruneFilesOlderThan(dir, ageMs, { nowMs: ctx.nowMs, dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home });
  return { available: true, ...r };
}

function pruneOlderCachedDataHashes(cachedDataDir, ctx) {
  if (!cachedDataDir || !fs.existsSync(cachedDataDir) || isSymlink(cachedDataDir)) {
    return { available: false, bytes: 0, files: 0, skippedLocked: 0 };
  }
  const dirs = [];
  for (const ent of fs.readdirSync(cachedDataDir, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const full = path.join(cachedDataDir, ent.name);
    if (isSymlink(full)) continue;
    try {
      dirs.push({ full, mtimeMs: fs.statSync(full).mtimeMs });
    } catch {
      // skip unreadable
    }
  }
  dirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;
  for (const old of dirs.slice(1)) {
    const r = clearDirectorySafe(old.full, {
      dryRun: ctx.dryRun,
      preserveRoot: false,
      allowedBase: cachedDataDir,
      homeDir: ctx.paths.home,
    });
    bytes += r.bytes;
    files += r.files;
    skippedLocked += r.skippedLocked;
  }
  return { available: true, bytes, files, skippedLocked };
}

function listSubdirs(dir) {
  if (!dir || !fs.existsSync(dir) || isSymlink(dir)) return [];
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((ent) => ent.isDirectory())
      .map((ent) => path.join(dir, ent.name))
      .filter((full) => !isSymlink(full));
  } catch {
    return [];
  }
}

function runCliAgentsCache(ctx) {
  const claudeRoot = path.join(ctx.paths.home, '.claude');
  const codexRoot = path.join(ctx.paths.home, '.codex');
  const copilotRoot = path.join(ctx.paths.home, '.copilot');

  const dirTargets = [
    // Claude Code: debug logs, shell snapshots, external Node MCP/CLI cache
    { dir: path.join(claudeRoot, 'debug'), ageMs: 3 * DAY_MS },
    { dir: path.join(claudeRoot, 'shell-snapshots'), ageMs: 7 * DAY_MS },
    { dir: path.join(ctx.paths.caches, 'claude-cli-nodejs'), ageMs: 3 * DAY_MS },
    { dir: path.join(ctx.paths.home, '.cache', 'claude-cli-nodejs'), ageMs: 3 * DAY_MS },
    { dir: path.join(ctx.paths.localAppData, 'claude-cli-nodejs'), ageMs: 3 * DAY_MS },
    // OpenAI Codex CLI: cache & runtime logs (never auth.json / config.toml)
    { dir: path.join(codexRoot, 'cache'), ageMs: 3 * DAY_MS },
    { dir: path.join(codexRoot, 'log'), ageMs: 3 * DAY_MS },
    { dir: path.join(codexRoot, 'logs'), ageMs: 3 * DAY_MS },
    // OpenCode: provider cache & logs (never auth.json / opencode.db / storage)
    { dir: path.join(ctx.paths.home, '.cache', 'opencode'), ageMs: 3 * DAY_MS },
    { dir: path.join(ctx.paths.caches, 'opencode'), ageMs: 3 * DAY_MS },
    { dir: path.join(ctx.paths.localAppData, 'opencode', 'cache'), ageMs: 3 * DAY_MS },
    { dir: path.join(ctx.paths.home, '.local', 'share', 'opencode', 'log'), ageMs: 3 * DAY_MS },
    { dir: path.join(ctx.paths.localAppData, 'opencode', 'log'), ageMs: 3 * DAY_MS },
    // GitHub Copilot CLI: logs, cache, tmp
    { dir: path.join(copilotRoot, 'logs'), ageMs: 3 * DAY_MS },
    { dir: path.join(copilotRoot, 'cache'), ageMs: 3 * DAY_MS },
    { dir: path.join(copilotRoot, 'tmp'), ageMs: 3 * DAY_MS },
    { dir: path.join(ctx.paths.caches, 'copilot'), ageMs: 3 * DAY_MS },
    // Hermes Agent (Nous Research): gateway/error logs only — never state.db, auth.json, sessions/, memory or skills
    { dir: path.join(ctx.paths.home, '.hermes', 'logs'), ageMs: 7 * DAY_MS },
    ...listSubdirs(path.join(ctx.paths.home, '.hermes', 'profiles'))
      .map((profileDir) => ({ dir: path.join(profileDir, 'logs'), ageMs: 7 * DAY_MS })),
    // Factory Droid: CLI operational logs (sessions/ are handled by ai:agents-old-checkpoints)
    { dir: path.join(ctx.paths.home, '.factory', 'logs'), ageMs: 3 * DAY_MS },
    // Qwen Code: per-run process logs only (logs/sessions/ holds conversation segments → untouched)
    { dir: path.join(ctx.paths.home, '.qwen', 'logs', 'runs'), ageMs: 7 * DAY_MS },
    // goose (Block): CLI system logs + macOS desktop logs (sessions.db untouched)
    { dir: path.join(ctx.paths.home, '.local', 'state', 'goose', 'logs'), ageMs: 7 * DAY_MS },
    { dir: path.join(ctx.paths.home, 'Library', 'Logs', 'Goose'), ageMs: 7 * DAY_MS },
  ];

  const seen = new Set();
  let available = false;
  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;

  for (const { dir, ageMs } of dirTargets) {
    const resolved = path.resolve(dir);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    const r = pruneDirAgeOrForce(resolved, ageMs, ctx);
    if (r.available) available = true;
    bytes += r.bytes;
    files += r.files;
    skippedLocked += r.skippedLocked;
  }

  // Codex SQLite operational logs (`logs_*.sqlite*`, never touching `auth.json` or `sessions/`)
  if (fs.existsSync(codexRoot) && !isSymlink(codexRoot)) {
    const r = pruneSqliteLogSets(codexRoot, /^logs_.*\.sqlite$/i, ctx);
    if (r.available) available = true;
    bytes += r.bytes;
    files += r.files;
    skippedLocked += r.skippedLocked;
  }

  return { available, bytes, files, skippedLocked };
}

const SQLITE_SIDECARS = ['-wal', '-shm', '-journal'];
const SQLITE_FORCE_MIN_IDLE_MS = 60 * 60 * 1000;

/**
 * Deletes SQLite log databases together with their `-wal` / `-shm` / `-journal`
 * sidecars, judging staleness on the WHOLE set.
 *
 * WHY as a set: in WAL mode the main file's mtime only moves on checkpoint while
 * the `-wal` keeps growing, so per-file ageing could delete the main DB under a
 * live writer or strand a `-wal`/`-shm` that belongs to it (deleting `-shm` of an
 * open DB can corrupt it). The set is removed only when its NEWEST member is idle
 * for > 3 days — or > 1 hour under `--force`, so even a forced sweep never yanks
 * the database out from under a Codex session that is writing right now.
 */
function pruneSqliteLogSets(dir, mainPattern, ctx) {
  let available = false;
  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return { available, bytes, files, skippedLocked: 1 };
  }
  // Every entry name (files AND symlinks): a symlinked member must still be seen so
  // the whole set is skipped instead of being treated as missing or as an orphan.
  const names = new Set(entries.map((e) => e.name));
  const minIdleMs = ctx.force ? SQLITE_FORCE_MIN_IDLE_MS : 3 * DAY_MS;

  for (const name of names) {
    if (!mainPattern.test(name)) continue;
    available = true;
    // Sidecars first, main DB last: if an unlink fails midway, the main DB keeps its
    // own WAL instead of a stale WAL being left to pair with a freshly recreated DB.
    const members = [...SQLITE_SIDECARS.map((s) => `${name}${s}`).filter((n) => names.has(n)), name]
      .map((n) => path.join(dir, n));
    try {
      const stats = members.map((m) => fs.lstatSync(m));
      if (stats.some((st) => !st.isFile())) continue; // symlink / dir member: leave the whole set alone
      const newestMs = Math.max(...stats.map((st) => st.mtimeMs));
      if (ctx.nowMs - newestMs <= minIdleMs) continue;
      for (let i = 0; i < members.length; i += 1) {
        if (!ctx.dryRun) {
          assertSafeDeleteTarget(members[i], dir, ctx.paths.home);
          fs.unlinkSync(members[i]);
        }
        bytes += stats[i].size;
        files += 1;
      }
    } catch {
      skippedLocked += 1;
    }
  }

  // Orphan sidecars whose main DB is already gone carry no data worth keeping,
  // but still respect the idle window in case the DB is being recreated right now.
  for (const name of names) {
    const sidecar = SQLITE_SIDECARS.find((s) => name.endsWith(s));
    if (!sidecar) continue;
    const mainName = name.slice(0, -sidecar.length);
    if (!mainPattern.test(mainName) || names.has(mainName)) continue;
    available = true;
    const full = path.join(dir, name);
    try {
      const st = fs.lstatSync(full);
      if (!st.isFile()) continue;
      if (ctx.nowMs - st.mtimeMs <= minIdleMs) continue;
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

  return { available, bytes, files, skippedLocked };
}

function runIdeEditorsCache(ctx) {
  const baseSupport = resolveIdeAppSupportBase(ctx);
  let available = false;
  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;

  for (const appName of IDE_APP_NAMES) {
    const appDir = path.join(baseSupport, appName);
    if (fs.existsSync(appDir) && !isSymlink(appDir)) {
      const cacheSubs = [
        path.join(appDir, 'Cache', 'Cache_Data'),
        path.join(appDir, 'Code Cache'),
        path.join(appDir, 'GPUCache'),
        path.join(appDir, 'logs'),
        path.join(appDir, 'Crashpad'),
      ];
      for (const sub of cacheSubs) {
        const r = pruneDirAgeOrForce(sub, 3 * DAY_MS, ctx);
        if (r.available) available = true;
        bytes += r.bytes;
        files += r.files;
        skippedLocked += r.skippedLocked;
      }
      const cd = pruneOlderCachedDataHashes(path.join(appDir, 'CachedData'), ctx);
      if (cd.available) available = true;
      bytes += cd.bytes;
      files += cd.files;
      skippedLocked += cd.skippedLocked;
    }
  }

  const osCacheTargets = [
    // Zed native caches + Electron app OS caches (never touching ~/.config/zed or Windsurf cascade/)
    path.join(ctx.paths.caches, 'Zed'),
    path.join(ctx.paths.caches, 'dev.zed.Zed'),
    path.join(ctx.paths.home, '.cache', 'zed'),
    path.join(ctx.paths.localAppData, 'Zed', 'cache'),
    path.join(ctx.paths.localAppData, 'Zed', 'logs'),
    path.join(ctx.paths.caches, 'Cursor'),
    path.join(ctx.paths.caches, 'Windsurf'),
    path.join(ctx.paths.caches, 'Trae'),
    path.join(ctx.paths.caches, 'Kiro'),
    path.join(ctx.paths.caches, 'com.microsoft.VSCode.ShipIt'),
  ];

  const seen = new Set();
  for (const dir of osCacheTargets) {
    const resolved = path.resolve(dir);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    const r = pruneDirAgeOrForce(resolved, 3 * DAY_MS, ctx);
    if (r.available) available = true;
    bytes += r.bytes;
    files += r.files;
    skippedLocked += r.skippedLocked;
  }

  return { available, bytes, files, skippedLocked };
}

function runOldAgentCheckpoints(ctx) {
  const maxAge = 14 * DAY_MS;
  let available = false;
  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;

  // 1. Claude Code `/rewind` pre-edit snapshots (> 14 hari)
  const claudeFh = path.join(ctx.paths.home, '.claude', 'file-history');
  if (fs.existsSync(claudeFh) && !isSymlink(claudeFh)) {
    available = true;
    const r = pruneFilesOlderThan(claudeFh, maxAge, {
      nowMs: ctx.nowMs,
      dryRun: ctx.dryRun,
      preserveRoot: true,
      homeDir: ctx.paths.home,
    });
    bytes += r.bytes;
    files += r.files;
    skippedLocked += r.skippedLocked;
  }

  // 2. Codex CLI rollout sessions (> 14 hari)
  const codexSessions = path.join(ctx.paths.home, '.codex', 'sessions');
  if (fs.existsSync(codexSessions) && !isSymlink(codexSessions)) {
    available = true;
    const r = pruneFilesOlderThan(codexSessions, maxAge, {
      nowMs: ctx.nowMs,
      dryRun: ctx.dryRun,
      preserveRoot: true,
      homeDir: ctx.paths.home,
    });
    bytes += r.bytes;
    files += r.files;
    skippedLocked += r.skippedLocked;
  }

  // 3. Cline / Roo Code / Kilo Code shadow Git task checkpoints (> 14 hari) across IDEs
  const baseSupport = resolveIdeAppSupportBase(ctx);
  for (const appName of [...IDE_APP_NAMES, 'Antigravity IDE']) {
    for (const extId of SHADOW_TASK_EXTENSIONS) {
      const tasksDir = path.join(baseSupport, appName, 'User', 'globalStorage', extId, 'tasks');
      const r = pruneStaleSubfolders(tasksDir, maxAge, ctx);
      if (r.available) available = true;
      bytes += r.bytes;
      files += r.files;
      skippedLocked += r.skippedLocked;
    }
  }

  const addResult = (r) => {
    if (r.available) available = true;
    bytes += r.bytes;
    files += r.files;
    skippedLocked += r.skippedLocked || 0;
  };
  const pruneAged = (dir, filter = null) => {
    if (!dir || !fs.existsSync(dir) || isSymlink(dir)) return { available: false, bytes: 0, files: 0, skippedLocked: 0 };
    const r = pruneFilesOlderThan(dir, maxAge, {
      nowMs: ctx.nowMs,
      dryRun: ctx.dryRun,
      preserveRoot: true,
      homeDir: ctx.paths.home,
      filter,
    });
    return { available: true, ...r };
  };
  const isTranscript = (_full, name) => name.endsWith('.jsonl') || name.endsWith('.settings.json');

  // 4. Gemini CLI & Qwen Code: /restore checkpoints per project (chats/ & logs.json untouched)
  //    + Gemini shadow Git history per project, removed as a whole repo when stale.
  for (const tmpRoot of [path.join(ctx.paths.home, '.gemini', 'tmp'), path.join(ctx.paths.home, '.qwen', 'tmp')]) {
    for (const projectDir of listSubdirs(tmpRoot)) addResult(pruneAged(path.join(projectDir, 'checkpoints')));
  }
  addResult(pruneStaleSubfolders(path.join(ctx.paths.home, '.gemini', 'history'), maxAge, ctx));

  // 5. Hermes Agent JSONL transcripts (state.db stays the canonical session store)
  const hermesRoot = path.join(ctx.paths.home, '.hermes');
  for (const hermesHome of [hermesRoot, ...listSubdirs(path.join(hermesRoot, 'profiles'))]) {
    addResult(pruneAged(path.join(hermesHome, 'sessions'), (_full, name) => name.endsWith('.jsonl')));
  }

  // 6. Factory Droid session transcripts + per-session stats
  addResult(pruneAged(path.join(ctx.paths.home, '.factory', 'sessions'), isTranscript));

  return { available, bytes, files, skippedLocked };
}

/**
 * Old self-updating CLI releases (Claude Code native installer, Codex standalone).
 *
 * WHY: both CLIs auto-update by dropping a new full binary next to the old ones
 * (~200–400 MB each) and repointing a launcher symlink, but never delete the old
 * releases. We keep (a) whatever the launcher symlink points to and (b) the newest
 * release, and only delete other releases untouched for 2+ days so a session still
 * running the previous binary right after an update is not disturbed.
 */
const OLD_RELEASE_MIN_AGE_MS = 2 * DAY_MS;

function safeRealpath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

function pruneOldReleases(releasesDir, keepLinks, ctx) {
  if (!fs.existsSync(releasesDir) || isSymlink(releasesDir)) {
    return { available: false, bytes: 0, files: 0, skippedLocked: 0 };
  }
  const entries = [];
  for (const ent of fs.readdirSync(releasesDir, { withFileTypes: true })) {
    const full = path.join(releasesDir, ent.name);
    if (isSymlink(full)) continue;
    try {
      entries.push({ full, isDir: ent.isDirectory(), mtimeMs: fs.statSync(full).mtimeMs });
    } catch {
      // unreadable entry: leave it alone
    }
  }
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const keep = new Set(keepLinks.map(safeRealpath).filter(Boolean));
  if (entries[0]) keep.add(safeRealpath(entries[0].full));

  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;
  for (const entry of entries) {
    const real = safeRealpath(entry.full);
    if (keep.has(real)) continue;
    if (!ctx.force && ctx.nowMs - entry.mtimeMs <= OLD_RELEASE_MIN_AGE_MS) continue;
    try {
      if (entry.isDir) {
        const r = clearDirectorySafe(entry.full, { dryRun: ctx.dryRun, preserveRoot: false, allowedBase: releasesDir, homeDir: ctx.paths.home });
        bytes += r.bytes;
        files += r.files;
        skippedLocked += r.skippedLocked;
      } else {
        const st = fs.lstatSync(entry.full);
        if (!ctx.dryRun) {
          assertSafeDeleteTarget(entry.full, releasesDir, ctx.paths.home);
          fs.unlinkSync(entry.full);
        }
        bytes += st.size;
        files += 1;
      }
    } catch {
      skippedLocked += 1;
    }
  }
  return { available: true, bytes, files, skippedLocked };
}

function runOldCliReleases(ctx) {
  const home = ctx.paths.home;
  const exe = ctx.osId === 'windows' ? 'claude.exe' : 'claude';
  const targets = [
    {
      dir: path.join(home, '.local', 'share', 'claude', 'versions'),
      keepLinks: [path.join(home, '.local', 'bin', exe)],
    },
    {
      dir: path.join(home, '.codex', 'packages', 'standalone', 'releases'),
      keepLinks: [path.join(home, '.codex', 'packages', 'standalone', 'current')],
    },
  ];
  let available = false;
  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;
  for (const { dir, keepLinks } of targets) {
    const r = pruneOldReleases(dir, keepLinks, ctx);
    if (r.available) available = true;
    bytes += r.bytes;
    files += r.files;
    skippedLocked += r.skippedLocked;
  }
  return { available, bytes, files, skippedLocked };
}

/**
 * T3 Code runtime cleanup (`~/.t3` + Electron profile `t3code-v2`).
 *
 * WHY logs never use a blind `--force` wipe: T3 Code usually runs 24/7, so the
 * active `*.trace.ndjson`, `renderer-history.ndjson`, and per-thread
 * `provider/events.<threadId>.log` files may be open by the writer. Age (> 7 days)
 * is the only signal used for them. Under `--force`, only rotated archives
 * (`*.ndjson.<n>`, already closed by T3's own rotation) are swept regardless of age.
 *
 * Thread history lives in `statev2.sqlite` (never touched), so pruning provider
 * debug logs does not create sidebar "ghost threads" like the Antigravity case.
 */
const T3_ROTATED_LOG = /\.ndjson\.\d+$/;
const T3_ELECTRON_CACHE_SUBS = [
  ['Cache', 'Cache_Data'],
  ['Code Cache'],
  ['GPUCache'],
  ['DawnGraphiteCache'],
  ['DawnWebGPUCache'],
  ['GraphiteDawnCache'],
];

function runT3CodeRuntime(ctx) {
  let available = false;
  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;

  const logsDir = path.join(ctx.paths.home, '.t3', 'userdata', 'logs');
  if (fs.existsSync(logsDir) && !isSymlink(logsDir)) {
    available = true;
    const maxAge = 7 * DAY_MS;
    const r = pruneFilesOlderThan(logsDir, 0, {
      nowMs: ctx.nowMs,
      dryRun: ctx.dryRun,
      preserveRoot: true,
      homeDir: ctx.paths.home,
      filter: (_full, name, st) => (ctx.force && T3_ROTATED_LOG.test(name)) || ctx.nowMs - st.mtimeMs > maxAge,
    });
    bytes += r.bytes;
    files += r.files;
    skippedLocked += r.skippedLocked;
  }

  const appDir = path.join(ctx.paths.appSupport, 't3code-v2');
  if (fs.existsSync(appDir) && !isSymlink(appDir)) {
    for (const segments of T3_ELECTRON_CACHE_SUBS) {
      const r = pruneDirAgeOrForce(path.join(appDir, ...segments), 3 * DAY_MS, ctx);
      if (r.available) available = true;
      bytes += r.bytes;
      files += r.files;
      skippedLocked += r.skippedLocked;
    }
  }

  return { available, bytes, files, skippedLocked };
}

export function createAiEcosystemRules() {
  return [
    {
      id: 'ai:cli-agents-cache',
      category: 'ai-agents',
      label: 'Cache & Debug Logs CLI AI Agents (Claude Code / Codex / OpenCode / Copilot / Hermes / Factory / Qwen / goose)',
      description: 'Hanya debug logs, shell snapshots, & cache runtime sementara (> 3–7 hari); login, config, MEMORY.md, & chat history tetap utuh.',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: '~/.claude.json, settings.json, MEMORY.md, auth.json, opencode.db, ~/.gemini/tmp/chats, skills/, ~/.hermes/state.db & sessions/, ~/.factory/sessions, ~/.qwen/logs/sessions, goose sessions.db',
      scan(ctx) {
        return runCliAgentsCache({ ...ctx, dryRun: true });
      },
      clean(ctx) {
        return runCliAgentsCache(ctx);
      },
    },
    {
      id: 'ai:ide-editors-cache',
      category: 'ai-agents',
      label: 'AI IDE & Editor Caches (Cursor / Windsurf / VS Code / Trae / Kiro / Zed)',
      description: 'Bersihkan Cache_Data, Code Cache, GPUCache, logs, Crashpad, & CachedData lama (sisakan terbaru); chat/extensions/settings aman.',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: 'User/, globalStorage/, workspaceStorage/, ~/.codeium/windsurf/cascade/, ~/.config/zed/',
      scan(ctx) {
        return runIdeEditorsCache({ ...ctx, dryRun: true });
      },
      clean(ctx) {
        return runIdeEditorsCache(ctx);
      },
    },
    {
      id: 'ai:t3code-runtime',
      category: 'ai-agents',
      label: 'T3 Code Runtime Logs & Electron Cache',
      description: 'Hapus log ~/.t3 > 7 hari (rotasi *.ndjson.N juga saat --force) & cache Electron t3code-v2 > 3 hari; thread, login, & settings aman.',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: 'statev2.sqlite*, server-owner.sqlite*, secrets/, clerk/, providers/, attachments/, worktrees/, scratch/, settings.json, keybindings.json, IndexedDB, Local Storage, Partitions, Cookies',
      scan(ctx) {
        return runT3CodeRuntime({ ...ctx, dryRun: true });
      },
      clean(ctx) {
        return runT3CodeRuntime(ctx);
      },
    },
    {
      id: 'ai:old-cli-releases',
      category: 'ai-agents',
      label: 'Versi Lama CLI AI (Claude Code / Codex)',
      description: 'Hapus rilis lama hasil auto-update (~200–400 MB per versi); versi yang sedang dipakai & versi terbaru selalu disisakan.',
      os: ['macos', 'linux', 'windows'],
      tier: 2,
      defaultEnabled: true,
      neverTouch: 'Versi yang ditunjuk launcher (~/.local/bin/claude, codex current), versi terbaru, rilis < 2 hari, config & sesi',
      scan(ctx) {
        return runOldCliReleases({ ...ctx, dryRun: true });
      },
      clean(ctx) {
        return runOldCliReleases(ctx);
      },
    },
    {
      id: 'ai:agents-old-checkpoints',
      category: 'ai-agents',
      label: 'Checkpoint & Sesi AI Lama > 14 Hari (Claude / Codex / Gemini CLI / Qwen / Hermes / Factory / Cline & Roo)',
      description: 'Hapus snapshot /rewind Claude, sesi Codex, checkpoint & shadow history Gemini CLI/Qwen, transkrip JSONL Hermes & Factory, serta shadow Git Cline/Roo > 14 hari.',
      os: ['macos', 'linux', 'windows'],
      tier: 2,
      defaultEnabled: false,
      neverTouch: 'Sesi/task <= 14 hari, auth.json, ~/.claude.json, MEMORY.md, ~/.gemini/tmp/*/chats & logs.json, ~/.hermes/state.db & sessions.json, source code',
      scan(ctx) {
        return runOldAgentCheckpoints({ ...ctx, dryRun: true });
      },
      clean(ctx) {
        return runOldAgentCheckpoints(ctx);
      },
    },
  ];
}
