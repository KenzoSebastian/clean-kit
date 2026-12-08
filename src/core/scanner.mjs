import { getRulesForOs } from '../rules/index.mjs';

/**
 * Scans all rules applicable to the target OS without modifying any files.
 */
export function scanSystem({ paths, osId, nowMs = Date.now(), force = false, tiers = [1, 2, 3], extraScanDirs = [] }) {
  const rules = getRulesForOs(osId).filter((r) => tiers.includes(r.tier));
  const ctx = { paths, osId, nowMs, dryRun: true, force, extraScanDirs };

  const results = [];
  for (const rule of rules) {
    try {
      const scanRes = rule.scan(ctx);
      results.push({
        id: rule.id,
        category: rule.category,
        label: rule.label,
        description: rule.description,
        tier: rule.tier,
        defaultEnabled: Boolean(rule.defaultEnabled),
        neverTouch: rule.neverTouch || '',
        available: Boolean(scanRes.available),
        bytes: Number(scanRes.bytes) || 0,
        files: Number(scanRes.files) || 0,
        detail: scanRes.detail || '',
      });
    } catch (err) {
      results.push({
        id: rule.id,
        category: rule.category,
        label: rule.label,
        description: rule.description,
        tier: rule.tier,
        defaultEnabled: Boolean(rule.defaultEnabled),
        neverTouch: rule.neverTouch || '',
        available: false,
        bytes: 0,
        files: 0,
        detail: `gagal scan: ${err.message || err}`,
      });
    }
  }

  const summary = {
    totalCleanableBytes: results.filter((r) => r.tier <= 2).reduce((s, r) => s + r.bytes, 0),
    tier1Bytes: results.filter((r) => r.tier === 1).reduce((s, r) => s + r.bytes, 0),
    tier2Bytes: results.filter((r) => r.tier === 2).reduce((s, r) => s + r.bytes, 0),
    tier3ReportBytes: results.filter((r) => r.tier === 3).reduce((s, r) => s + r.bytes, 0),
  };

  return { osId, results, summary };
}
