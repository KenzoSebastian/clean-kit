import fs from 'node:fs';
import path from 'node:path';
import {
  assertSafeDeleteTarget,
  clearDirectorySafe,
  DAY_MS,
  dirStats,
  isSymlink,
  pruneFilesOlderThan,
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

function pruneStaleSubfolders(parentDir, minAgeMs, ctx) {
  if (!parentDir || !fs.existsSync(parentDir) || isSymlink(parentDir)) {
    return { available: false, bytes: 0, files: 0, skippedLocked: 0 };
  }
  let bytes = 0;
  let files = 0;
  let skippedLocked = 0;
  for (const ent of fs.readdirSync(parentDir, { withFileTypes: true })) {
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
    for (const ent of fs.readdirSync(codexRoot, { withFileTypes: true })) {
      if (!ent.isFile() || !/^logs_.*\.sqlite(?:-(?:wal|shm))?$/i.test(ent.name)) continue;
      const full = path.join(codexRoot, ent.name);
      if (isSymlink(full)) continue;
      available = true;
      try {
        const st = fs.lstatSync(full);
        if (!ctx.force && ctx.nowMs - st.mtimeMs <= 3 * DAY_MS) continue;
        if (!ctx.dryRun) {
          assertSafeDeleteTarget(full, codexRoot, ctx.paths.home);
          fs.unlinkSync(full);
        }
        bytes += st.size;
        files += 1;
      } catch {
        skippedLocked += 1;
      }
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
      label: 'Cache & Debug Logs CLI AI Agents (Claude Code / Codex / OpenCode / Copilot)',
      description: 'Hanya debug logs, shell snapshots, & cache runtime sementara (> 3–7 hari); login, config, MEMORY.md, & chat history tetap utuh.',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: '~/.claude.json, settings.json, MEMORY.md, auth.json, opencode.db, ~/.gemini/tmp/chats, skills/',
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
      id: 'ai:agents-old-checkpoints',
      category: 'ai-agents',
      label: 'Checkpoint & Sesi AI Lama > 14 Hari (Claude file-history / Codex / Cline & Roo tasks)',
      description: 'Opt-in: hapus snapshot /rewind Claude, sesi Codex, & shadow Git checkpoints Cline/Roo Code > 14 hari.',
      os: ['macos', 'linux', 'windows'],
      tier: 2,
      defaultEnabled: false,
      neverTouch: 'Sesi/task <= 14 hari, auth.json, ~/.claude.json, MEMORY.md, source code',
      scan(ctx) {
        return runOldAgentCheckpoints({ ...ctx, dryRun: true });
      },
      clean(ctx) {
        return runOldAgentCheckpoints(ctx);
      },
    },
  ];
}
