import fs from 'node:fs';

export const c = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  gray: '\x1b[90m',
  inverse: '\x1b[7m',
};

const DAYS_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

export function formatDisplayDateTime(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return String(input || 'tidak diketahui');
  const pad = (n) => String(n).padStart(2, '0');
  const hours = d.getHours();
  const meridiem = hours >= 12 ? 'pm' : 'am';
  return `${DAYS_ID[d.getDay()]}, ${d.getDate()} ${MONTHS_ID[d.getMonth()]} ${d.getFullYear()} || ${pad(hours)}:${pad(d.getMinutes())} ${meridiem}`;
}

export function localDateKey(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${value} B`;
}

export function rotateLogIfNeeded(logPath, { maxBytes = 256 * 1024, keepBytes = 128 * 1024 } = {}) {
  try {
    const stat = fs.statSync(logPath);
    if (stat.size <= maxBytes) return;
    const fd = fs.openSync(logPath, 'r');
    try {
      const start = Math.max(0, stat.size - keepBytes);
      const buf = Buffer.alloc(stat.size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      const text = buf.toString('utf8');
      const idx = text.indexOf('\n');
      fs.writeFileSync(logPath, idx >= 0 ? text.slice(idx + 1) : text, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // ignore missing or locked log
  }
}

/**
 * User-facing wording for each risk level.
 *
 * WHY: `tier` (1/2/3) stays the internal contract used by rules, the scanner,
 * the cleaner and saved configs — only the words shown to people change.
 * A tier describes the *consequence* of deleting, never whether a rule is on
 * by default; that is shown separately via `formatDefaultTag()` because a
 * tier-2 rule can still be enabled out of the box.
 *
 * The symbol is `●` (not emoji) so legacy Windows consoles render it;
 * colour (green → yellow → red) carries the risk level.
 */
export const TIER_INFO = {
  1: { symbol: '●', name: 'Aman', color: c.green, meaning: 'cuma cache — dibuat ulang otomatis oleh aplikasinya, tidak ada yang hilang' },
  2: { symbol: '●', name: 'Ada Efek Samping', color: c.yellow, meaning: 'aman, tapi terasa: download ulang file besar, build pertama lebih lambat, atau riwayat lama hilang' },
  3: { symbol: '●', name: 'Cuma Dilaporkan', color: c.red, meaning: 'tidak pernah dihapus — hanya ditampilkan ukurannya, kamu yang putuskan' },
};

function tierInfo(tier) {
  return TIER_INFO[tier] ?? TIER_INFO[3];
}

/** Normalises unknown tier values to the safest bucket (report-only). */
function tierKey(tier) {
  return TIER_INFO[tier] ? tier : 3;
}

/** Coloured `●` used as the list bullet in front of each rule. */
export function formatTierBullet(tier) {
  const t = tierInfo(tier);
  return `${t.color}${t.symbol}${c.reset}`;
}

/** Group heading, e.g. "● Aman (16 aturan)". */
export function formatTierHeading(tier, count, unit = 'aturan') {
  const t = tierInfo(tier);
  return `${c.bold}${t.color}${t.symbol} ${t.name}${c.reset} ${c.dim}(${count} ${unit})${c.reset}`;
}

/**
 * Orders items by risk (Aman → Ada Efek Samping → Cuma Dilaporkan) and
 * groups them, keeping each rule's original order inside its group.
 * @template {{ tier?: number }} T
 * @param {T[]} items
 * @returns {Array<[number, T[]]>} only non-empty groups
 */
export function groupByTier(items) {
  return [1, 2, 3]
    .map((tier) => [tier, items.filter((item) => tierKey(item.tier) === tier)])
    .filter(([, list]) => list.length > 0);
}

/** Plain (uncolored) label, e.g. for prompt hints that apply their own styling. */
export function formatTierLabel(tier) {
  const t = tierInfo(tier);
  return `${t.symbol} ${t.name}`;
}

export function formatTierBadge(tier) {
  const t = tierInfo(tier);
  return `${t.color}[${t.symbol} ${t.name}]${c.reset}`;
}

/** Whether a deletable rule is switched on in a fresh setup. Report-only rules get no tag. */
export function formatDefaultTag(rule) {
  if (rule.tier >= 3) return '';
  if (rule.explicitOnly) return ` ${c.yellow}[khusus --only]${c.reset}`;
  return rule.defaultEnabled ? ` ${c.dim}[aktif default]${c.reset}` : ` ${c.dim}[nyalakan manual]${c.reset}`;
}

/** Short legend explaining the three levels, printed by --help, --list-rules and --scan. */
export function formatTierLegend() {
  const lines = [`${c.bold}Arti label risiko:${c.reset}`];
  for (const tier of [1, 2, 3]) {
    lines.push(`  ${formatTierBadge(tier)} ${c.dim}${tierInfo(tier).meaning}${c.reset}`);
  }
  lines.push(`  ${c.dim}[aktif default] langsung ikut dibersihkan setelah setup · [nyalakan manual] centang dulu di --setup · [khusus --only] hanya jalan lewat --only=<id>${c.reset}`);
  return lines.join('\n');
}
