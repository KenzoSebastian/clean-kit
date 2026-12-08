#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCleanup } from '../src/core/cleaner.mjs';
import { getStorePaths, readJsonSafe, writeJsonAtomic } from '../src/core/config.mjs';
import { c, formatBytes, formatDisplayDateTime, formatTierBadge, localDateKey } from '../src/core/format.mjs';
import { detectOsId, getOsLabel, getOsPaths, normalizeOsId, SUPPORTED_OS } from '../src/core/platform.mjs';
import { scanSystem } from '../src/core/scanner.mjs';
import { inspectRepoUpdate, pullRepoUpdate, resolvePersistentInstallRoot } from '../src/core/updater.mjs';
import { getDefaultRuleIds, getRulesForOs } from '../src/rules/index.mjs';
import { installSchedule, uninstallSchedule } from '../src/scheduler/index.mjs';
import { installGlobalCommand } from '../src/ui/global-bin.mjs';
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
    listRules: false,
    uninstall: false,
    yes: false,
    help: false,
    osOverride: null,
    schedule: null,
    extraScanDirs: [],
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
    else if (arg === '--list-rules') opts.listRules = true;
    else if (arg === '--uninstall') opts.uninstall = true;
    else if (arg === '--schedule') opts.schedule = true;
    else if (arg === '--no-schedule') opts.schedule = false;
    else if (arg === '-y' || arg === '--yes') opts.yes = true;
    else if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg.startsWith('--os=')) opts.osOverride = normalizeOsId(arg.slice(5));
    else if (arg.startsWith('--scan-dir=')) opts.extraScanDirs.push(path.resolve(arg.slice(11)));
  }
  return opts;
}

function printHelp() {
  console.log(`
${c.bold}clean-kit${c.reset} — Pemindai & Pembersih Storage Lintas OS (macOS, Linux/WSL, Windows)

${c.bold}Penggunaan:${c.reset}
  clean-kit [opsi]

${c.bold}Opsi:${c.reset}
  (tanpa opsi)         Menu aksi (jika sudah terpasang) atau setup wizard (jika baru)
  --setup              Buka wizard pengaturan ulang OS, aturan, & jadwal
  --scan               Pindai file aman dihapus (Tier 1–3) tanpa menghapus apa pun
  --clean              Bersihkan aturan aktif sekarang (pakai --force untuk sapu semua cache aman)
  --dry-run            Simulasi pembersihan tanpa mengubah/menghapus file
  --once               Mode scheduler harian (auto-pull + clean maksimal 1x per hari)
  --fetch              Cek apakah ada update terbaru di remote GitHub
  --pull               Tarik update terbaru dari remote GitHub sekarang
  --status             Lihat OS, aturan aktif, jadwal, update terakhir, & sisa disk
  --list-rules         Tampilkan seluruh aturan pembersihan & tier keamanannya
  --os=macos|linux|win Inspeksi/simulasi aturan untuk OS tertentu
  --scan-dir=<path>    Tambahkan folder workspace ekstra saat --scan (laporan Tier 3)
  --schedule           Pasang jadwal otomatis 00:00 (+ catch-up bangun/nyala pagi)
  --no-schedule        Lewati pemasangan jadwal otomatis saat setup
  --uninstall          Lepas jadwal otomatis background di OS aktif
  -y, --yes            Lewati prompt interaktif saat setup (pakai default aman)
  -h, --help           Tampilkan bantuan ini
`);
}

function printRuleList(osId) {
  const rules = getRulesForOs(osId);
  console.log(`\n${c.bold}Daftar Aturan clean-kit untuk ${getOsLabel(osId)} (${rules.length} aturan):${c.reset}\n`);
  for (const r of rules) {
    console.log(`  • ${c.bold}${r.id}${c.reset} — ${r.label} ${formatTierBadge(r.tier)}`);
    console.log(`    ${c.dim}${r.description}${c.reset}`);
    if (r.neverTouch) console.log(`    ${c.dim}Dilindungi: ${r.neverTouch}${c.reset}`);
  }
  console.log('');
}

function printScanReport(scan) {
  console.log(`\n${c.bold}Hasil Pemindaian Storage — ${getOsLabel(scan.osId)}${c.reset}\n`);
  for (const r of scan.results) {
    const sizeStr = r.bytes > 0 ? `${c.cyan}${formatBytes(r.bytes)}${c.reset}` : `${c.dim}0 B${c.reset}`;
    const stateTag = r.available ? '' : ` ${c.dim}(tidak ditemukan)${c.reset}`;
    const detail = r.detail ? ` ${c.dim}— ${r.detail}${c.reset}` : '';
    console.log(`  • ${c.bold}${r.label}${c.reset} ${formatTierBadge(r.tier)}`);
    console.log(`    Ukuran: ${sizeStr} (${r.files} file)${stateTag}${detail}`);
  }
  console.log('');
  console.log(`${c.bold}Ringkasan Potensi Hemat:${c.reset}`);
  console.log(`  Tier 1 (Aman Otomatis) : ${c.green}${formatBytes(scan.summary.tier1Bytes)}${c.reset}`);
  console.log(`  Tier 2 (Opt-in Aman)   : ${c.yellow}${formatBytes(scan.summary.tier2Bytes)}${c.reset}`);
  console.log(`  Tier 3 (Laporan Saja)  : ${c.dim}${formatBytes(scan.summary.tier3ReportBytes)} (tidak dihapus otomatis)${c.reset}\n`);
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

  console.log(`\n${c.bold}Status clean-kit (${paths.stateDir})${c.reset}\n`);
  console.log(`Lokasi aplikasi      : ${KIT_ROOT}`);
  console.log(`Sistem operasi       : ${getOsLabel(osId)}`);
  console.log(`Aturan aktif         : ${(config.enabledRules || []).length || getDefaultRuleIds(osId).length} kategori`);
  console.log(`Jadwal otomatis      : ${config.scheduleEnabled ? 'aktif (00:00 + catch-up bangun/nyala + auto-pull)' : 'belum dipasang'}`);
  console.log(`Terakhir diatur      : ${config.updatedAt ? formatDisplayDateTime(config.updatedAt) : 'belum pernah'}`);
  console.log(`Terakhir cek remote  : ${state.lastFetchAt ? formatDisplayDateTime(state.lastFetchAt) : 'belum pernah'}`);
  console.log(`Terakhir auto-pull   : ${state.lastUpdateAt ? formatDisplayDateTime(state.lastUpdateAt) : 'belum ada update baru'}`);
  console.log(`Terakhir dibersihkan : ${state.lastRunAt ? formatDisplayDateTime(state.lastRunAt) : 'belum pernah'}`);
  console.log(`Total terakhir hemat : ${state.lastFreedBytes != null ? formatBytes(state.lastFreedBytes) : '0 B'}`);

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
  const scan = scanSystem({ paths, osId: hostOsId, force: true, tiers: [1, 2, 3], extraScanDirs: opts.extraScanDirs });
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
      items: cleanableRules.map((r) => ({
        value: r.id,
        label: r.label,
        hint: `[Tier ${r.tier} · ${r.available ? formatBytes(r.bytes) : 'belum ada'}]`,
      })),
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

    const ansClean = await confirmPrompt({
      message: `Jalankan pembersihan pertama sekarang (estimasi ~${formatBytes(scan.summary.totalCleanableBytes)})?`,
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
      logPath: store.logPath,
      homeDir: paths.home,
      hour: 0,
      minute: 0,
    });
    logStep(`${c.green}✓ Jadwal otomatis (${scheduleRes.status}):${c.reset} ${scheduleRes.serviceFile}`);
  }

  writeJsonAtomic(store.configPath, {
    osId: hostOsId,
    enabledRules: selectedRules,
    scheduleEnabled: Boolean(enableSchedule),
    scheduleService: scheduleRes?.serviceFile || prevConfig.scheduleService || null,
    updatedAt: new Date().toISOString(),
  });

  if (runCleanNow) {
    const cleanRes = runCleanup({ paths, osId: hostOsId, enabledRuleIds: selectedRules, dryRun: false, force: true });
    printCleanSummary(cleanRes);
  }

  outro('Selesai! Jalankan "clean-kit --scan", "clean-kit --clean", atau "clean-kit --status" kapan saja.');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const hostOsId = detectOsId();
  const targetOsId = opts.osOverride || hostOsId;
  const paths = getOsPaths(targetOsId);

  const hostPaths = getOsPaths(hostOsId);
  if (opts.help) { printHelp(); return; }
  if (opts.listRules) { printRuleList(targetOsId); return; }
  if (opts.status) { printStatus(hostOsId, hostPaths); return; }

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
    console.log(`Jadwal otomatis clean-kit dilepas: ${res.serviceFile}`);
    return;
  }

  if (opts.scan) {
    const scan = scanSystem({ paths, osId: targetOsId, force: opts.force, tiers: [1, 2, 3], extraScanDirs: opts.extraScanDirs });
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
      if (opts.force || st.lastCleanDate !== localDateKey()) {
        const pullRes = pullRepoUpdate(KIT_ROOT, hostPaths.stateDir);
        if (pullRes.updated) {
          console.log(`[${formatDisplayDateTime()}] Auto-pull selesai: ${pullRes.behind} commit baru dari origin/${pullRes.branch}.`);
          execFileSync(process.execPath, [path.join(KIT_ROOT, 'bin', 'cli.mjs'), ...process.argv.slice(2), '--no-pull'], {
            stdio: 'inherit',
          });
          return;
        }
      }
    }

    const effectiveForce = opts.force || (!opts.once && opts.clean);
    const res = runCleanup({
      paths: hostPaths,
      osId: hostOsId,
      dryRun: opts.dryRun,
      force: effectiveForce,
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
  if (st.lastCleanAt) {
    logStep(`Terakhir dibersihkan: ${formatDisplayDateTime(st.lastCleanAt)} (${formatBytes(st.lastSavedBytes || 0)})`);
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
    const res = runCleanup({ paths: hostPaths, osId: hostOsId, dryRun: true, force: true });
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
    const res = runCleanup({ paths: hostPaths, osId: hostOsId, dryRun: false, force: true });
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
