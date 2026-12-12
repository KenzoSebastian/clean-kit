import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { runCleanup } from '../src/core/cleaner.mjs';
import { acquireLock, readJsonSafe, releaseLock } from '../src/core/config.mjs';
import { localDateKey } from '../src/core/format.mjs';
import { assertSafeDeleteTarget, clearDirectorySafe, DAY_MS, pruneStaleSubfolders } from '../src/core/fs-safe.mjs';
import { getOsPaths } from '../src/core/platform.mjs';
import { scanSystem } from '../src/core/scanner.mjs';
import { inspectRepoUpdate, pullRepoUpdate } from '../src/core/updater.mjs';
import { buildSystemdUnits, installLinuxSchedule, LINUX_ENABLE_COMMAND } from '../src/scheduler/linux.mjs';
import { buildLaunchAgentPlist } from '../src/scheduler/macos.mjs';
import { buildWindowsSilentVbs, buildWindowsTaskXml, currentWindowsUserId } from '../src/scheduler/windows.mjs';
import { getRulesForOs } from '../src/rules/index.mjs';
import { ensureMacosGhCredentialHelper } from '../src/ui/global-bin.mjs';

// import.meta.dirname only exists on Node >= 20.11; package.json supports Node >= 18.
const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * Split an `ExecStart=` value the way systemd does (systemd.syntax / systemd.service):
 * whitespace separates words, single/double quotes group them with C-style
 * escapes, then `%%` becomes `%` and `$$` becomes `$`. A model of systemd's rules,
 * so the unit can be checked on machines without systemd.
 */
function parseSystemdExecStart(line) {
  const words = [];
  const re = /'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|(\S+)/g;
  for (const m of line.matchAll(re)) {
    const raw = m[1] ?? m[2] ?? m[3];
    const quoted = m[1] !== undefined || m[2] !== undefined;
    const unescaped = quoted ? raw.replace(/\\(.)/g, '$1') : raw;
    words.push(unescaped.replaceAll('%%', '%').replaceAll('$$', '$'));
  }
  return words;
}

function makeTempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'clean-kit-test-'));
}

function touchFile(filePath, content = 'x', ageMs = 0) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
  if (ageMs > 0) {
    const t = new Date(Date.now() - ageMs);
    fs.utimesSync(filePath, t, t);
  }
}

test('assertSafeDeleteTarget blocks root, home, and out-of-bounds paths', () => {
  const home = makeTempHome();
  try {
    assert.throws(() => assertSafeDeleteTarget('/', null, home));
    assert.throws(() => assertSafeDeleteTarget(home, null, home));
    const allowed = path.join(home, 'Library', 'Caches', 'App');
    const outside = path.join(home, 'Documents', 'important.txt');
    assert.throws(() => assertSafeDeleteTarget(outside, allowed, home));
    assert.equal(assertSafeDeleteTarget(path.join(allowed, 'a.tmp'), allowed, home), path.join(allowed, 'a.tmp'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('clearDirectorySafe never follows symlinks outside cache boundary', () => {
  const home = makeTempHome();
  try {
    const secretFile = path.join(home, 'Documents', 'secret.txt');
    const cacheDir = path.join(home, 'Library', 'Caches', 'TestApp');
    const cacheFile = path.join(cacheDir, 'stale.bin');
    touchFile(secretFile, 'DO_NOT_DELETE');
    touchFile(cacheFile, '12345');
    fs.symlinkSync(path.dirname(secretFile), path.join(cacheDir, 'escape-link'));

    const res = clearDirectorySafe(cacheDir, { dryRun: false, preserveRoot: true, homeDir: home });
    assert.equal(res.files, 1);
    assert.equal(fs.existsSync(cacheFile), false);
    assert.equal(fs.readFileSync(secretFile, 'utf8'), 'DO_NOT_DELETE');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('WhatsApp rule cleans ONLY Caches & Logs while preserving Media, Stickers, and ChatStorage', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', {}, home);
    const waShared = path.join(paths.groupContainers, 'group.net.whatsapp.WhatsApp.shared');
    const cacheFile = path.join(waShared, 'Library', 'Caches', 'MediaStreaming', 'chunk.bin');
    const logFile = path.join(waShared, 'Logs', 'old.log');
    const mediaFile = path.join(waShared, 'Message', 'Media', '123@g.us', 'photo.jpg');
    const stickerFile = path.join(waShared, 'stickers', 'pack', 's.webp');
    const chatDb = path.join(waShared, 'ChatStorage.sqlite');

    touchFile(cacheFile, 'a'.repeat(1024), 5 * DAY_MS);
    touchFile(logFile, 'b'.repeat(512), 5 * DAY_MS);
    touchFile(mediaFile, 'PHOTO_KEEP', 30 * DAY_MS);
    touchFile(stickerFile, 'STICKER_KEEP', 30 * DAY_MS);
    touchFile(chatDb, 'CHAT_DB_KEEP', 30 * DAY_MS);

    const res = runCleanup({ paths, osId: 'macos', enabledRuleIds: ['app:whatsapp-cache'], dryRun: false, force: false });
    assert.equal(res.skipped, false);
    assert.equal(res.totalFiles, 2);
    assert.equal(fs.existsSync(cacheFile), false);
    assert.equal(fs.existsSync(logFile), false);
    assert.equal(fs.readFileSync(mediaFile, 'utf8'), 'PHOTO_KEEP');
    assert.equal(fs.readFileSync(stickerFile, 'utf8'), 'STICKER_KEEP');
    assert.equal(fs.readFileSync(chatDb, 'utf8'), 'CHAT_DB_KEEP');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('AI rules preserve .user_uploaded, pinned chats, newest IDE CachedData, and run once per day in --once mode', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', {}, home);
    const cliRoot = path.join(home, '.gemini', 'antigravity-cli');

    // Old unpinned session (> 7d) with uploaded image + browser video + transcript
    const oldId = 'old-session-1';
    touchFile(path.join(cliRoot, 'conversations', `${oldId}.db`), 'OLD_DB', 10 * DAY_MS);
    touchFile(path.join(cliRoot, 'brain', oldId, '.system_generated', 'logs', 't.jsonl'), 'OLD_LOG', 10 * DAY_MS);
    touchFile(path.join(cliRoot, 'brain', oldId, 'recording.mp4'), 'OLD_MP4', 3 * DAY_MS);
    const uploadedImg = path.join(cliRoot, 'brain', oldId, '.user_uploaded', 'me.jpg');
    touchFile(uploadedImg, 'USER_UPLOAD_KEEP', 10 * DAY_MS);

    // Old pinned session (> 7d) MUST survive
    const pinId = 'pinned-session-2';
    touchFile(path.join(cliRoot, 'conversations', `${pinId}.db`), 'PIN_DB', 12 * DAY_MS);
    touchFile(path.join(cliRoot, 'annotations', `${pinId}.pbtxt`), 'pinned: true\n', 12 * DAY_MS);

    // Two IDE CachedData hashes: keep newest, prune older
    const ideCached = path.join(paths.appSupport, 'Antigravity IDE', 'CachedData');
    const oldHashFile = path.join(ideCached, 'hash-old', 'v8.bin');
    const newHashFile = path.join(ideCached, 'hash-new', 'v8.bin');
    touchFile(oldHashFile, 'OLD_HASH', 20 * DAY_MS);
    touchFile(newHashFile, 'NEW_HASH', 1 * DAY_MS);
    const oldDirTime = new Date(Date.now() - 20 * DAY_MS);
    fs.utimesSync(path.dirname(oldHashFile), oldDirTime, oldDirTime);

    const enabled = ['ai:browser-recordings', 'ai:old-conversations', 'ai:runtime-logs-and-updaters'];
    const run1 = runCleanup({ paths, osId: 'macos', enabledRuleIds: enabled, dryRun: false, force: false, once: true });
    assert.equal(run1.skipped, false);
    // Legacy config containing ai:old-conversations must NOT auto-delete .db during normal/scheduled runs
    assert.equal(fs.existsSync(path.join(cliRoot, 'conversations', `${oldId}.db`)), true);
    assert.equal(fs.existsSync(path.join(cliRoot, 'brain', oldId, 'recording.mp4')), false);
    assert.equal(fs.readFileSync(uploadedImg, 'utf8'), 'USER_UPLOAD_KEEP');
    assert.equal(fs.existsSync(path.join(cliRoot, 'conversations', `${pinId}.db`)), true);
    assert.equal(fs.existsSync(oldHashFile), false);
    assert.equal(fs.existsSync(newHashFile), true);

    // Explicit --only=ai:old-conversations still works while preserving pinned chats & .user_uploaded
    const explicitRun = runCleanup({ paths, osId: 'macos', onlyRuleIds: ['ai:old-conversations'], dryRun: false, force: false });
    assert.equal(explicitRun.skipped, false);
    assert.equal(fs.existsSync(path.join(cliRoot, 'conversations', `${oldId}.db`)), false);
    assert.equal(fs.readFileSync(uploadedImg, 'utf8'), 'USER_UPLOAD_KEEP');
    assert.equal(fs.existsSync(path.join(cliRoot, 'conversations', `${pinId}.db`)), true);

    // Same calendar day with --once must skip cleanly
    const run2 = runCleanup({ paths, osId: 'macos', enabledRuleIds: enabled, dryRun: false, force: false, once: true });
    assert.equal(run2.skipped, true);
    assert.equal(run2.reason, 'already_cleaned_today');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Tier 3 project artifacts are never auto-deleted even if requested', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('linux', {}, home);
    const nmFile = path.join(home, 'project', 'demo', 'node_modules', 'pkg', 'index.js');
    touchFile(nmFile, 'KEEP_NM', 30 * DAY_MS);

    const res = runCleanup({ paths, osId: 'linux', enabledRuleIds: ['report:project-build-artifacts'], dryRun: false, force: true });
    assert.equal(res.totalFiles, 0);
    assert.equal(fs.existsSync(nmFile), true);

    const scan = scanSystem({ paths, osId: 'linux', tiers: [3] });
    assert.ok(scan.results.length >= 1);
    assert.ok(scan.results.every((r) => r.tier === 3), 'tier filter returns report-only rules only');
    assert.ok(scan.results.some((r) => r.id === 'report:project-build-artifacts'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Cross-OS scheduler builders include midnight + wake/boot catch-up directives', () => {
  const plist = buildLaunchAgentPlist({ cliEntry: '/app/cli.mjs', logPath: '/tmp/a.log', homeDir: '/Users/demo' });
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(plist, /<key>Hour<\/key>\s*<integer>0<\/integer>/);
  assert.match(plist, /<key>StartInterval<\/key>/);

  const systemd = buildSystemdUnits({ runtimePath: '/usr/bin/node', cliEntry: '/app/cli.mjs' });
  assert.match(systemd.timer, /OnCalendar=\*-\*-\* 00:00:00/);
  assert.match(systemd.timer, /Persistent=true/);

  const xml = buildWindowsTaskXml({ launcherPath: 'C:\\Users\\ken\\.clean-kit\\clean-kit-silent.vbs', userId: 'PC\\ken' });
  assert.match(xml, /<StartWhenAvailable>true<\/StartWhenAvailable>/);
  assert.match(xml, /<Command>wscript\.exe<\/Command>\s*<Arguments>\/\/B \/\/Nologo "C:\\Users\\ken\\\.clean-kit\\clean-kit-silent\.vbs"<\/Arguments>/);
  assert.doesNotMatch(xml, /node\.exe/);
  const vbs = buildWindowsSilentVbs({ runtimePath: 'C:\\Program Files\\nodejs\\node.exe', cliEntry: 'C:\\Users\\ken\\.clean-kit\\app\\bin\\cli.mjs' });
  assert.equal(
    vbs.split('\r\n')[1],
    'WScript.Quit sh.Run("""C:\\Program Files\\nodejs\\node.exe"" ""C:\\Users\\ken\\.clean-kit\\app\\bin\\cli.mjs"" --clean --once", 0, True)',
  );
  assert.match(xml, /<LogonTrigger>\s*<Enabled>true<\/Enabled>\s*<UserId>PC\\ken<\/UserId>/);
  assert.match(xml, /<Principal id="Author">\s*<UserId>PC\\ken<\/UserId>\s*<LogonType>InteractiveToken<\/LogonType>/);
  assert.equal(currentWindowsUserId({ USERNAME: 'ken', USERDOMAIN: 'PC' }), 'PC\\ken');
});

test('Linux schedule install reports active, or written-but-pending when systemctl fails (WSL/headless)', () => {
  const home = makeTempHome();
  const binDir = path.join(home, 'fakebin');
  const logFile = path.join(home, 'systemctl.log');
  const oldPath = process.env.PATH;
  const writeSystemctl = (exitCode, stderr = '') => {
    fs.mkdirSync(binDir, { recursive: true });
    const stub = path.join(binDir, 'systemctl');
    fs.writeFileSync(stub, `#!/bin/sh\necho "$*" >> "${logFile}"\n[ "$2" = "enable" ] && { printf '%s' "${stderr}" >&2; exit ${exitCode}; }\nexit 0\n`);
    fs.chmodSync(stub, 0o755);
  };
  try {
    process.env.PATH = `${binDir}:/usr/bin:/bin`;
    writeSystemctl(0);
    const ok = installLinuxSchedule({ runtimePath: '/usr/bin/node', cliEntry: '/app/cli.mjs', homeDir: home });
    assert.equal(ok.ok, true);
    assert.equal(ok.status, 'aktif');
    assert.ok(fs.existsSync(path.join(home, '.config', 'systemd', 'user', 'clean-kit.service')));
    assert.ok(fs.existsSync(ok.serviceFile));
    assert.match(fs.readFileSync(logFile, 'utf8'), /--user daemon-reload\n--user enable --now clean-kit.timer/);

    writeSystemctl(1, 'Failed to connect to bus: No medium found');
    const pending = installLinuxSchedule({ runtimePath: '/usr/bin/node', cliEntry: '/app/cli.mjs', homeDir: home });
    assert.equal(pending.ok, false);
    assert.equal(pending.pending, true);
    assert.match(pending.status, /tertulis, belum aktif \(Failed to connect to bus: No medium found\)/);
    assert.equal(pending.hint, `Aktifkan manual: ${LINUX_ENABLE_COMMAND}`);
    assert.ok(fs.existsSync(pending.serviceFile), 'unit files stay on disk so they can be enabled later');

    // No systemctl at all (WSL without systemd): still written, still pending, no throw.
    fs.rmSync(binDir, { recursive: true, force: true });
    process.env.PATH = path.join(home, 'empty');
    const missing = installLinuxSchedule({ runtimePath: '/usr/bin/node', cliEntry: '/app/cli.mjs', homeDir: home });
    assert.equal(missing.ok, false);
    assert.equal(missing.pending, true);
    assert.match(missing.status, /ENOENT/);
  } finally {
    process.env.PATH = oldPath;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Updater detects incoming commits, blocks pull on dirty tree, and fast-forwards when clean', () => {
  const root = makeTempHome();
  try {
    const bare = path.join(root, 'remote.git');
    const seed = path.join(root, 'seed');
    const client = path.join(root, 'client');
    const stateDir = path.join(root, 'state');

    execFileSync('git', ['init', '--bare', '-b', 'main', bare], { stdio: 'ignore' });
    execFileSync('git', ['clone', bare, seed], { stdio: 'ignore' });
    execFileSync('git', ['-C', seed, 'config', 'user.email', 'test@example.com']);
    execFileSync('git', ['-C', seed, 'config', 'user.name', 'Test']);
    fs.writeFileSync(path.join(seed, 'README.md'), 'v1\n', 'utf8');
    execFileSync('git', ['-C', seed, 'add', '.']);
    execFileSync('git', ['-C', seed, 'commit', '-m', 'init']);
    execFileSync('git', ['-C', seed, 'push', 'origin', 'main'], { stdio: 'ignore' });

    execFileSync('git', ['clone', bare, client], { stdio: 'ignore' });

    // Upstream pushes v2
    fs.writeFileSync(path.join(seed, 'README.md'), 'v2\n', 'utf8');
    execFileSync('git', ['-C', seed, 'add', '.']);
    execFileSync('git', ['-C', seed, 'commit', '-m', 'feat: update readme']);
    execFileSync('git', ['-C', seed, 'push', 'origin', 'main'], { stdio: 'ignore' });

    const fetchRes = inspectRepoUpdate(client, stateDir);
    assert.equal(fetchRes.ok, true);
    assert.equal(fetchRes.behind, 1);
    assert.equal(fetchRes.commits.length, 1);

    // Dirty tree must block pull safely
    fs.writeFileSync(path.join(client, 'local-note.txt'), 'dirty', 'utf8');
    const blocked = pullRepoUpdate(client, stateDir);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.dirtyCount, 1);
    fs.unlinkSync(path.join(client, 'local-note.txt'));

    // Clean tree fast-forwards and records timestamps
    const pulled = pullRepoUpdate(client, stateDir);
    assert.equal(pulled.ok, true);
    assert.equal(pulled.updated, true);
    assert.equal(pulled.behind, 1);
    assert.equal(fs.readFileSync(path.join(client, 'README.md'), 'utf8'), 'v2\n');

    const savedState = readJsonSafe(path.join(stateDir, 'state.json'), {});
    assert.ok(savedState.lastFetchAt);
    assert.ok(savedState.lastUpdateAt);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Running clean-kit without args on already-installed non-TTY prints status and preserves config', () => {
  const home = makeTempHome();
  try {
    const stateDir = path.join(home, '.clean-kit');
    fs.mkdirSync(stateDir, { recursive: true });
    const originalConfig = {
      osId: 'macos',
      enabledRules: ['tmp-logs'],
      scheduleEnabled: false,
      updatedAt: '2026-12-08T00:00:00.000Z',
    };
    fs.writeFileSync(path.join(stateDir, 'config.json'), JSON.stringify(originalConfig, null, 2), 'utf8');

    const cliPath = path.resolve(TEST_DIR, '..', 'bin', 'cli.mjs');
    const out = execFileSync(process.execPath, [cliPath], {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      encoding: 'utf8',
    });

    assert.match(out, /Status clean-kit/);
    assert.match(out, /clean-kit --setup/);

    const savedAfter = readJsonSafe(path.join(stateDir, 'config.json'), {});
    assert.deepEqual(savedAfter, originalConfig);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Cleaner writes clean-kit.log, tracks all-time savings, and respects empty enabledRules and only/exclude', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', process.env, home);
    const cacheFile = path.join(home, 'Library', 'Caches', 'Google', 'old-cache.bin');
    const waFile = path.join(home, 'Library', 'Group Containers', 'group.net.whatsapp.WhatsApp.shared', 'Library', 'Caches', 'tmp.bin');
    touchFile(cacheFile, 'browser-cache', 5 * DAY_MS);
    touchFile(waFile, 'wa-cache-data', 2 * DAY_MS);

    fs.mkdirSync(paths.stateDir, { recursive: true });
    fs.writeFileSync(path.join(paths.stateDir, 'config.json'), JSON.stringify({ enabledRules: [] }), 'utf8');

    // Empty enabledRules [] must NOT fallback to default rules
    const emptyRes = runCleanup({ paths, osId: 'macos', force: true });
    assert.equal(emptyRes.items.length, 0);
    assert.equal(fs.existsSync(cacheFile), true);

    // --only targets single rule, writes log + cumulative savings
    const onlyRes = runCleanup({ paths, osId: 'macos', onlyRuleIds: ['app:whatsapp-cache'], force: true });
    assert.equal(onlyRes.items.length, 1);
    assert.equal(onlyRes.items[0].id, 'app:whatsapp-cache');
    assert.equal(fs.existsSync(waFile), false);
    assert.equal(fs.existsSync(cacheFile), true);

    const logText = fs.readFileSync(path.join(paths.stateDir, 'clean-kit.log'), 'utf8');
    assert.match(logText, /WhatsApp Desktop Caches & Logs/);

    const st = readJsonSafe(path.join(paths.stateDir, 'state.json'), {});
    assert.equal(st.totalRuns, 2);
    assert.ok(st.totalFreedAllTimeBytes >= onlyRes.totalBytes);

    // --exclude prevents specified rule even when using explicit list
    const exRes = runCleanup({
      paths,
      osId: 'macos',
      enabledRuleIds: ['browser:os-caches'],
      excludeRuleIds: ['browser:os-caches'],
      force: true,
    });
    assert.equal(exRes.items.length, 0);
    assert.equal(fs.existsSync(cacheFile), true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Firefox cache, desktop apps cache, Playwright cache, and Trash (>30d) clean safely', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', process.env, home);
    const ffCache = path.join(home, 'Library', 'Caches', 'Firefox', 'Profiles', 'abc.default', 'cache2', 'entries', 'x');
    const ffBookmarks = path.join(home, 'Library', 'Application Support', 'Firefox', 'Profiles', 'abc.default', 'places.sqlite');
    const slackCache = path.join(home, 'Library', 'Caches', 'com.tinyspeck.slackmacgap', 'Cache.bin');
    const pwCache = path.join(home, 'Library', 'Caches', 'ms-playwright', 'chromium-1000', 'chrome');
    const pwNewest = path.join(home, 'Library', 'Caches', 'ms-playwright', 'chromium-1100', 'chrome');
    const oldTrash = path.join(home, '.Trash', 'old-installer.dmg');
    const recentTrash = path.join(home, '.Trash', 'recent-note.txt');

    touchFile(ffCache, 'ff', 5 * DAY_MS);
    touchFile(ffBookmarks, 'bookmarks', 40 * DAY_MS);
    touchFile(slackCache, 'slack', 5 * DAY_MS);
    touchFile(pwCache, 'pw', 20 * DAY_MS);
    touchFile(pwNewest, 'pw-new', 20 * DAY_MS);
    touchFile(oldTrash, 'old-trash', 40 * DAY_MS);
    touchFile(recentTrash, 'new-trash', 2 * DAY_MS);

    const res = runCleanup({
      paths,
      osId: 'macos',
      enabledRuleIds: ['browser:firefox-cache', 'app:desktop-apps-cache', 'dev:playwright-puppeteer', 'system:trash-old'],
      force: false,
    });

    assert.equal(res.skipped, false);
    assert.equal(fs.existsSync(ffCache), false);
    assert.equal(fs.existsSync(slackCache), false);
    assert.equal(fs.existsSync(pwCache), false, 'superseded Playwright revision removed');
    assert.equal(fs.existsSync(pwNewest), true, 'newest Playwright revision kept even when its files are old');
    assert.equal(fs.existsSync(oldTrash), false);
    assert.equal(fs.existsSync(recentTrash), true);
    assert.equal(fs.existsSync(ffBookmarks), true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('CLI handles invalid --os loudly and supports --logs & --only scan filtering', () => {
  const home = makeTempHome();
  try {
    const cliPath = path.resolve(TEST_DIR, '..', 'bin', 'cli.mjs');
    assert.throws(
      () => execFileSync(process.execPath, [cliPath, '--list-rules', '--os=invalid-os'], { encoding: 'utf8', stdio: 'pipe' }),
      /OS tidak dikenali/
    );

    const logPath = path.join(home, '.clean-kit', 'clean-kit.log');
    touchFile(logPath, '[Selasa, 8 Desember 2026 || 17:00 pm] Selesai: total dibersihkan 10.0 MB (5 file).\n');
    const logsOut = execFileSync(process.execPath, [cliPath, '--logs'], {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      encoding: 'utf8',
    });
    assert.match(logsOut, /Riwayat Log clean-kit/);
    assert.match(logsOut, /10\.0 MB/);

    const scanOut = execFileSync(process.execPath, [cliPath, '--scan', '--only=app:whatsapp-cache'], {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      encoding: 'utf8',
    });
    assert.match(scanOut, /WhatsApp Desktop Caches & Logs/);
    assert.doesNotMatch(scanOut, /Bun Download Cache/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('AI runtime rule prunes old .system_generated dumps & .db.bak while keeping recent session dumps and user plans intact', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', process.env, home);
    const cid = 'test-session-123';
    const oldLog = path.join(home, '.gemini', 'antigravity-cli', 'brain', cid, '.system_generated', 'logs', 'transcript_full.jsonl');
    const recentLog = path.join(home, '.gemini', 'antigravity-cli', 'brain', cid, '.system_generated', 'logs', 'active.jsonl');
    const planDoc = path.join(home, '.gemini', 'antigravity-cli', 'brain', cid, 'PLAN.md');
    const uploadedImg = path.join(home, '.gemini', 'antigravity-cli', 'brain', cid, '.user_uploaded', 'ref.png');
    const bakDb = path.join(home, '.gemini', 'antigravity-cli', 'conversation_summaries.db.bak');

    touchFile(oldLog, 'old-dump-data', 5 * DAY_MS);
    touchFile(recentLog, 'active-dump', 2 * 60 * 60 * 1000);
    touchFile(planDoc, '# Plan', 10 * DAY_MS);
    touchFile(uploadedImg, 'png', 20 * DAY_MS);
    touchFile(bakDb, 'bak', 10 * DAY_MS);

    const res = runCleanup({
      paths,
      osId: 'macos',
      enabledRuleIds: ['ai:runtime-logs-and-updaters'],
      force: true,
    });
    assert.equal(res.skipped, false);
    assert.equal(fs.existsSync(oldLog), false);
    assert.equal(fs.existsSync(bakDb), false);
    assert.equal(fs.existsSync(recentLog), true);
    assert.equal(fs.existsSync(planDoc), true);
    assert.equal(fs.existsSync(uploadedImg), true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Multi-AI CLI & IDE cache rules clean caches/logs safely while protecting auth, settings, MEMORY.md, cascade, and Gemini tmp chats', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', process.env, home);

    // Safe-to-delete targets
    const claudeDebug = path.join(home, '.claude', 'debug', 'trace.log');
    const claudeNodeCache = path.join(home, 'Library', 'Caches', 'claude-cli-nodejs', 'mcp.log');
    const codexCache = path.join(home, '.codex', 'cache', 'web.bin');
    const codexLogSqlite = path.join(home, '.codex', 'logs_2026.sqlite');
    const opencodeCache = path.join(home, '.cache', 'opencode', 'pkg.tgz');
    const opencodeLog = path.join(home, '.local', 'share', 'opencode', 'log', 'run.log');
    const copilotLog = path.join(home, '.copilot', 'logs', 'cli.log');
    const cursorOldCache = path.join(home, 'Library', 'Application Support', 'Cursor', 'Cache', 'Cache_Data', 'f_001');
    const cursorOldHash = path.join(home, 'Library', 'Application Support', 'Cursor', 'CachedData', 'hash-old', 'v8.bin');
    const cursorNewHash = path.join(home, 'Library', 'Application Support', 'Cursor', 'CachedData', 'hash-new', 'v8.bin');
    const zedCache = path.join(home, 'Library', 'Caches', 'Zed', 'shader.bin');

    // Strictly protected files (MUST NOT BE TOUCHED)
    const claudeJson = path.join(home, '.claude.json');
    const claudeSettings = path.join(home, '.claude', 'settings.json');
    const claudeMemory = path.join(home, '.claude', 'projects', 'abc', 'memory', 'MEMORY.md');
    const codexAuth = path.join(home, '.codex', 'auth.json');
    const opencodeAuth = path.join(home, '.local', 'share', 'opencode', 'auth.json');
    const opencodeDb = path.join(home, '.local', 'share', 'opencode', 'opencode.db');
    const geminiTmpChat = path.join(home, '.gemini', 'tmp', 'proj123', 'chats', 'session.json');
    const windsurfCascade = path.join(home, '.codeium', 'windsurf', 'cascade', 'history.pb');
    const cursorSettings = path.join(home, 'Library', 'Application Support', 'Cursor', 'User', 'settings.json');

    touchFile(claudeDebug, 'dbg', 5 * DAY_MS);
    touchFile(claudeNodeCache, 'mcp', 5 * DAY_MS);
    touchFile(codexCache, 'cache', 5 * DAY_MS);
    touchFile(codexLogSqlite, 'sql', 5 * DAY_MS);
    touchFile(opencodeCache, 'oc', 5 * DAY_MS);
    touchFile(opencodeLog, 'log', 5 * DAY_MS);
    touchFile(copilotLog, 'cp', 5 * DAY_MS);
    touchFile(cursorOldCache, 'cur', 5 * DAY_MS);
    touchFile(cursorOldHash, 'old-v8', 10 * DAY_MS);
    touchFile(cursorNewHash, 'new-v8', 1 * DAY_MS);
    const oldHashDir = path.dirname(cursorOldHash);
    const oldT = new Date(Date.now() - 10 * DAY_MS);
    fs.utimesSync(oldHashDir, oldT, oldT);
    touchFile(zedCache, 'zed', 5 * DAY_MS);

    for (const protectedFile of [
      claudeJson, claudeSettings, claudeMemory, codexAuth,
      opencodeAuth, opencodeDb, geminiTmpChat, windsurfCascade, cursorSettings,
    ]) {
      touchFile(protectedFile, 'KEEP_ME', 30 * DAY_MS);
    }

    const res = runCleanup({
      paths,
      osId: 'macos',
      enabledRuleIds: ['ai:cli-agents-cache', 'ai:ide-editors-cache'],
      force: true,
    });

    assert.equal(res.skipped, false);
    for (const cleaned of [
      claudeDebug, claudeNodeCache, codexCache, codexLogSqlite,
      opencodeCache, opencodeLog, copilotLog, cursorOldCache, cursorOldHash, zedCache,
    ]) {
      assert.equal(fs.existsSync(cleaned), false, `expected cleaned: ${cleaned}`);
    }
    assert.equal(fs.existsSync(cursorNewHash), true, 'newest CachedData hash must be preserved');
    for (const kept of [
      claudeJson, claudeSettings, claudeMemory, codexAuth,
      opencodeAuth, opencodeDb, geminiTmpChat, windsurfCascade, cursorSettings,
    ]) {
      assert.equal(fs.existsSync(kept), true, `protected file must remain: ${kept}`);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Opt-in ai:agents-old-checkpoints prunes >14d Claude file-history, Codex sessions, and Cline/Roo tasks while keeping recent tasks', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', process.env, home);
    const oldFh = path.join(home, '.claude', 'file-history', 'snap-old.txt');
    const newFh = path.join(home, '.claude', 'file-history', 'snap-new.txt');
    const oldCodexSess = path.join(home, '.codex', 'sessions', '2026', 'rollout-old.jsonl');
    const newCodexSess = path.join(home, '.codex', 'sessions', '2026', 'rollout-new.jsonl');
    const oldRooTaskFile = path.join(home, 'Library', 'Application Support', 'Code', 'User', 'globalStorage', 'rooveterinaryinc.roo-cline', 'tasks', 'task-old', 'shadow.pack');
    const newRooTaskFile = path.join(home, 'Library', 'Application Support', 'Code', 'User', 'globalStorage', 'rooveterinaryinc.roo-cline', 'tasks', 'task-active', 'shadow.pack');

    touchFile(oldFh, 'old', 20 * DAY_MS);
    touchFile(newFh, 'new', 2 * DAY_MS);
    touchFile(oldCodexSess, 'old', 20 * DAY_MS);
    touchFile(newCodexSess, 'new', 2 * DAY_MS);
    touchFile(oldRooTaskFile, 'old-git', 20 * DAY_MS);
    const oldTaskDir = path.dirname(oldRooTaskFile);
    const oldT = new Date(Date.now() - 20 * DAY_MS);
    fs.utimesSync(oldTaskDir, oldT, oldT);
    touchFile(newRooTaskFile, 'new-git', 1 * DAY_MS);

    const res = runCleanup({
      paths,
      osId: 'macos',
      enabledRuleIds: ['ai:agents-old-checkpoints'],
      force: true,
    });

    assert.equal(res.skipped, false);
    assert.equal(fs.existsSync(oldFh), false);
    assert.equal(fs.existsSync(oldCodexSess), false);
    assert.equal(fs.existsSync(oldRooTaskFile), false);
    assert.equal(fs.existsSync(newFh), true);
    assert.equal(fs.existsSync(newCodexSess), true);
    assert.equal(fs.existsSync(newRooTaskFile), true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('ai:t3code-runtime prunes old ~/.t3 logs & Electron caches, sweeps rotated traces only under --force, and never touches thread state or auth', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', process.env, home);
    const logs = path.join(home, '.t3', 'userdata', 'logs');
    const appDir = path.join(home, 'Library', 'Application Support', 't3code-v2');

    const oldProviderLog = path.join(logs, 'provider', 'events.old-thread.log');
    const oldTerminalLog = path.join(logs, 'terminals', 'term-old.log');
    const freshRotated = path.join(logs, 'server.trace.ndjson.1');
    const activeTrace = path.join(logs, 'server.trace.ndjson');
    const activeProviderLog = path.join(logs, 'provider', 'events.active-thread.log');
    const oldCodeCache = path.join(appDir, 'Code Cache', 'js', 'index');
    const oldCacheData = path.join(appDir, 'Cache', 'Cache_Data', 'f_001');
    const freshGpuCache = path.join(appDir, 'GPUCache', 'data_0');

    touchFile(oldProviderLog, 'old', 10 * DAY_MS);
    touchFile(oldTerminalLog, 'old', 10 * DAY_MS);
    touchFile(freshRotated, 'rotated', 1 * DAY_MS);
    touchFile(activeTrace, 'active', 0);
    touchFile(activeProviderLog, 'active', 1 * DAY_MS);
    touchFile(oldCodeCache, 'v8', 5 * DAY_MS);
    touchFile(oldCacheData, 'http', 5 * DAY_MS);
    touchFile(freshGpuCache, 'gpu', 1 * DAY_MS);

    const protectedFiles = [
      path.join(home, '.t3', 'userdata', 'statev2.sqlite'),
      path.join(home, '.t3', 'userdata', 'statev2.sqlite-wal'),
      path.join(home, '.t3', 'userdata', 'secrets', 'token.bin'),
      path.join(home, '.t3', 'userdata', 'settings.json'),
      path.join(home, '.t3', 'userdata', 'providers', 'antigravity', 'state.json'),
      path.join(home, '.t3', 'scratch', 'thread-x', 'notes.md'),
      path.join(appDir, 'Cookies'),
      path.join(appDir, 'Local Storage', 'leveldb', '000003.log'),
      path.join(appDir, 'IndexedDB', 'db', '000003.log'),
    ];
    for (const f of protectedFiles) touchFile(f, 'KEEP_ME', 30 * DAY_MS);

    // Scheduled (age-based) run: rotated-but-fresh trace survives.
    const scheduled = runCleanup({ paths, osId: 'macos', enabledRuleIds: ['ai:t3code-runtime'], force: false });
    assert.equal(scheduled.skipped, false);
    for (const cleaned of [oldProviderLog, oldTerminalLog, oldCodeCache, oldCacheData]) {
      assert.equal(fs.existsSync(cleaned), false, `expected cleaned: ${cleaned}`);
    }
    for (const kept of [freshRotated, activeTrace, activeProviderLog, freshGpuCache]) {
      assert.equal(fs.existsSync(kept), true, `expected kept on scheduled run: ${kept}`);
    }

    // --force: rotated archive goes, active writer files still stay.
    runCleanup({ paths, osId: 'macos', enabledRuleIds: ['ai:t3code-runtime'], force: true });
    assert.equal(fs.existsSync(freshRotated), false, 'rotated trace must be swept under --force');
    assert.equal(fs.existsSync(activeTrace), true, 'active trace must never be force-wiped');
    assert.equal(fs.existsSync(activeProviderLog), true, 'recent provider log must never be force-wiped');

    for (const kept of protectedFiles) {
      assert.equal(fs.existsSync(kept), true, `protected file must remain: ${kept}`);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('renderTable keeps every line the same visible width, wraps long text inside its cell, and ignores ANSI colours when measuring', async () => {
  const { renderTable, visibleLength } = await import('../src/core/table.mjs');
  const longText = 'kata '.repeat(60).trim();
  const out = renderTable({
    maxWidth: 60,
    rowSeparators: true,
    columns: [{ header: 'ID' }, { header: 'Ukuran', align: 'right' }, { header: 'Keterangan', wrap: true }],
    rows: [
      { section: '\x1b[32m● Aman (2 aturan)\x1b[0m' },
      { cells: ['\x1b[32m●\x1b[0m a:b', '1.0 MB', [{ text: longText }, { text: 'Dilindungi: /very/long/path/'.repeat(4), style: (s) => `\x1b[2m${s}\x1b[0m` }]] },
      { cells: ['c:d', '0 B', [{ text: 'pendek' }]] },
    ],
  });
  const lines = out.split('\n');
  const widths = new Set(lines.map((l) => [...l.replace(/\x1b\[[0-9;]*m/g, '')].length));
  assert.equal(widths.size, 1, `all table lines must share one width, got ${[...widths].join(', ')}`);
  assert.ok([...widths][0] <= 60, 'table must fit maxWidth');
  assert.ok(lines.length > 8, 'long text must wrap onto several lines');
  assert.ok(out.includes('│ ● Aman (2 aturan)'.replace('● Aman', '\x1b[32m● Aman')), 'section row spans the table');
  assert.equal(visibleLength('\x1b[31mabc\x1b[0m'), 3);
});

test('interactive prompt helpers keep one terminal row per line and keep the cursor (plus its group heading) inside the scroll window', async () => {
  const { truncateLine, computeScrollOffset } = await import('../src/ui/prompts.mjs');
  const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

  const long = `\x1b[32m${'x'.repeat(200)}\x1b[0m`;
  const cut = truncateLine(long, 40);
  assert.equal(strip(cut).length, 39, 'truncated to columns - 1 visible chars');
  assert.ok(strip(cut).endsWith('…'));
  assert.ok(cut.startsWith('\x1b[32m'), 'colour codes are preserved');
  assert.equal(truncateLine('pendek', 40), 'pendek');

  const heading = new Set([0, 11]);
  const isHeading = (i) => heading.has(i);
  assert.equal(computeScrollOffset({ cursor: 3, offset: 0, visible: 30, total: 18, isHeading }), 0, 'short lists never scroll');
  assert.equal(computeScrollOffset({ cursor: 1, offset: 5, visible: 8, total: 18, isHeading }), 0, 'heading above the cursor is pulled into view');
  const down = computeScrollOffset({ cursor: 12, offset: 0, visible: 8, total: 18, isHeading });
  assert.ok(12 >= down && 12 < down + 8, 'cursor stays visible when moving down');
  assert.equal(computeScrollOffset({ cursor: 17, offset: 0, visible: 8, total: 18, isHeading }), 10, 'offset never runs past the end');
});

test('dev:tool-download-caches removes only whole stale entries (>30d), keeps in-use entries intact, wipes all under --force, and never touches tool logins', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', process.env, home);
    const caches = path.join(home, 'Library', 'Caches');
    const staleDot = path.join(caches, 'dotslash', '10', 'old-artifact', 'rg');
    // In-use entry: one old file (extracted binary keeps archive mtime) + one fresh file → must stay complete.
    const inUseOldFile = path.join(caches, 'dotslash', 'bd', 'artifact', 'bin', 'tool');
    const inUseFreshFile = path.join(caches, 'dotslash', 'bd', 'artifact', '.lock');
    const staleGyp = path.join(caches, 'node-gyp', '18.0.0', 'include', 'node.h');
    const staleSwc = path.join(caches, 'next-swc', 'swc-darwin-arm64-15.0.0.tgz');
    const freshSwc = path.join(caches, 'next-swc', 'swc-darwin-arm64-16.4.6.tgz');
    const staleNuget = path.join(home, '.local', 'share', 'NuGet', 'v3-cache', 'abc', 'list.json');
    const vercelAuth = path.join(home, 'Library', 'Application Support', 'com.vercel.cli', 'auth.json');
    const composerAuth = path.join(home, '.composer', 'auth.json');
    const nugetPackages = path.join(home, '.nuget', 'packages', 'newtonsoft.json', '13.0.1', 'lib.dll');

    touchFile(staleDot, 'bin', 40 * DAY_MS);
    fs.utimesSync(path.dirname(staleDot), new Date(Date.now() - 40 * DAY_MS), new Date(Date.now() - 40 * DAY_MS));
    fs.utimesSync(path.join(caches, 'dotslash', '10'), new Date(Date.now() - 40 * DAY_MS), new Date(Date.now() - 40 * DAY_MS));
    touchFile(inUseOldFile, 'bin', 90 * DAY_MS);
    touchFile(inUseFreshFile, 'lock', 1 * DAY_MS);
    touchFile(staleGyp, 'h', 40 * DAY_MS);
    for (const d of [path.dirname(staleGyp), path.join(caches, 'node-gyp', '18.0.0')]) fs.utimesSync(d, new Date(Date.now() - 40 * DAY_MS), new Date(Date.now() - 40 * DAY_MS));
    touchFile(staleSwc, 'tgz', 40 * DAY_MS);
    touchFile(freshSwc, 'tgz', 2 * DAY_MS);
    touchFile(staleNuget, '{}', 40 * DAY_MS);
    for (const d of [path.dirname(staleNuget)]) fs.utimesSync(d, new Date(Date.now() - 40 * DAY_MS), new Date(Date.now() - 40 * DAY_MS));
    touchFile(vercelAuth, '{"token":"x"}', 90 * DAY_MS);
    touchFile(composerAuth, '{}', 90 * DAY_MS);
    touchFile(nugetPackages, 'dll', 90 * DAY_MS);

    runCleanup({ paths, osId: 'macos', enabledRuleIds: ['dev:tool-download-caches'] });

    assert.equal(fs.existsSync(staleDot), false, 'stale DotSlash entry removed');
    assert.equal(fs.existsSync(inUseOldFile), true, 'old file inside an in-use entry is kept (no half-deleted binary)');
    assert.equal(fs.existsSync(inUseFreshFile), true);
    assert.equal(fs.existsSync(staleGyp), false);
    assert.equal(fs.existsSync(staleSwc), false, 'stale loose top-level archive removed');
    assert.equal(fs.existsSync(freshSwc), true);
    assert.equal(fs.existsSync(staleNuget), false);

    const forced = runCleanup({ paths, osId: 'macos', enabledRuleIds: ['dev:tool-download-caches'], force: true });
    assert.equal(forced.skipped, false);
    assert.equal(fs.existsSync(inUseOldFile), false, '--force empties the caches');
    assert.equal(fs.existsSync(freshSwc), false);

    for (const p of [vercelAuth, composerAuth, nugetPackages]) assert.equal(fs.existsSync(p), true, `protected: ${p}`);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('ai:cli-agents-cache cleans old Hermes/Factory/Qwen/goose logs but never their sessions, state DB, or credentials', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('linux', { XDG_CACHE_HOME: '', XDG_CONFIG_HOME: '', XDG_DATA_HOME: '' }, home);
    const oldLogs = [
      path.join(home, '.hermes', 'logs', 'gateway.log'),
      path.join(home, '.hermes', 'profiles', 'work', 'logs', 'errors.log'),
      path.join(home, '.factory', 'logs', 'droid-log-single.log'),
      path.join(home, '.qwen', 'logs', 'runs', 'run-1', 'qwen.log'),
      path.join(home, '.local', 'state', 'goose', 'logs', 'cli', 'goose.log'),
    ];
    const freshHermesLog = path.join(home, '.hermes', 'logs', 'gateway.1.log');
    const protectedFiles = [
      path.join(home, '.hermes', 'state.db'),
      path.join(home, '.hermes', 'auth.json'),
      path.join(home, '.hermes', 'sessions', 'old-chat.jsonl'),
      path.join(home, '.factory', 'sessions', '-home-me-app', 'sess.jsonl'),
      path.join(home, '.qwen', 'logs', 'sessions', 'p1', 's1', 'segments', '0.jsonl'),
      path.join(home, '.local', 'share', 'goose', 'sessions', 'sessions.db'),
    ];
    for (const f of oldLogs) touchFile(f, 'log', 20 * DAY_MS);
    touchFile(freshHermesLog, 'log', 1 * DAY_MS);
    for (const f of protectedFiles) touchFile(f, 'keep', 60 * DAY_MS);

    runCleanup({ paths, osId: 'linux', enabledRuleIds: ['ai:cli-agents-cache'] });

    for (const f of oldLogs) assert.equal(fs.existsSync(f), false, `old log removed: ${f}`);
    assert.equal(fs.existsSync(freshHermesLog), true);
    for (const f of protectedFiles) assert.equal(fs.existsSync(f), true, `protected: ${f}`);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('ai:agents-old-checkpoints prunes >14d Gemini/Qwen checkpoints, stale Gemini shadow history, Hermes & Factory transcripts while keeping chats, state DB, and recent data', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', process.env, home);
    const old = 20 * DAY_MS;
    const removed = [
      path.join(home, '.gemini', 'tmp', 'proj-a', 'checkpoints', 'cp-old.json'),
      path.join(home, '.qwen', 'tmp', 'hash-b', 'checkpoints', 'cp-old.json'),
      path.join(home, '.gemini', 'history', 'hash-stale', 'objects', 'pack.pack'),
      path.join(home, '.hermes', 'sessions', 'chat-old.jsonl'),
      path.join(home, '.hermes', 'profiles', 'work', 'sessions', 'chat-old.jsonl'),
      path.join(home, '.factory', 'sessions', '-Users-me-app', 'sess-old.jsonl'),
      path.join(home, '.factory', 'sessions', '-Users-me-app', 'sess-old.settings.json'),
    ];
    const kept = [
      path.join(home, '.gemini', 'tmp', 'proj-a', 'chats', 'session-old.json'),
      path.join(home, '.gemini', 'tmp', 'proj-a', 'logs.json'),
      path.join(home, '.gemini', 'tmp', 'proj-a', 'checkpoints', 'cp-new.json'),
      path.join(home, '.hermes', 'state.db'),
      path.join(home, '.hermes', 'sessions', 'sessions.json'),
      path.join(home, '.hermes', 'sessions', 'chat-new.jsonl'),
      path.join(home, '.factory', 'sessions', '-Users-me-app', 'sess-new.jsonl'),
    ];
    for (const f of removed) touchFile(f, 'old', old);
    const staleHistory = path.join(home, '.gemini', 'history', 'hash-stale');
    for (const d of [path.join(staleHistory, 'objects'), staleHistory]) fs.utimesSync(d, new Date(Date.now() - old), new Date(Date.now() - old));
    const activeHistoryFile = path.join(home, '.gemini', 'history', 'hash-active', 'objects', 'old.pack');
    touchFile(activeHistoryFile, 'old-but-repo-active', old);
    touchFile(path.join(home, '.gemini', 'history', 'hash-active', 'HEAD'), 'ref', 1 * DAY_MS);
    for (const f of kept) {
      const recent = f.includes('-new') || f.endsWith('HEAD');
      touchFile(f, 'keep', recent ? 1 * DAY_MS : 60 * DAY_MS);
    }

    runCleanup({ paths, osId: 'macos', enabledRuleIds: ['ai:agents-old-checkpoints'], force: true });

    for (const f of removed) assert.equal(fs.existsSync(f), false, `removed: ${f}`);
    for (const f of kept) assert.equal(fs.existsSync(f), true, `kept: ${f}`);
    assert.equal(fs.existsSync(activeHistoryFile), true, 'an active shadow repo is never partially pruned');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('ai:old-cli-releases keeps the launcher target and newest release, removes older Claude Code & Codex releases, and spares just-replaced ones', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', process.env, home);
    const claudeVersions = path.join(home, '.local', 'share', 'claude', 'versions');
    const codexReleases = path.join(home, '.codex', 'packages', 'standalone', 'releases');
    const ageFile = (f, ms) => { const t = new Date(Date.now() - ms); fs.utimesSync(f, t, t); };

    const cOld = path.join(claudeVersions, '2.1.100');
    const cPinned = path.join(claudeVersions, '2.1.200');
    const cRecentPrev = path.join(claudeVersions, '2.1.300');
    const cNewest = path.join(claudeVersions, '2.1.340');
    touchFile(cOld, 'bin', 30 * DAY_MS);
    touchFile(cPinned, 'bin', 20 * DAY_MS);
    touchFile(cRecentPrev, 'bin', 1 * DAY_MS);
    touchFile(cNewest, 'bin', 0);
    fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
    fs.symlinkSync(cPinned, path.join(home, '.local', 'bin', 'claude'));

    const xOld = path.join(codexReleases, '0.170.0-aarch64-apple-darwin', 'codex');
    const xCurrent = path.join(codexReleases, '0.175.0-aarch64-apple-darwin', 'codex');
    touchFile(xOld, 'bin', 30 * DAY_MS);
    ageFile(path.dirname(xOld), 30 * DAY_MS);
    touchFile(xCurrent, 'bin', 1 * DAY_MS);
    fs.symlinkSync(path.dirname(xCurrent), path.join(home, '.codex', 'packages', 'standalone', 'current'));

    runCleanup({ paths, osId: 'macos', enabledRuleIds: ['ai:old-cli-releases'] });

    assert.equal(fs.existsSync(cOld), false, 'old Claude release removed');
    assert.equal(fs.existsSync(cPinned), true, 'launcher target kept even if not newest');
    assert.equal(fs.existsSync(cRecentPrev), true, 'release replaced < 2 days ago kept');
    assert.equal(fs.existsSync(cNewest), true, 'newest kept');
    assert.equal(fs.existsSync(path.dirname(xOld)), false, 'old Codex release removed');
    assert.equal(fs.existsSync(xCurrent), true, 'Codex current kept');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('report:ai-models-and-sdks only reports local AI models & SDK downloads and never deletes them, even with --force', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', process.env, home);
    const model = path.join(home, '.ollama', 'models', 'blobs', 'sha256-abc');
    const hf = path.join(home, '.cache', 'huggingface', 'hub', 'models--x', 'model.safetensors');
    const avd = path.join(home, '.android', 'avd', 'Pixel.avd', 'userdata.img');
    touchFile(model, 'm'.repeat(4096), 90 * DAY_MS);
    touchFile(hf, 'h'.repeat(2048), 90 * DAY_MS);
    touchFile(avd, 'a'.repeat(1024), 90 * DAY_MS);

    const scan = scanSystem({ paths, osId: 'macos', tiers: [3], onlyRuleIds: ['report:ai-models-and-sdks'] });
    assert.equal(scan.results.length, 1);
    assert.equal(scan.results[0].bytes, 4096 + 2048 + 1024);
    assert.match(scan.results[0].detail, /^Ollama/);

    runCleanup({ paths, osId: 'macos', enabledRuleIds: ['report:ai-models-and-sdks'], force: true });
    for (const f of [model, hf, avd]) assert.equal(fs.existsSync(f), true, `report-only: ${f}`);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('shortenLabel keeps checklist labels short with "…" so the size column stays visible', async () => {
  const { shortenLabel } = await import('../src/ui/prompts.mjs');
  const long = 'Cache Unduhan Tool Dev (node-gyp, Next.js SWC, DotSlash, Electron, Deno, Composer, NuGet, Vercel)';
  assert.equal(shortenLabel(long, 52), 'Cache Unduhan Tool Dev (node-gyp, Next.js SWC, …)');
  assert.equal(shortenLabel('Cache & Debug Logs CLI AI Agents (Claude Code / Codex / OpenCode / Copilot)', 52), 'Cache & Debug Logs CLI AI Agents (Claude Code / …)');
  assert.equal(shortenLabel(long, 28), 'Cache Unduhan Tool Dev (…)');
  assert.equal(shortenLabel('Xcode DerivedData, CoreSimulator, CocoaPods, Gradle & Go Cache', 30).length, 30);
  assert.equal(shortenLabel('Telegram Desktop Cache', 52), 'Telegram Desktop Cache');
  for (const w of [12, 20, 40, 52]) assert.ok(shortenLabel(long, w).length <= w);
});

test('dev:playwright-puppeteer never deletes the browser in use: keeps newest per browser and Playwright revisions still linked by projects, even with --force', () => {
  const home = makeTempHome();
  try {
    const paths = getOsPaths('macos', process.env, home);
    const pw = path.join(home, 'Library', 'Caches', 'ms-playwright');
    const pptr = path.join(home, '.cache', 'puppeteer');
    const old = 60 * DAY_MS;

    // Playwright: 1100 is still required by an existing project, 1120 is orphaned, 1140 newest.
    const pkgDir = path.join(home, 'project', 'old-app', 'node_modules', 'playwright-core');
    touchFile(path.join(pkgDir, 'browsers.json'), JSON.stringify({ browsers: [{ name: 'chromium', revision: '1100' }, { name: 'chromium-headless-shell', revision: '1100' }] }));
    touchFile(path.join(pw, '.links', 'abc123'), pkgDir);
    const linked = path.join(pw, 'chromium-1100', 'chrome-mac', 'Chromium');
    const linkedShell = path.join(pw, 'chromium_headless_shell-1100', 'shell');
    const orphan = path.join(pw, 'chromium-1120', 'chrome-mac', 'Chromium');
    const newest = path.join(pw, 'chromium-1140', 'chrome-mac', 'Chromium');
    const oldFfmpeg = path.join(pw, 'ffmpeg-1009', 'ffmpeg');
    const newFfmpeg = path.join(pw, 'ffmpeg-1010', 'ffmpeg');
    // Puppeteer: 2 Chrome versions (old one superseded) + single headless shell.
    const pOld = path.join(pptr, 'chrome', 'mac_arm-131.0.6778.85', 'chrome');
    const pNew = path.join(pptr, 'chrome', 'mac_arm-159.0.8154.59', 'chrome');
    const pShell = path.join(pptr, 'chrome-headless-shell', 'mac_arm-159.0.8154.59', 'shell');
    for (const f of [linked, linkedShell, orphan, newest, oldFfmpeg, newFfmpeg, pOld, pNew, pShell]) touchFile(f, 'bin', old);

    const scan = scanSystem({ paths, osId: 'macos', onlyRuleIds: ['dev:playwright-puppeteer'] });
    assert.equal(scan.results[0].files, 3, 'only superseded versions are counted');

    runCleanup({ paths, osId: 'macos', enabledRuleIds: ['dev:playwright-puppeteer'], force: true });

    for (const f of [orphan, oldFfmpeg, pOld]) assert.equal(fs.existsSync(f), false, `removed: ${f}`);
    for (const f of [linked, linkedShell, newest, newFfmpeg, pNew, pShell]) assert.equal(fs.existsSync(f), true, `kept: ${f}`);
    assert.equal(fs.existsSync(path.join(pw, '.links', 'abc123')), true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/**
 * Fully sandboxed environment for spawning the real CLI: HOME, temp dirs, XDG,
 * and Windows app-data all point inside `home`, so even a regression in a
 * `--clean` test can never reach the developer's real caches.
 */
function sandboxEnv(home) {
  const tmp = path.join(home, 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmp,
    TEMP: tmp,
    TMP: tmp,
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    APPDATA: path.join(home, 'AppData', 'Roaming'),
  };
  delete env.HF_HOME;
  delete env.OLLAMA_MODELS;
  return env;
}

const CLI_PATH = path.resolve(TEST_DIR, '..', 'bin', 'cli.mjs');

test('CLI fails closed on unknown flags and unknown rule IDs before touching any file', () => {
  const home = makeTempHome();
  try {
    const env = sandboxEnv(home);
    const oldCache = path.join(env.TMPDIR, 'node-compile-cache', 'old.bin');
    touchFile(oldCache, 'x', 10 * DAY_MS);
    const cases = [
      { args: ['--clean', '--dryrun'], expect: /Opsi tidak dikenal "--dryrun" — maksudnya --dry-run\?/ },
      { args: ['--clean', '--dry_run'], expect: /maksudnya --dry-run\?/ },
      { args: ['--clean', '--only', 'dev:typescript-node-cache'], expect: /Opsi tidak dikenal "--only" — maksudnya --only=<nilai>\?/ },
      { args: ['--clean', '--only=dev:typo-cache'], expect: /ID aturan tidak dikenal di --only=: dev:typo-cache/ },
      { args: ['--clean', '--exclude=nope'], expect: /ID aturan tidak dikenal di --exclude=: nope/ },
      { args: ['--clean', '--only='], expect: /--only= kosong/ },
      { args: ['--clean', '--only=,'], expect: /--only= kosong/ },
      { args: ['--clean', '--exclude='], expect: /--exclude= kosong/ },
    ];
    for (const { args, expect } of cases) {
      const res = spawnSync(process.execPath, [CLI_PATH, ...args], { env, encoding: 'utf8' });
      assert.equal(res.status, 1, `exit code for: ${args.join(' ')}`);
      assert.match(res.stderr, expect);
      assert.match(res.stderr, /Tidak ada file yang diubah/);
      assert.ok(fs.existsSync(oldCache), `file must survive: ${args.join(' ')}`);
    }
    assert.equal(fs.existsSync(path.join(home, '.clean-kit', 'state.json')), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('--clean keeps every age guard (same scope as --dry-run preview); only an explicit --force sweeps fresh files', () => {
  const home = makeTempHome();
  try {
    const env = sandboxEnv(home);
    const only = '--only=dev:typescript-node-cache';
    const fresh = path.join(env.TMPDIR, 'node-compile-cache', 'fresh.bin');
    const old = path.join(env.TMPDIR, 'node-compile-cache', 'old.bin');
    touchFile(fresh, 'f');
    touchFile(old, 'o', 10 * DAY_MS);

    const preview = execFileSync(process.execPath, [CLI_PATH, '--dry-run', only], { env, encoding: 'utf8' });
    assert.match(preview, /Simulasi: total dibersihkan 1 B \(1 file\)/);

    execFileSync(process.execPath, [CLI_PATH, '--clean', only], { env, encoding: 'utf8' });
    assert.equal(fs.existsSync(old), false);
    assert.ok(fs.existsSync(fresh), 'plain --clean must keep files inside the age guard');

    execFileSync(process.execPath, [CLI_PATH, '--clean', '--force', only], { env, encoding: 'utf8' });
    assert.equal(fs.existsSync(fresh), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Cross-OS --dry-run simulates the target OS paths and real cross-OS --clean stays blocked', { skip: process.platform === 'win32' }, () => {
  const home = makeTempHome();
  try {
    const env = sandboxEnv(home);
    const winOnlyCache = path.join(env.LOCALAPPDATA, 'Temp', 'typescript', 'old.bin');
    touchFile(winOnlyCache, 'w', 10 * DAY_MS);

    const out = execFileSync(process.execPath, [CLI_PATH, '--dry-run', '--os=windows', '--only=dev:typescript-node-cache'], { env, encoding: 'utf8' });
    assert.match(out, /Simulasi: total dibersihkan 1 B \(1 file\)/);
    assert.ok(fs.existsSync(winOnlyCache));

    const blocked = spawnSync(process.execPath, [CLI_PATH, '--clean', '--os=windows', '--only=dev:typescript-node-cache'], { env, encoding: 'utf8' });
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /Blokir keamanan/);
    assert.ok(fs.existsSync(winOnlyCache));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Only a full run marks the day as cleaned, so a manual --only run never makes the nightly --once job skip', () => {
  const home = makeTempHome();
  try {
    const paths = { ...getOsPaths('macos', process.env, home), tmp: path.join(home, 'tmp') };
    const statePath = path.join(paths.stateDir, 'state.json');
    const now = new Date();

    runCleanup({ paths, osId: 'macos', onlyRuleIds: ['dev:bun-cache'], now });
    let state = readJsonSafe(statePath, {});
    assert.equal(state.lastCleanDate, undefined);
    assert.equal(state.totalRuns, 1);

    runCleanup({ paths, osId: 'macos', enabledRuleIds: ['dev:bun-cache', 'dev:typescript-node-cache'], excludeRuleIds: ['dev:typescript-node-cache'], now });
    state = readJsonSafe(statePath, {});
    assert.equal(state.lastCleanDate, undefined, '--exclude run is partial too');
    assert.equal(state.totalRuns, 2);

    const nightly = runCleanup({ paths, osId: 'macos', enabledRuleIds: ['dev:bun-cache'], once: true, now });
    assert.equal(nightly.skipped, false);
    state = readJsonSafe(statePath, {});
    assert.equal(state.lastCleanDate, localDateKey(now));

    const again = runCleanup({ paths, osId: 'macos', enabledRuleIds: ['dev:bun-cache'], once: true, now });
    assert.equal(again.skipped, true);
    assert.equal(again.reason, 'already_cleaned_today');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Lock is exclusive across processes, honours live foreign owners, and is only released by its owner', async () => {
  const home = makeTempHome();
  try {
    const lockPath = path.join(home, '.lock');
    const writeLock = (info) => fs.writeFileSync(lockPath, typeof info === 'string' ? info : JSON.stringify(info), 'utf8');

    // A live foreign owner keeps the lock, and we must not delete it on release.
    writeLock({ pid: process.ppid, startedAt: Date.now() });
    assert.equal(acquireLock(lockPath), false);
    releaseLock(lockPath);
    assert.ok(fs.existsSync(lockPath));
    const paths = { ...getOsPaths('macos', process.env, home), tmp: path.join(home, 'tmp'), stateDir: home };
    const locked = runCleanup({ paths, osId: 'macos', enabledRuleIds: [] });
    assert.equal(locked.skipped, true);
    assert.equal(locked.reason, 'locked');

    // Same live PID but far older than staleMs (PID reuse guard) -> taken over.
    writeLock({ pid: process.ppid, startedAt: Date.now() - 3 * 60 * 60 * 1000 });
    assert.equal(acquireLock(lockPath), true);
    assert.equal(readJsonSafe(lockPath, {}).pid, process.pid);
    releaseLock(lockPath);
    assert.equal(fs.existsSync(lockPath), false);

    // A live owner inside the 2h cap is honoured even after 30 minutes (old cap was 10 min).
    writeLock({ pid: process.ppid, startedAt: Date.now() - 30 * 60 * 1000 });
    assert.equal(acquireLock(lockPath), false);

    // A lock written before the current boot is stale even if its PID now looks alive.
    // (A 10-year staleMs isolates the boot check from the age cap.)
    writeLock({ pid: process.ppid, startedAt: Date.now() - os.uptime() * 1000 - 60 * 1000 });
    assert.equal(acquireLock(lockPath, 10 * 365 * DAY_MS), true);
    releaseLock(lockPath);

    // PID owned by another user (EPERM on kill(pid, 0)) counts as alive.
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      writeLock({ pid: 1, startedAt: Date.now() });
      assert.equal(acquireLock(lockPath), false);
    }

    // Dead owner -> taken over.
    const deadPid = spawnSync(process.execPath, ['-e', '0']).pid;
    writeLock({ pid: deadPid, startedAt: Date.now() });
    assert.equal(acquireLock(lockPath), true);
    releaseLock(lockPath);

    // Half-written lock: honoured while fresh, reclaimed once past the grace window.
    writeLock('');
    assert.equal(acquireLock(lockPath), false);
    const past = new Date(Date.now() - 60 * 1000);
    fs.utimesSync(lockPath, past, past);
    assert.equal(acquireLock(lockPath), true);

    // While we hold it, another process cannot acquire it.
    const configUrl = pathToFileURL(path.resolve(TEST_DIR, '..', 'src', 'core', 'config.mjs')).href;
    const child = spawnSync(process.execPath, [
      '--input-type=module',
      '-e',
      `import { acquireLock } from ${JSON.stringify(configUrl)}; process.stdout.write(String(acquireLock(${JSON.stringify(lockPath)})));`,
    ], { encoding: 'utf8' });
    assert.equal(child.stdout, 'false');
    releaseLock(lockPath);
    assert.equal(fs.existsSync(lockPath), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

function unescapeXml(str) {
  return str
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

test('Scheduled jobs fall back to the runtime resolved at setup when node is not on the launchd/systemd PATH', { skip: process.platform === 'win32' }, () => {
  const home = makeTempHome();
  try {
    const fakeCli = path.join(home, 'cli.mjs');
    const argvFile = path.join(home, 'argv.json');
    fs.writeFileSync(fakeCli, `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(argvFile)}, JSON.stringify(process.argv.slice(2)));\n`, 'utf8');
    const bareEnv = { PATH: path.join(home, 'no-such-bin'), HOME: home };

    const runScript = (script, cli, runtime) => {
      fs.rmSync(argvFile, { force: true });
      return spawnSync('/bin/sh', ['-c', script, 'clean-kit', cli, runtime], { env: bareEnv, encoding: 'utf8' });
    };

    // macOS LaunchAgent
    const plist = buildLaunchAgentPlist({ runtimePath: process.execPath, cliEntry: fakeCli, logPath: path.join(home, 'a.log'), homeDir: home });
    const progArgs = [...plist.match(/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/)[1].matchAll(/<string>([\s\S]*?)<\/string>/g)]
      .map((m) => unescapeXml(m[1]));
    assert.deepEqual(progArgs.slice(3), ['clean-kit', fakeCli, process.execPath]);
    const mac = runScript(progArgs[2], fakeCli, process.execPath);
    assert.equal(mac.status, 0, mac.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(argvFile, 'utf8')), ['--clean', '--once']);

    const macNoRuntime = runScript(progArgs[2], fakeCli, '');
    assert.equal(macNoRuntime.status, 1);
    assert.match(macNoRuntime.stderr, /node\/bun not found/);

    // Linux systemd unit (the fallback used to drop the CLI path entirely)
    const { service } = buildSystemdUnits({ runtimePath: process.execPath, cliEntry: fakeCli });
    const execArgs = parseSystemdExecStart(service.match(/^ExecStart=(.*)$/m)[1]);
    assert.deepEqual(execArgs.slice(0, 2), ['/bin/sh', '-c']);
    assert.deepEqual(execArgs.slice(3), ['clean-kit', fakeCli, process.execPath]);
    const linux = runScript(execArgs[2], fakeCli, process.execPath);
    assert.equal(linux.status, 0, linux.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(argvFile, 'utf8')), ['--clean', '--once']);

    // Paths with spaces, quotes, `$` and `%` reach the shell unchanged after systemd unescaping.
    const oddCli = path.join(home, 'my kit "x" $HOME 100%', 'cli.mjs');
    const odd = buildSystemdUnits({ runtimePath: process.execPath, cliEntry: oddCli }).service;
    const oddArgs = parseSystemdExecStart(odd.match(/^ExecStart=(.*)$/m)[1]);
    assert.deepEqual(oddArgs.slice(3), ['clean-kit', oddCli, process.execPath]);
    assert.doesNotMatch(odd.match(/^ExecStart=(.*)$/m)[1].replaceAll('$$', ''), /\$/, 'every $ must be doubled for systemd');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Codex SQLite logs are removed as a whole set only when every member is idle, even under --force', () => {
  const home = makeTempHome();
  try {
    const rule = getRulesForOs('macos').find((r) => r.id === 'ai:cli-agents-cache');
    const paths = { ...getOsPaths('macos', process.env, home), tmp: path.join(home, 'tmp') };
    const codex = path.join(home, '.codex');
    const p = (name) => path.join(codex, name);
    const HOUR = 60 * 60 * 1000;

    // Set 1: main DB untouched for 10 days but its WAL is being written now -> live writer.
    touchFile(p('logs_1.sqlite'), 'aaaa', 10 * DAY_MS);
    touchFile(p('logs_1.sqlite-wal'), 'ww');
    touchFile(p('logs_1.sqlite-shm'), 's', 10 * DAY_MS);
    // Set 2: every member idle for 10 days -> removed together.
    touchFile(p('logs_2.sqlite'), 'b', 10 * DAY_MS);
    touchFile(p('logs_2.sqlite-wal'), 'b', 10 * DAY_MS);
    // Orphan sidecar whose DB is already gone.
    touchFile(p('logs_3.sqlite-shm'), 'c', 10 * DAY_MS);
    // Never touched.
    touchFile(p('auth.json'), '{}', 10 * DAY_MS);

    rule.clean({ paths, osId: 'macos', nowMs: Date.now(), dryRun: false, force: false });
    for (const name of ['logs_1.sqlite', 'logs_1.sqlite-wal', 'logs_1.sqlite-shm', 'auth.json']) {
      assert.ok(fs.existsSync(p(name)), `${name} must be kept`);
    }
    for (const name of ['logs_2.sqlite', 'logs_2.sqlite-wal', 'logs_3.sqlite-shm']) {
      assert.equal(fs.existsSync(p(name)), false, `${name} must be removed`);
    }

    // --force: a set written 10 minutes ago is still live; a set idle for 2 hours goes.
    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000);
    fs.utimesSync(p('logs_1.sqlite-wal'), tenMinAgo, tenMinAgo);
    touchFile(p('logs_4.sqlite'), 'd', 2 * HOUR);
    rule.clean({ paths, osId: 'macos', nowMs: Date.now(), dryRun: false, force: true });
    assert.ok(fs.existsSync(p('logs_1.sqlite')));
    assert.ok(fs.existsSync(p('logs_1.sqlite-wal')));
    assert.equal(fs.existsSync(p('logs_4.sqlite')), false);
    assert.ok(fs.existsSync(p('auth.json')));

    if (process.platform !== 'win32') {
      // Symlinked main DB: its old real sidecars are NOT orphans and must survive.
      const liveDb = path.join(home, 'elsewhere', 'live.sqlite');
      touchFile(liveDb, 'live');
      fs.symlinkSync(liveDb, p('logs_5.sqlite'));
      touchFile(p('logs_5.sqlite-wal'), 'w', 10 * DAY_MS);
      touchFile(p('logs_5.sqlite-shm'), 's', 10 * DAY_MS);
      // Symlinked fresh WAL beside an old regular main DB: the whole set is left alone.
      touchFile(p('logs_6.sqlite'), 'm', 10 * DAY_MS);
      const freshWal = path.join(home, 'elsewhere', 'fresh.wal');
      touchFile(freshWal, 'w');
      fs.symlinkSync(freshWal, p('logs_6.sqlite-wal'));

      rule.clean({ paths, osId: 'macos', nowMs: Date.now(), dryRun: false, force: false });
      for (const name of ['logs_5.sqlite-wal', 'logs_5.sqlite-shm', 'logs_6.sqlite', 'logs_6.sqlite-wal']) {
        assert.doesNotThrow(() => fs.lstatSync(p(name)), `${name} must be kept`);
      }
      assert.ok(fs.existsSync(liveDb));
      assert.ok(fs.existsSync(freshWal));
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('pruneStaleSubfolders reports an unreadable parent instead of aborting the rule', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const home = makeTempHome();
  const parent = path.join(home, 'tasks');
  try {
    touchFile(path.join(parent, 'task-a', 'x.json'), 'x', 30 * DAY_MS);
    fs.chmodSync(parent, 0o000);
    const r = pruneStaleSubfolders(parent, DAY_MS, { nowMs: Date.now(), dryRun: true, paths: { home } });
    assert.equal(r.available, true);
    assert.equal(r.skippedLocked, 1);
    assert.equal(r.files, 0);
  } finally {
    try { fs.chmodSync(parent, 0o755); } catch {}
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('macOS gh credential setup never adds a GLOBAL empty credential.helper (keeps Keychain for non-GitHub hosts)', () => {
  const calls = [];
  const exec = (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === 'git') return { status: 0, stdout: 'osxkeychain\n' };
    return { status: 0, stdout: '' };
  };
  const res = ensureMacosGhCredentialHelper({ platform: 'darwin', exec });
  assert.equal(res.reason, 'configured');
  assert.ok(!calls.some((c) => c[0] === 'git' && c.includes('--add')), 'must not write a global credential.helper reset');
  assert.ok(calls.some((c) => c[0] === 'gh' && c[2] === 'setup-git'));

  const configured = ensureMacosGhCredentialHelper({
    platform: 'darwin',
    exec: (cmd) => (cmd === 'git' ? { status: 0, stdout: '\n!/opt/homebrew/bin/gh auth git-credential\n' } : { status: 0, stdout: '' }),
  });
  assert.equal(configured.reason, 'already_configured');
});
