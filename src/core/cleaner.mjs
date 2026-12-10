import fs from 'node:fs';
import { acquireLock, getStorePaths, readJsonSafe, releaseLock, writeJsonAtomic } from './config.mjs';
import { formatBytes, formatDisplayDateTime, localDateKey, rotateLogIfNeeded } from './format.mjs';
import { getDefaultRuleIds, getRulesForOs } from '../rules/index.mjs';

function appendCleanLog(logPath, { now, totalBytes, totalFiles, totalSkippedLocked, items }) {
  try {
    const lockedNote = totalSkippedLocked > 0 ? ` (${totalSkippedLocked} file terkunci dilewati aman)` : '';
    const lines = [`[${formatDisplayDateTime(now)}] Selesai: total dibersihkan ${formatBytes(totalBytes)} (${totalFiles} file)${lockedNote}.`];
    for (const item of items) {
      if (item.bytes > 0 || item.error) {
        const status = item.error ? `error: ${item.error}` : `${formatBytes(item.bytes)} (${item.files} file)`;
        lines.push(`  - ${item.label}: ${status}`);
      }
    }
    fs.appendFileSync(logPath, `${lines.join('\n')}\n`, 'utf8');
  } catch {
    // ignore unwritable log
  }
}

/**
 * Executes enabled Tier 1 & Tier 2 cleaner rules safely.
 * Tier 3 rules are strictly report-only and are NEVER executed here.
 */
export function runCleanup({
  paths,
  osId,
  enabledRuleIds = null,
  onlyRuleIds = null,
  excludeRuleIds = null,
  dryRun = false,
  force = false,
  once = false,
  now = new Date(),
}) {
  const store = getStorePaths(paths.stateDir);
  if (!acquireLock(store.lockPath)) {
    return {
      skipped: true,
      reason: 'locked',
      message: 'Proses pembersihan lain sedang berjalan; dilewati.',
      totalBytes: 0,
      totalFiles: 0,
      totalSkippedLocked: 0,
      items: [],
    };
  }

  try {
    rotateLogIfNeeded(store.logPath);
    const todayKey = localDateKey(now);
    const state = readJsonSafe(store.statePath, {});
    const config = readJsonSafe(store.configPath, {});

    if (once && !force && state.lastCleanDate === todayKey) {
      return {
        skipped: true,
        reason: 'already_cleaned_today',
        todayKey,
        message: `Sudah dibersihkan hari ini (${todayKey}); menunggu jadwal berikutnya.`,
        totalBytes: 0,
        totalFiles: 0,
        totalSkippedLocked: 0,
        items: [],
      };
    }

    const activeIds = new Set(
      Array.isArray(onlyRuleIds) && onlyRuleIds.length > 0
        ? onlyRuleIds
        : Array.isArray(enabledRuleIds)
          ? enabledRuleIds
          : Array.isArray(config.enabledRules)
            ? config.enabledRules
            : getDefaultRuleIds(osId)
    );
    if (Array.isArray(excludeRuleIds)) {
      for (const id of excludeRuleIds) activeIds.delete(id);
    }

    const isExplicitOnlyRun = Array.isArray(onlyRuleIds) && onlyRuleIds.length > 0;
    const eligibleRules = getRulesForOs(osId).filter(
      (r) => r.tier <= 2 && activeIds.has(r.id) && (!r.explicitOnly || isExplicitOnlyRun) && typeof r.clean === 'function'
    );
    const ctx = { paths, osId, nowMs: now.getTime(), dryRun, force };

    const items = [];
    let totalBytes = 0;
    let totalFiles = 0;
    let totalSkippedLocked = 0;

    for (const rule of eligibleRules) {
      try {
        const res = rule.clean(ctx);
        const bytes = Number(res.bytes) || 0;
        const files = Number(res.files) || 0;
        const skippedLocked = Number(res.skippedLocked) || 0;
        totalBytes += bytes;
        totalFiles += files;
        totalSkippedLocked += skippedLocked;
        items.push({
          id: rule.id,
          label: rule.label,
          tier: rule.tier,
          bytes,
          files,
          skippedLocked,
          detail: res.detail || '',
        });
      } catch (err) {
        items.push({
          id: rule.id,
          label: rule.label,
          tier: rule.tier,
          bytes: 0,
          files: 0,
          skippedLocked: 0,
          error: err.message || String(err),
        });
      }
    }

    if (!dryRun) {
      const prevAllTime = Number(state.totalFreedAllTimeBytes ?? state.lastFreedBytes ?? state.lastSavedBytes) || 0;
      const prevRuns = Number(state.totalRuns) || 0;
      // Only a full run counts as "cleaned today". A manual `--only=` / `--exclude=`
      // run, or a run where every rule crashed, must not make the nightly `--once`
      // job skip the day. (A full run with zero active rules still counts, so an
      // emptied rule list does not re-run and re-log every 30-minute catch-up tick.)
      const isPartialRun = isExplicitOnlyRun || (Array.isArray(excludeRuleIds) && excludeRuleIds.length > 0);
      const allRulesFailed = items.length > 0 && items.every((item) => item.error);
      const countsAsDailyClean = !isPartialRun && !allRulesFailed;
      writeJsonAtomic(store.statePath, {
        ...state,
        lastCleanDate: countsAsDailyClean ? todayKey : state.lastCleanDate,
        lastRunAt: now.toISOString(),
        lastRunDisplay: formatDisplayDateTime(now),
        lastFreedBytes: totalBytes,
        lastSavedBytes: totalBytes,
        lastFreedFiles: totalFiles,
        lastSkippedLocked: totalSkippedLocked,
        totalFreedAllTimeBytes: prevAllTime + totalBytes,
        totalRuns: prevRuns + 1,
      });
      appendCleanLog(store.logPath, { now, totalBytes, totalFiles, totalSkippedLocked, items });
    }

    return {
      skipped: false,
      dryRun,
      force,
      todayKey,
      totalBytes,
      totalFiles,
      totalSkippedLocked,
      items,
    };
  } finally {
    releaseLock(store.lockPath);
  }
}
