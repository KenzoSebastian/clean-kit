/**
 * Minimal zero-dependency box table renderer for terminal output.
 *
 * WHY a custom renderer: clean-kit is zero-dependency, and its listings mix
 * short columns (IDs, sizes) with long free text (descriptions, protected
 * paths). Long text must wrap *inside* its cell so the table never exceeds
 * the terminal width and never smears across lines.
 *
 * Model:
 * - `columns[i].wrap`  → column shares the leftover width and word-wraps.
 *   Non-wrap columns are sized to their widest content (ANSI-aware).
 * - A cell is either a string (may contain ANSI colours, never wrapped) or,
 *   in a wrap column, an array of paragraphs `{ text, style? }` where `text`
 *   is plain and `style` is applied per wrapped line (keeps colours intact).
 * - A row `{ section: '...' }` spans the full width (group headings).
 */

const ANSI_RE = /\x1b\[[0-9;]*m/g;

export function visibleLength(str) {
  return String(str).replace(ANSI_RE, '').length;
}

function padEnd(str, width) {
  return str + ' '.repeat(Math.max(0, width - visibleLength(str)));
}

function padStart(str, width) {
  return ' '.repeat(Math.max(0, width - visibleLength(str))) + str;
}

/** Word-wrap plain text to `width`, hard-breaking tokens longer than a line. */
export function wrapText(text, width) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    let w = word;
    while (w.length > width) {
      if (line) { lines.push(line); line = ''; }
      lines.push(w.slice(0, width));
      w = w.slice(width);
    }
    if (!w) continue;
    if (!line) line = w;
    else if (line.length + 1 + w.length <= width) line += ` ${w}`;
    else { lines.push(line); line = w; }
  }
  if (line || lines.length === 0) lines.push(line);
  return lines;
}

function toParagraphs(cell) {
  if (Array.isArray(cell)) return cell.filter((p) => p && p.text);
  return [{ text: String(cell ?? '') }];
}

function naturalWidth(cell) {
  if (Array.isArray(cell)) return Math.max(0, ...toParagraphs(cell).map((p) => p.text.length));
  return visibleLength(cell ?? '');
}

/** Terminal width with a sane fallback when output is piped. */
export function terminalWidth() {
  const cols = process.stdout && process.stdout.columns;
  return Math.min(Math.max(cols || 100, 60), 140);
}

/**
 * @param {{
 *   columns: Array<{ header: string, align?: 'left'|'right', wrap?: boolean, minWidth?: number }>,
 *   rows: Array<{ section: string } | { cells: Array<string | Array<{ text: string, style?: (s: string) => string }>> }>,
 *   maxWidth?: number,
 *   rowSeparators?: boolean,
 * }} spec
 * @returns {string}
 */
export function renderTable({ columns, rows, maxWidth = terminalWidth(), rowSeparators = false }) {
  const n = columns.length;
  const dataRows = rows.filter((r) => !r.section);

  const natural = columns.map((col, i) =>
    Math.max(visibleLength(col.header), ...dataRows.map((r) => naturalWidth(r.cells[i])))
  );

  // Borders + 1 space padding each side: "│ a │ b │" → 3n + 1 overhead.
  const overhead = 3 * n + 1;
  const widths = natural.slice();
  const wrapIdx = columns.map((c, i) => (c.wrap ? i : -1)).filter((i) => i >= 0);
  const fixedTotal = widths.reduce((s, w, i) => (columns[i].wrap ? s : s + w), 0);
  const available = maxWidth - overhead - fixedTotal;
  const wrapNatural = wrapIdx.reduce((s, i) => s + natural[i], 0);

  if (wrapIdx.length > 0 && wrapNatural > available) {
    // Share leftover space proportionally to each wrap column's natural width.
    let remaining = Math.max(available, wrapIdx.length * 12);
    wrapIdx.forEach((i, k) => {
      const min = columns[i].minWidth || 12;
      const share = k === wrapIdx.length - 1
        ? remaining
        : Math.max(min, Math.floor((available * natural[i]) / wrapNatural));
      widths[i] = Math.max(min, Math.min(natural[i], share));
      remaining -= widths[i];
    });
  }

  const innerWidth = widths.reduce((s, w) => s + w, 0) + 3 * (n - 1);
  const rule = (left, mid, right) => left + widths.map((w) => '─'.repeat(w + 2)).join(mid) + right;
  const plainRule = (left, right) => left + '─'.repeat(innerWidth + 2) + right;

  const renderCells = (cells) => {
    const cellLines = columns.map((col, i) => {
      const cell = cells[i];
      if (col.wrap) {
        return toParagraphs(cell).flatMap((p) =>
          wrapText(p.text, widths[i]).map((line) => {
            const padded = padEnd(line, widths[i]);
            return p.style ? p.style(padded) : padded;
          })
        );
      }
      const text = String(cell ?? '');
      return [col.align === 'right' ? padStart(text, widths[i]) : padEnd(text, widths[i])];
    });
    const height = Math.max(...cellLines.map((l) => l.length));
    const out = [];
    for (let line = 0; line < height; line++) {
      out.push(`│ ${cellLines.map((l, i) => l[line] ?? ' '.repeat(widths[i])).join(' │ ')} │`);
    }
    return out;
  };

  const out = [rule('┌', '┬', '┐')];
  out.push(`│ ${columns.map((col, i) => padEnd(col.header, widths[i])).join(' │ ')} │`);

  let prev = 'header';
  for (const row of rows) {
    if (row.section) {
      out.push(prev === 'section' ? plainRule('├', '┤') : rule('├', '┴', '┤'));
      out.push(`│ ${padEnd(row.section, innerWidth)} │`);
      prev = 'section';
    } else {
      if (prev === 'section') out.push(rule('├', '┬', '┤'));
      else if (prev === 'header' || rowSeparators) out.push(rule('├', '┼', '┤'));
      out.push(...renderCells(row.cells));
      prev = 'cells';
    }
  }
  out.push(prev === 'section' ? plainRule('└', '┘') : rule('└', '┴', '┘'));
  return out.join('\n');
}
