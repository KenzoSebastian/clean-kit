import { acquireLock, getStorePaths, readJsonSafe, releaseLock, writeJsonAtomic } from './config.mjs';
import { formatDisplayDateTime, localDateKey, rotateLogIfNeeded } from './format.mjs';
import { getDefaultRuleIds, getRulesForOs } from '../rules/index.mjs';

/**
 * Executes enabled Tier 1 & Tier 2 cleaner rules safely.
 * Tier 3 rules are strictly report-only and are NEVER executed here.
 */
export function runCleanup({
  paths,
  osId,
  enabledRuleIds = null,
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
      Array.isArray(enabledRuleIds)
        ? enabledRuleIds
        : Array.isArray(config.enabledRules) && config.enabledRules.length > 0
          ? config.enabledRules
          : getDefaultRuleIds(osId)
    );

    const eligibleRules = getRulesForOs(osId).filter((r) => r.tier <= 2 && activeIds.has(r.id) && typeof r.clean === 'function');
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
      writeJsonAtomic(store.statePath, {
        ...state,
        lastCleanDate: todayKey,
        lastRunAt: now.toISOString(),
        lastRunDisplay: formatDisplayDateTime(now),
        lastFreedBytes: totalBytes,
        lastFreedFiles: totalFiles,
        lastSkippedLocked: totalSkippedLocked,
      });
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
