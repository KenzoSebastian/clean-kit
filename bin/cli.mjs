#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCleanup } from '../src/core/cleaner.mjs';
import { acquireLock, getStorePaths, readJsonSafe, releaseLock, writeJsonAtomic } from '../src/core/config.mjs';
import { c, formatBytes, formatDefaultStatus, formatDisplayDateTime, formatTierBadge, formatTierBullet, formatTierHeading, formatTierLegend, groupByTier, localDateKey } from '../src/core/format.mjs';
import { renderTable } from '../src/core/table.mjs';
import { detectOsId, getOsLabel, getOsPaths, normalizeOsId, SUPPORTED_OS } from '../src/core/platform.mjs';
import { scanSystem } from '../src/core/scanner.mjs';
import { inspectRepoUpdate, isEphemeralInstallRoot, pullRepoUpdate, resolvePersistentInstallRoot } from '../src/core/updater.mjs';
import { getDefaultRuleIds, getRulesForOs } from '../src/rules/index.mjs';
import { installSchedule, uninstallSchedule } from '../src/scheduler/index.mjs';
import { ensureMacosGhCredentialHelper, installGlobalCommand } from '../src/ui/global-bin.mjs';
import { CANCEL_SYMBOL, cancel, confirmPrompt, intro, logStep, multiSelect, outro, selectOne } from '../src/ui/prompts.mjs';

const __dirname = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)));
const KIT_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    scan: false,
    clean: false,
    dryRun: false,
    force: false,
    once: false,
    noPull: false,
    fetchOnly: false,
    pullOnly: false,
    setup: false,
    status: false,
    logs: false,
    listRules: false,
    uninstall: false,
    yes: false,
    help: false,
    osRaw: null,
    osOverride: null,
    schedule: null,
    extraScanDirs: [],
    only: [],
    exclude: [],
    unknown: [],
    emptyLists: [],
  };
  for (const arg of argv) {
    if (arg === '--scan') opts.scan = true;
    else if (arg === '--clean') opts.clean = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--force') opts.force = true;
    else if (arg === '--once') opts.once = true;
    else if (arg === '--no-pull') opts.noPull = true;
    else if (arg === '--fetch') opts.fetchOnly = true;
    else if (arg === '--pull') opts.pullOnly = true;
    else if (arg === '--setup' || arg === '--reconfigure') opts.setup = true;
    else if (arg === '--status') opts.status = true;
    else if (arg === '--logs') opts.logs = true;
    else if (arg === '--list-rules') opts.listRules = true;
    else if (arg === '--uninstall') opts.uninstall = true;
    else if (arg === '--schedule') opts.schedule = true;
    else if (arg === '--no-schedule') opts.schedule = false;
    else if (arg === '-y' || arg === '--yes') opts.yes = true;
    else if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg.startsWith('--os=')) {
      opts.osRaw = arg.slice(5);
      opts.osOverride = normalizeOsId(opts.osRaw);
    }
    else if (arg.startsWith('--scan-dir=')) opts.extraScanDirs.push(path.resolve(arg.slice(11)));
    else if (arg.startsWith('--only=') || arg.startsWith('--exclude=')) {
      const [flag, value] = [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)];
      const ids = value.split(',').map((s) => s.trim()).filter(Boolean);
      // `--only=` with an empty value (e.g. `--only=$UNSET_VAR`) must fail closed,
      // otherwise it silently widens to "every active rule".
      if (ids.length === 0) opts.emptyLists.push(flag);
      else (flag === '--only' ? opts.only : opts.exclude).push(...ids);
    }
    else opts.unknown.push(arg);
  }
  return opts;
}

const KNOWN_FLAGS = [
  '--scan', '--clean', '--dry-run', '--force', '--once', '--no-pull', '--fetch', '--pull', '--setup',
  '--reconfigure', '--status', '--logs', '--list-rules', '--uninstall', '--schedule', '--no-schedule',
  '--yes', '--help', '--os=', '--scan-dir=', '--only=', '--exclude=',
];

/**
 * Suggests the intended flag for a typo such as `--dryrun`, `--dry_run`, or
 * `--only ai:x` (space instead of `=`).
 *
 * WHY this matters: before this check, unknown arguments were silently ignored,
 * so `clean-kit --clean --dryrun` ran a REAL cleanup and `--clean --only x`
 * cleaned every active rule. A deletion tool must fail closed on any argument
 * it does not understand.
 */
function suggestFlag(arg) {
  const squash = (s) => s.toLowerCase().replace(/[^a-z]/g, '');
  const target = squash(arg.split('=')[0]);
  if (!target) return null;
  const hit = KNOWN_FLAGS.find((flag) => squash(flag) === target);
  if (!hit) return null;
  return hit.endsWith('=') ? `${hit}<nilai>` : hit;
}

/**
 * Rejects unknown flags and unknown rule IDs before anything touches the disk.
 * Returns a list of human-readable problems (empty when the input is valid).
 */
function validateArgs(opts, osId) {
  const problems = [];
  for (const arg of opts.unknown) {
    const hint = suggestFlag(arg);
    problems.push(hint ? `Opsi tidak dikenal "${arg}" — maksudnya ${hint}?` : `Opsi tidak dikenal "${arg}".`);
  }
  for (const flag of new Set(opts.emptyLists)) {
    problems.push(`${flag}= kosong — isi minimal 1 ID aturan (lihat "clean-kit --list-rules").`);
  }
  const knownIds = new Set(getRulesForOs(osId).map((r) => r.id));
  for (const [flag, ids] of [['--only', opts.only], ['--exclude', opts.exclude]]) {
    const missing = ids.filter((id) => !knownIds.has(id));
    if (missing.length > 0) {
      problems.push(`ID aturan tidak dikenal di ${flag}=: ${missing.join(', ')} (lihat "clean-kit --list-rules").`);
    }
  }
  return problems;
}

function printHelp(osId) {
  console.log(`
${c.bold}clean-kit${c.reset} — Pemindai & Pembersih Storage Lintas OS (macOS, Linux/WSL, Windows)

${c.bold}Penggunaan:${c.reset}
  clean-kit [opsi]

${c.bold}Opsi:${c.reset}
  (tanpa opsi)         Menu aksi (jika sudah terpasang) atau setup wizard (jika baru)
  --setup              Buka wizard pengaturan ulang OS, aturan, & jadwal
  --scan               Pindai ukuran semua kategori tanpa menghapus apa pun
  --clean              Bersihkan aturan aktif sekarang (tetap hormati batas umur tiap aturan)
  --force              Abaikan batas umur: sapu semua cache aman (gabung dengan --scan/--dry-run/--clean)
  --dry-run            Simulasi pembersihan tanpa mengubah/menghapus file
  --once               Mode scheduler harian (auto-pull + clean maksimal 1x per hari)
  --fetch              Cek apakah ada update terbaru di remote GitHub
  --pull               Tarik update terbaru dari remote GitHub sekarang
  --status             Lihat OS, aturan aktif, jadwal, update terakhir, & sisa disk
  --logs               Tampilkan hingga 40 baris riwayat log pembersihan terakhir
  --list-rules         Tampilkan seluruh aturan pembersihan & label risikonya
  --only=<id1,id2>     Batasi --scan/--clean ke ID aturan tertentu saja
  --exclude=<id1,id2>  Kecualikan ID aturan tertentu saat --scan/--clean
  --os=macos|linux|win Inspeksi/simulasi aturan untuk OS tertentu
  --scan-dir=<path>    Tambahkan folder workspace ekstra saat --scan (cuma dilaporkan)
  --schedule           Pasang jadwal otomatis 00:00 (+ catch-up bangun/nyala pagi)
  --no-schedule        Lewati pemasangan jadwal otomatis saat setup
  --uninstall          Lepas jadwal otomatis background di OS aktif
  -y, --yes            Lewati prompt interaktif saat setup (pakai default aman)
  -h, --help           Tampilkan bantuan ini`);

  console.log(`\n${formatTierLegend()}`);

  const rules = getRulesForOs(osId);
  console.log(`\n${c.bold}Daftar ID Aturan untuk ${getOsLabel(osId)} (${rules.length} aturan, pakai di --only / --exclude):${c.reset}`);
  console.log(renderTable({
    columns: [{ header: 'ID Aturan' }, { header: 'Default' }, { header: 'Nama', wrap: true }],
    rows: groupByTier(rules).flatMap(([tier, group]) => [
      { section: formatTierHeading(tier, group.length) },
      ...group.map((r) => ({ cells: [`${formatTierBullet(r.tier)} ${c.cyan}${r.id}${c.reset}`, formatDefaultStatus(r), [{ text: r.label }]] })),
    ]),
  }));
  console.log('');
}

function printRuleList(osId) {
  const rules = getRulesForOs(osId);
  console.log(`\n${c.bold}Daftar Aturan clean-kit untuk ${getOsLabel(osId)} (${rules.length} aturan):${c.reset}\n`);
  console.log(`${formatTierLegend()}\n`);
  const dim = (str) => `${c.dim}${str}${c.reset}`;
  const bold = (str) => `${c.bold}${str}${c.reset}`;
  console.log(renderTable({
    rowSeparators: true,
    columns: [{ header: 'ID Aturan' }, { header: 'Default' }, { header: 'Nama & Keterangan', wrap: true }],
    rows: groupByTier(rules).flatMap(([tier, group]) => [
      { section: formatTierHeading(tier, group.length) },
      ...group.map((r) => ({
        cells: [
          `${formatTierBullet(r.tier)} ${r.id}`,
          formatDefaultStatus(r),
          [
            { text: r.label, style: bold },
            { text: r.description, style: dim },
            r.neverTouch ? { text: `Dilindungi: ${r.neverTouch}`, style: dim } : null,
          ],
        ],
      })),
    ]),
  }));
  console.log('');
}

function printScanReport(scan) {
  console.log(`\n${c.bold}Hasil Pemindaian Storage — ${getOsLabel(scan.osId)}${c.reset}`);
  const dim = (str) => `${c.dim}${str}${c.reset}`;
  console.log(renderTable({
    rowSeparators: true,
    columns: [{ header: 'Kategori', wrap: true }, { header: 'Ukuran', align: 'right' }, { header: 'File', align: 'right' }],
    rows: groupByTier(scan.results).flatMap(([tier, group]) => [
      { section: formatTierHeading(tier, group.length, 'kategori') },
      ...group.map((r) => ({
        cells: [
          [
            { text: r.label },
            { text: [r.available ? '' : 'tidak ditemukan', r.detail || ''].filter(Boolean).join(' — '), style: dim },
          ],
          r.bytes > 0 ? `${c.cyan}${formatBytes(r.bytes)}${c.reset}` : dim('0 B'),
          String(r.files ?? 0),
        ],
      })),
    ]),
  }));
  console.log(`\n${c.bold}Ringkasan Potensi Hemat:${c.reset}`);
  console.log(renderTable({
    columns: [{ header: 'Level' }, { header: 'Total', align: 'right' }, { header: 'Keterangan', wrap: true }],
    rows: [
      { cells: [formatTierBadge(1), formatBytes(scan.summary.tier1Bytes), [{ text: 'dibersihkan sesuai aturan aktif', style: dim }]] },
      { cells: [formatTierBadge(2), formatBytes(scan.summary.tier2Bytes), [{ text: 'dibersihkan hanya jika aturannya aktif', style: dim }]] },
      { cells: [formatTierBadge(3), formatBytes(scan.summary.tier3ReportBytes), [{ text: 'tidak pernah dihapus otomatis', style: dim }]] },
    ],
  }));
  console.log(`\n${formatTierLegend()}\n`);
}

function printCleanSummary(res) {
  if (res.skipped) {
    if (res.dryRun || res.reason === 'locked') {
      console.log(`[${formatDisplayDateTime()}] ${res.message}`);
    }
    return;
  }
  const tag = res.dryRun ? 'Simulasi' : 'Selesai';
  const lockedNote = res.totalSkippedLocked > 0 ? ` (${res.totalSkippedLocked} file terkunci dilewati aman)` : '';
  console.log(`[${formatDisplayDateTime()}] ${tag}: total dibersihkan ${formatBytes(res.totalBytes)} (${res.totalFiles} file)${lockedNote}.`);
  for (const item of res.items) {
    if (item.bytes > 0 || item.error) {
      const status = item.error ? `${c.red}error: ${item.error}${c.reset}` : `${formatBytes(item.bytes)} (${item.files} file)`;
      console.log(`  - ${item.label}: ${status}`);
    }
  }
}

function printStatus(osId, paths) {
  const store = getStorePaths(paths.stateDir);
  const config = readJsonSafe(store.configPath, {});
  const state = readJsonSafe(store.statePath, {});
  const activeCount = Array.isArray(config.enabledRules) ? config.enabledRules.length : getDefaultRuleIds(osId).length;
  const lastSaved = state.lastFreedBytes ?? state.lastSavedBytes;
  const totalSaved = state.totalFreedAllTimeBytes ?? lastSaved;

  console.log(`\n${c.bold}Status clean-kit (${paths.stateDir})${c.reset}\n`);
  console.log(`Lokasi aplikasi      : ${KIT_ROOT}`);
  console.log(`Sistem operasi       : ${getOsLabel(osId)}`);
  console.log(`Aturan aktif         : ${activeCount} kategori`);
  console.log(`Jadwal otomatis      : ${config.scheduleEnabled ? 'aktif (00:00 + catch-up bangun/nyala + auto-pull)' : 'nonaktif'}`);
  console.log(`Terakhir diatur      : ${config.updatedAt ? formatDisplayDateTime(config.updatedAt) : 'belum pernah'}`);
  console.log(`Terakhir cek remote  : ${state.lastFetchAt ? formatDisplayDateTime(state.lastFetchAt) : 'belum pernah'}`);
  console.log(`Terakhir auto-pull   : ${state.lastUpdateAt ? formatDisplayDateTime(state.lastUpdateAt) : 'belum ada update baru'}`);
  console.log(`Terakhir dibersihkan : ${state.lastRunAt ? formatDisplayDateTime(state.lastRunAt) : 'belum pernah'}`);
  console.log(`Total terakhir hemat : ${lastSaved != null ? formatBytes(lastSaved) : '0 B'}`);
  if (totalSaved != null) {
    const runsLabel = state.totalRuns ? ` (${state.totalRuns}x jalan)` : '';
    console.log(`Total akumulasi hemat: ${formatBytes(totalSaved)}${runsLabel}`);
  }

  if (osId !== 'windows') {
    const df = spawnSync('df', ['-h', '/'], { encoding: 'utf8' });
    const lines = (df.stdout || '').trim().split('\n');
    if (lines.length >= 2) console.log(`\nDisk (/): ${lines[1]}`);
  }

  if (fs.existsSync(store.logPath)) {
    const lines = fs.readFileSync(store.logPath, 'utf8').trim().split('\n').filter(Boolean);
    if (lines.length > 0) {
      console.log('\nLog terakhir:');
      for (const l of lines.slice(-5)) console.log(`  ${l}`);
    }
  }
  console.log('');
}

function printLogs(stateDir, limit = 40) {
  const store = getStorePaths(stateDir);
  if (!fs.existsSync(store.logPath)) {
    console.log(`\nBelum ada riwayat log di ${store.logPath}\n`);
    return;
  }
  const lines = fs.readFileSync(store.logPath, 'utf8').trim().split('\n').filter(Boolean);
  console.log(`\n${c.bold}Riwayat Log clean-kit (${store.logPath}):${c.reset}\n`);
  for (const line of lines.slice(-limit)) console.log(`  ${line}`);
  console.log('');
}

async function runSetupWizard(opts, hostOsId, paths) {
  intro('clean-kit Installer & Storage Scanner');

  const isInteractive = process.stdin.isTTY && !opts.yes;
  let targetOsId = opts.osOverride || hostOsId;

  if (isInteractive && !opts.osOverride) {
    const pickedOs = await selectOne({
      message: 'Pilih target sistem operasi (OS terdeteksi dipilih otomatis):',
      initialValue: hostOsId,
      items: SUPPORTED_OS.map((item) => ({
        value: item.id,
        label: item.label,
        hint: item.id === hostOsId ? 'terdeteksi di mesin ini' : 'mode preview aturan saja',
      })),
    });
    if (pickedOs === CANCEL_SYMBOL) { cancel('Setup dibatalkan.'); return; }
    targetOsId = pickedOs;
  }

  if (targetOsId !== hostOsId) {
    logStep(`${c.yellow}! OS dipilih (${getOsLabel(targetOsId)}) berbeda dengan OS aktif (${getOsLabel(hostOsId)}).${c.reset}`);
    logStep('Menampilkan daftar aturan dalam mode preview aman (tidak menjalankan penghapusan lintas OS).');
    printRuleList(targetOsId);
    outro('Selesai preview aturan OS.');
    return;
  }

  logStep(`Memindai folder aman di ${getOsLabel(hostOsId)}...`);
  const scan = scanSystem({ paths, osId: hostOsId, force: opts.force, tiers: [1, 2, 3], extraScanDirs: opts.extraScanDirs });
  const cleanableRules = scan.results.filter((r) => r.tier <= 2);
  const store = getStorePaths(paths.stateDir);
  const prevConfig = readJsonSafe(store.configPath, {});
  const initialSelected = Array.isArray(prevConfig.enabledRules) && prevConfig.enabledRules.length > 0
    ? prevConfig.enabledRules
    : cleanableRules.filter((r) => r.defaultEnabled).map((r) => r.id);

  let selectedRules = initialSelected;
  let enableSchedule = opts.schedule;
  let runCleanNow = false;

  if (isInteractive) {
    const picked = await multiSelect({
      message: 'Pilih kategori yang diizinkan untuk dibersihkan (media/login selalu dilindungi):',
      initialValues: initialSelected,
      items: groupByTier(cleanableRules).flatMap(([tier, group]) => [
        { section: formatTierHeading(tier, group.length) },
        ...group.map((r) => ({
          value: r.id,
          label: r.label,
          hint: r.available ? formatBytes(r.bytes) : 'belum ada',
        })),
      ]),
    });
    if (picked === CANCEL_SYMBOL) { cancel('Setup dibatalkan.'); return; }
    selectedRules = picked;

    if (enableSchedule === null) {
      const ans = await confirmPrompt({
        message: 'Pasang jadwal pembersihan otomatis tiap jam 00:00 (+ catch-up saat bangun/nyala pagi)?',
        initialValue: true,
      });
      if (ans === CANCEL_SYMBOL) { cancel('Setup dibatalkan.'); return; }
      enableSchedule = ans;
    }

    const selectedSet = new Set(selectedRules);
    const selectedBytes = scan.results
      .filter((r) => selectedSet.has(r.id))
      .reduce((sum, r) => sum + (Number(r.bytes) || 0), 0);

    const ansClean = await confirmPrompt({
      message: `Jalankan pembersihan pertama sekarang (estimasi ~${formatBytes(selectedBytes)})?`,
      initialValue: false,
    });
    if (ansClean === CANCEL_SYMBOL) { cancel('Setup dibatalkan.'); return; }
    runCleanNow = ansClean;
  } else {
    if (enableSchedule === null) enableSchedule = true;
  }

  const installRoot = resolvePersistentInstallRoot(KIT_ROOT, paths.stateDir);
  const binRes = installGlobalCommand(installRoot, { osId: hostOsId, binDir: paths.binDir });
  logStep(`${c.green}✓ Perintah global terpasang:${c.reset} ${binRes.binPath}`);
  if (binRes.updatedRc) logStep(`${c.cyan}• PATH ditambahkan ke:${c.reset} ${binRes.updatedRc}`);

  let scheduleRes = null;
  if (enableSchedule) {
    scheduleRes = installSchedule({
      osId: hostOsId,
      cliEntry: path.join(installRoot, 'bin', 'cli.mjs'),
      logPath: path.join(paths.stateDir, 'launchd.log'),
      homeDir: paths.home,
      hour: 0,
      minute: 0,
    });
    if (scheduleRes.ok === false && scheduleRes.pending) {
      logStep(`${c.yellow}! Jadwal otomatis ${scheduleRes.status}:${c.reset} ${scheduleRes.serviceFile}`);
      if (scheduleRes.hint) logStep(`${c.yellow}  ${scheduleRes.hint}${c.reset}`);
    } else if (scheduleRes.ok === false) {
      logStep(`${c.yellow}✗ Jadwal otomatis ${scheduleRes.status}${c.reset}`);
      logStep(`${c.yellow}  Pembersihan manual tetap bisa dipakai. Coba lagi lewat "clean-kit --setup".${c.reset}`);
    } else {
      logStep(`${c.green}✓ Jadwal otomatis (${scheduleRes.status}):${c.reset} ${scheduleRes.serviceFile}`);
    }
    if (hostOsId === 'macos') {
      const cred = ensureMacosGhCredentialHelper();
      if (cred.updated) logStep(`${c.green}✓ Git credential macOS dialihkan ke gh (anti pop-up Keychain)${c.reset}`);
    }
  } else if (prevConfig.scheduleEnabled) {
    const unRes = uninstallSchedule({ osId: hostOsId, homeDir: paths.home });
    logStep(`${c.yellow}• Jadwal otomatis dilepas:${c.reset} ${unRes.serviceFile}`);
  }

  writeJsonAtomic(store.configPath, {
    osId: hostOsId,
    enabledRules: selectedRules,
    scheduleEnabled: Boolean(enableSchedule) && (scheduleRes?.ok !== false || Boolean(scheduleRes?.pending)),
    scheduleService: enableSchedule && (scheduleRes?.ok !== false || scheduleRes?.pending) ? (scheduleRes?.serviceFile || prevConfig.scheduleService || null) : null,
    updatedAt: new Date().toISOString(),
  });

  if (runCleanNow) {
    const cleanRes = runCleanup({ paths, osId: hostOsId, enabledRuleIds: selectedRules, dryRun: false, force: opts.force });
    printCleanSummary(cleanRes);
  }

  outro('Selesai! Jalankan "clean-kit --scan", "clean-kit --clean", atau "clean-kit --status" kapan saja.');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.osRaw && !opts.osOverride) {
    console.error(`${c.red}Error:${c.reset} OS tidak dikenali "${opts.osRaw}". Gunakan macos, linux, atau windows.`);
    process.exit(1);
  }
  const hostOsId = detectOsId();
  const targetOsId = opts.osOverride || hostOsId;
  const paths = getOsPaths(targetOsId);
  const hostPaths = getOsPaths(hostOsId);

  const problems = validateArgs(opts, targetOsId);
  if (problems.length > 0) {
    for (const p of problems) console.error(`${c.red}Error:${c.reset} ${p}`);
    console.error('Tidak ada file yang diubah. Jalankan "clean-kit --help" untuk daftar opsi.');
    process.exit(1);
  }

  if (opts.help) { printHelp(targetOsId); return; }
  if (opts.listRules) { printRuleList(targetOsId); return; }
  if (opts.status) { printStatus(hostOsId, hostPaths); return; }
  if (opts.logs) { printLogs(hostPaths.stateDir); return; }

  if (!opts.fetchOnly && !opts.pullOnly && isEphemeralInstallRoot(KIT_ROOT) && !process.env.CLEAN_KIT_REEXEC) {
    const persistentRoot = resolvePersistentInstallRoot(KIT_ROOT, hostPaths.stateDir);
    const persistentCli = path.join(persistentRoot, 'bin', 'cli.mjs');
    if (persistentRoot !== KIT_ROOT && fs.existsSync(persistentCli)) {
      execFileSync(process.execPath, [persistentCli, ...process.argv.slice(2)], {
        stdio: 'inherit',
        env: { ...process.env, CLEAN_KIT_REEXEC: '1' },
      });
      return;
    }
  }

  if (opts.fetchOnly) {
    const res = inspectRepoUpdate(KIT_ROOT, hostPaths.stateDir);
    if (!res.ok) {
      console.log(`[clean-kit] Tidak bisa cek update: ${res.reason}`);
      process.exitCode = 1;
      return;
    }
    if (res.behind > 0) {
      console.log(`[clean-kit] Ada ${res.behind} commit baru di origin/${res.branch}:`);
      for (const line of res.commits) console.log(`  • ${line}`);
      console.log('  -> Jalankan "clean-kit --pull" untuk menarik update.');
    } else {
      console.log(`[clean-kit] Sudah up-to-date dengan origin/${res.branch} (0 perubahan di remote).`);
    }
    if (res.ahead > 0) console.log(`[clean-kit] Catatan: ada ${res.ahead} commit lokal belum di-push.`);
    if (res.dirtyCount > 0) console.log(`[clean-kit] Catatan: ada ${res.dirtyCount} file lokal belum di-commit.`);
    return;
  }

  if (opts.pullOnly) {
    const res = pullRepoUpdate(KIT_ROOT, hostPaths.stateDir);
    if (!res.ok) {
      console.log(`[clean-kit] ${res.reason}`);
      if (!res.dirtyCount) process.exitCode = 1;
      return;
    }
    if (res.updated) {
      console.log(`[clean-kit] Update selesai: ${res.behind} commit baru ditarik dari origin/${res.branch}.`);
    } else {
      console.log(`[clean-kit] Sudah up-to-date (tidak ada perubahan baru di origin/${res.branch}).`);
    }
    return;
  }

  if (opts.uninstall) {
    const res = uninstallSchedule({ osId: hostOsId, homeDir: hostPaths.home });
    const store = getStorePaths(hostPaths.stateDir);
    if (fs.existsSync(store.configPath)) {
      const cfg = readJsonSafe(store.configPath, {});
      writeJsonAtomic(store.configPath, {
        ...cfg,
        scheduleEnabled: false,
        scheduleService: null,
        updatedAt: new Date().toISOString(),
      });
    }
    console.log(`Jadwal otomatis clean-kit dilepas: ${res.serviceFile}`);
    return;
  }

  if (opts.scan) {
    const scan = scanSystem({
      paths,
      osId: targetOsId,
      force: opts.force,
      tiers: [1, 2, 3],
      extraScanDirs: opts.extraScanDirs,
      onlyRuleIds: opts.only,
      excludeRuleIds: opts.exclude,
    });
    printScanReport(scan);
    return;
  }

  if (opts.clean || opts.dryRun || opts.once) {
    if (opts.osOverride && opts.osOverride !== hostOsId && !opts.dryRun) {
      console.error(`${c.red}Blokir keamanan:${c.reset} tidak bisa menjalankan --clean untuk OS lain (${opts.osOverride}) dari mesin ${hostOsId}.`);
      process.exit(1);
    }

    if (opts.once && !opts.dryRun && !opts.noPull) {
      const store = getStorePaths(hostPaths.stateDir);
      const st = readJsonSafe(store.statePath, {});
      if (opts.force || st.lastAutoPullDate !== localDateKey()) {
        const pullLock = `${store.lockPath}.pull`;
        if (acquireLock(pullLock, 5 * 60 * 1000)) {
          let pullRes = null;
          try {
            pullRes = pullRepoUpdate(KIT_ROOT, hostPaths.stateDir, { autoPull: true });
          } finally {
            releaseLock(pullLock);
          }
          if (pullRes?.updated) {
            console.log(`[${formatDisplayDateTime()}] Auto-pull selesai: ${pullRes.behind} commit baru dari origin/${pullRes.branch}.`);
            execFileSync(process.execPath, [path.join(KIT_ROOT, 'bin', 'cli.mjs'), ...process.argv.slice(2), '--no-pull'], {
              stdio: 'inherit',
            });
            return;
          }
        }
      }
    }

    // `--force` must be explicit: plain `--clean` keeps every rule's age guard
    // (logs of running agents, in-use caches), exactly what `--scan`/`--dry-run` preview.
    // Cross-OS runs are dry-run only (blocked above), so they simulate the target OS paths.
    const res = runCleanup({
      paths,
      osId: targetOsId,
      onlyRuleIds: opts.only,
      excludeRuleIds: opts.exclude,
      dryRun: opts.dryRun,
      force: opts.force,
      once: opts.once,
    });
    printCleanSummary(res);
    return;
  }

  if (!opts.setup && !opts.osOverride && isAlreadyInstalled(hostPaths.stateDir)) {
    if (!process.stdin.isTTY || opts.yes) {
      printStatus(hostOsId, hostPaths);
      console.log(`Sudah terpasang. Jalankan ${c.cyan}clean-kit --setup${c.reset} untuk ubah aturan/jadwal, atau ${c.cyan}clean-kit --help${c.reset} untuk semua opsi.\n`);
      return;
    }
    await runInstalledMenu(opts, hostOsId, hostPaths);
    return;
  }

  await runSetupWizard(opts, hostOsId, hostPaths);
}

function isAlreadyInstalled(stateDir) {
  const store = getStorePaths(stateDir);
  const cfg = readJsonSafe(store.configPath, {});
  return Array.isArray(cfg.enabledRules) && cfg.enabledRules.length > 0;
}

async function runInstalledMenu(opts, hostOsId, hostPaths) {
  const store = getStorePaths(hostPaths.stateDir);
  const cfg = readJsonSafe(store.configPath, {});
  const st = readJsonSafe(store.statePath, {});
  const allCleanable = getRulesForOs(hostOsId).filter((r) => r.tier <= 2);
  const activeCount = Array.isArray(cfg.enabledRules) ? cfg.enabledRules.length : 0;
  const newRulesCount = allCleanable.filter((r) => !cfg.enabledRules?.includes(r.id)).length;

  intro('clean-kit — Sudah Terpasang');
  logStep(`OS: ${c.bold}${getOsLabel(hostOsId)}${c.reset} · Aturan aktif: ${c.bold}${activeCount}${c.reset} kategori · Jadwal: ${cfg.scheduleEnabled ? `${c.green}aktif${c.reset}` : `${c.yellow}nonaktif${c.reset}`}`);
  if (st.lastRunAt) {
    const saved = st.lastFreedBytes ?? st.lastSavedBytes ?? 0;
    logStep(`Terakhir dibersihkan: ${formatDisplayDateTime(st.lastRunAt)} (${formatBytes(saved)})`);
  }
  if (newRulesCount > 0) {
    logStep(`${c.cyan}• Info:${c.reset} ada ${newRulesCount} kategori lain tersedia di "--setup".`);
  }

  const action = await selectOne({
    message: 'Pilih aksi yang ingin dijalankan:',
    initialValue: 'scan',
    items: [
      { value: 'scan', label: 'Pindai storage aman', hint: '--scan' },
      { value: 'dry-run', label: 'Simulasi pembersihan', hint: '--dry-run' },
      { value: 'clean', label: 'Bersihkan sekarang', hint: '--clean' },
      { value: 'status', label: 'Lihat status, log & disk', hint: '--status' },
      { value: 'update', label: 'Cek & tarik update GitHub', hint: '--fetch / --pull' },
      { value: 'setup', label: 'Ubah aturan & jadwal', hint: '--setup' },
      { value: 'exit', label: 'Keluar', hint: '' },
    ],
  });

  if (action === CANCEL_SYMBOL || action === 'exit') {
    outro('Sampai jumpa!');
    return;
  }

  if (action === 'scan') {
    const scan = scanSystem({ paths: hostPaths, osId: hostOsId, force: opts.force, tiers: [1, 2, 3], extraScanDirs: opts.extraScanDirs });
    printScanReport(scan);
    return;
  }

  if (action === 'dry-run') {
    const res = runCleanup({ paths: hostPaths, osId: hostOsId, dryRun: true, force: opts.force });
    printCleanSummary(res);
    return;
  }

  if (action === 'clean') {
    const ok = await confirmPrompt({
      message: 'Yakin jalankan pembersihan kategori aktif sekarang?',
      initialValue: false,
    });
    if (!ok || ok === CANCEL_SYMBOL) {
      cancel('Pembersihan dibatalkan.');
      return;
    }
    const res = runCleanup({ paths: hostPaths, osId: hostOsId, dryRun: false, force: opts.force });
    printCleanSummary(res);
    return;
  }

  if (action === 'status') {
    printStatus(hostOsId, hostPaths);
    return;
  }

  if (action === 'update') {
    const check = inspectRepoUpdate(KIT_ROOT, hostPaths.stateDir);
    if (!check.ok) {
      logStep(`${c.yellow}! Tidak bisa cek update:${c.reset} ${check.reason}`);
      return;
    }
    if (check.behind === 0) {
      outro(`Sudah up-to-date dengan origin/${check.branch}.`);
      return;
    }
    logStep(`Ada ${check.behind} commit baru di origin/${check.branch}:`);
    for (const line of check.commits) logStep(`  • ${line}`);
    const pullNow = await confirmPrompt({ message: 'Tarik update sekarang?', initialValue: true });
    if (!pullNow || pullNow === CANCEL_SYMBOL) {
      outro('Update ditunda.');
      return;
    }
    const pullRes = pullRepoUpdate(KIT_ROOT, hostPaths.stateDir);
    outro(pullRes.ok ? `Update selesai (${pullRes.behind} commit ditarik).` : pullRes.reason);
    return;
  }

  if (action === 'setup') {
    await runSetupWizard(opts, hostOsId, hostPaths);
  }
}

main().catch((err) => {
  console.error(`${c.red}Error:${c.reset}`, err.message || err);
  process.exit(1);
});
