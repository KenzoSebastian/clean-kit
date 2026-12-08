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

export function formatTierBadge(tier) {
  if (tier === 1) return `${c.green}[Tier 1 · Aman Otomatis]${c.reset}`;
  if (tier === 2) return `${c.yellow}[Tier 2 · Opt-in]${c.reset}`;
  return `${c.dim}[Tier 3 · Laporan Saja]${c.reset}`;
}
