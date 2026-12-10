import readline from 'node:readline';
import { Writable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { c } from '../core/format.mjs';

export const CANCEL_SYMBOL = Symbol('clean-kit:cancel');

const silentOutput = new Writable({
  write(_chunk, _encoding, cb) {
    cb();
  },
});

/**
 * Cut a line to `columns - 1` visible characters, keeping ANSI colour codes.
 *
 * WHY: interactive prompts redraw by moving the cursor up N rows. If any line
 * soft-wraps, the real row count no longer matches N and every redraw leaves
 * garbage behind. Truncating guarantees exactly one terminal row per line.
 */
export function truncateLine(line, columns) {
  const max = Math.max((columns || 80) - 1, 10);
  if (stripVTControlCharacters(line).length <= max) return line;
  let out = '';
  let width = 0;
  for (let i = 0; i < line.length;) {
    const ansi = line[i] === '\x1b' ? /^\x1b\[[0-9;]*m/.exec(line.slice(i)) : null;
    if (ansi) { out += ansi[0]; i += ansi[0].length; continue; }
    if (width >= max - 1) break;
    out += line[i];
    width += 1;
    i += 1;
  }
  return `${out}…${c.reset}`;
}

/**
 * Pick which slice of a long list is visible so the cursor stays on screen.
 * Pulls a group heading directly above the cursor into view when possible.
 * @returns {number} new start offset
 */
export function computeScrollOffset({ cursor, offset, visible, total, isHeading = () => false }) {
  if (total <= visible) return 0;
  let next = offset;
  const top = cursor > 0 && isHeading(cursor - 1) ? cursor - 1 : cursor;
  if (top < next) next = top;
  if (cursor >= next + visible) next = cursor - visible + 1;
  return Math.min(Math.max(next, 0), total - visible);
}

/**
 * Shorten a rule label to `width` characters for the checklist.
 * Long "Name (a, b, c, d)" labels keep the name and as many list items as fit,
 * ending with "…)": "Cache Unduhan Tool Dev (node-gyp, Next.js SWC, …)".
 * Falls back to "Name (…)" and finally a hard cut with "…".
 */
export function shortenLabel(label, width) {
  if (label.length <= width) return label;
  const open = label.indexOf(' (');
  if (open > 0 && label.endsWith(')')) {
    const base = label.slice(0, open);
    const inner = label.slice(open + 2, -1);
    const sep = inner.includes(' / ') ? ' / ' : ', ';
    const parts = inner.split(sep);
    for (let keep = parts.length - 1; keep >= 1; keep--) {
      const candidate = `${base} (${parts.slice(0, keep).join(sep)}${sep}…)`;
      if (candidate.length <= width) return candidate;
    }
    if (base.length + 4 <= width) return `${base} (…)`;
  }
  return `${label.slice(0, Math.max(width - 1, 1))}…`;
}

const CHECKLIST_LABEL_MAX = 52;

function renderFrame(lines, prevRows) {
  const prefix = prevRows > 0 ? `\x1b[${prevRows}A\x1b[J` : '';
  const fitted = lines.map((line) => truncateLine(line, process.stdout.columns));
  process.stdout.write(`${prefix}${fitted.join('\n')}\n`);
  return fitted.length;
}

export function intro(title) {
  console.log('');
  console.log(`${c.cyan}┌${c.reset}  ${c.inverse} ${title} ${c.reset}`);
}

export function outro(message) {
  console.log(`${c.cyan}└${c.reset}  ${c.green}${message}${c.reset}\n`);
}

export function cancel(message = 'Dibatalkan.') {
  console.log(`${c.gray}│${c.reset}\n${c.red}■${c.reset}  ${message}\n`);
}

export function logStep(message) {
  console.log(`${c.gray}│${c.reset}  ${message}`);
}

function openRawReader() {
  const rl = readline.createInterface({ input: process.stdin, output: silentOutput, terminal: false });
  readline.emitKeypressEvents(process.stdin, rl);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  return rl;
}

function closeRawReader(rl, onKeypress, onClose) {
  process.stdin.removeListener('keypress', onKeypress);
  rl.removeListener('close', onClose);
  if (process.stdin.isTTY) {
    try { process.stdin.setRawMode(false); } catch {}
  }
  process.stdin.pause();
  rl.close();
}

export function selectOne({ message, items, initialValue }) {
  const defaultVal = initialValue ?? items[0]?.value;
  if (!process.stdin.isTTY) return Promise.resolve(defaultVal);

  return new Promise((resolve) => {
    let cursor = Math.max(0, items.findIndex((i) => i.value === defaultVal));
    let lastRows = 0;
    let settled = false;
    const rl = openRawReader();

    function draw(finalState = null) {
      if (finalState) {
        const picked = items[cursor];
        const lines = [
          `${c.gray}│${c.reset}`,
          finalState === 'cancel'
            ? `${c.red}■${c.reset}  ${message}`
            : `${c.green}◇${c.reset}  ${c.bold}${message}${c.reset}`,
          `${c.gray}│${c.reset}  ${c.dim}${finalState === 'cancel' ? 'Dibatalkan' : picked?.label || ''}${c.reset}`,
        ];
        lastRows = renderFrame(lines, lastRows);
        return;
      }

      const lines = [
        `${c.gray}│${c.reset}`,
        `${c.cyan}◆${c.reset}  ${c.bold}${message}${c.reset}`,
      ];
      items.forEach((item, idx) => {
        const active = idx === cursor;
        const bullet = active ? `${c.green}●${c.reset}` : `${c.dim}○${c.reset}`;
        const label = active ? `${c.bold}${item.label}${c.reset}` : item.label;
        const hint = item.hint ? ` ${c.dim}— ${item.hint}${c.reset}` : '';
        lines.push(`${c.cyan}│${c.reset}  ${bullet} ${label}${hint}`);
      });
      lines.push(`${c.cyan}└${c.reset}  ${c.dim}↑/↓ pilih • Enter lanjut • Esc batal${c.reset}`);
      lastRows = renderFrame(lines, lastRows);
    }

    function finish(val, state) {
      if (settled) return;
      settled = true;
      closeRawReader(rl, onKeypress, onClose);
      draw(state);
      resolve(val);
    }

    function onClose() { finish(CANCEL_SYMBOL, 'cancel'); }
    function onKeypress(_str, key = {}) {
      if (key.name === 'escape' || (key.ctrl && key.name === 'c')) return finish(CANCEL_SYMBOL, 'cancel');
      if (key.name === 'up' || key.name === 'k') { cursor = (cursor - 1 + items.length) % items.length; draw(); return; }
      if (key.name === 'down' || key.name === 'j') { cursor = (cursor + 1) % items.length; draw(); return; }
      if (key.name === 'return' || key.name === 'enter') return finish(items[cursor]?.value, 'submit');
    }

    draw();
    process.stdin.on('keypress', onKeypress);
    rl.on('close', onClose);
  });
}

/**
 * Checkbox list. `items` may contain `{ section: string }` entries: non-selectable
 * group headings that the cursor skips. Long lists scroll inside a window that
 * fits the terminal height so redraws never spill past the top of the screen.
 */
export function multiSelect({ message, items, initialValues = [], required = true }) {
  if (!process.stdin.isTTY) return Promise.resolve(initialValues);

  const options = items.filter((i) => !i.section);
  const isHeading = (idx) => Boolean(items[idx]?.section);
  const selectable = items.map((_, idx) => idx).filter((idx) => !isHeading(idx));

  return new Promise((resolve) => {
    const selected = new Set(initialValues);
    let cursor = selectable[0] ?? 0;
    let offset = 0;
    let lastRows = 0;
    let settled = false;
    let errorMsg = '';
    const rl = openRawReader();

    const hintWidth = Math.max(...options.map((i) => stripVTControlCharacters(i.hint || '').length), 0);
    // "│ › [x] " (8) + label + "  " + hint, kept one column short of the terminal edge.
    const computeLabelWidth = () => {
      const room = (process.stdout.columns || 80) - 1 - 8 - (hintWidth > 0 ? hintWidth + 2 : 0);
      const longest = Math.max(...options.map((i) => i.label.length), 10);
      return Math.max(10, Math.min(longest, CHECKLIST_LABEL_MAX, room));
    };
    let labelWidth = computeLabelWidth();

    const countSelected = () => options.filter((i) => selected.has(i.value)).length;

    function moveCursor(step) {
      const pos = selectable.indexOf(cursor);
      cursor = selectable[(pos + step + selectable.length) % selectable.length];
    }

    function renderItem(item, idx) {
      if (item.section) return `${c.cyan}│${c.reset}   ${item.section}`;
      const active = idx === cursor;
      const box = selected.has(item.value) ? `${c.green}[x]${c.reset}` : `${c.dim}[ ]${c.reset}`;
      const ptr = active ? `${c.cyan}›${c.reset}` : ' ';
      const name = shortenLabel(item.label, labelWidth).padEnd(labelWidth);
      const label = active ? `${c.bold}${name}${c.reset}` : name;
      const hint = item.hint ? `  ${c.dim}${item.hint.padStart(hintWidth)}${c.reset}` : '';
      return `${c.cyan}│${c.reset} ${ptr} ${box} ${label}${hint}`;
    }

    function draw(finalState = null) {
      if (finalState) {
        const lines = [
          `${c.gray}│${c.reset}`,
          finalState === 'cancel'
            ? `${c.red}■${c.reset}  ${message}`
            : `${c.green}◇${c.reset}  ${c.bold}${message}${c.reset}`,
          `${c.gray}│${c.reset}  ${c.dim}${finalState === 'cancel' ? 'Dibatalkan' : `${countSelected()} aturan dipilih`}${c.reset}`,
        ];
        lastRows = renderFrame(lines, lastRows);
        return;
      }

      labelWidth = computeLabelWidth();
      // Header (2) + footer (1) + error (1) + two scroll markers (2) + 1 spare row.
      const visible = Math.max(5, (process.stdout.rows || 24) - 7);
      offset = computeScrollOffset({ cursor, offset, visible, total: items.length, isHeading });
      const end = Math.min(items.length, offset + visible);

      const lines = [
        `${c.gray}│${c.reset}`,
        `${c.cyan}◆${c.reset}  ${c.bold}${message}${c.reset} ${c.dim}(${countSelected()}/${options.length} dipilih)${c.reset}`,
      ];
      if (items.length > visible) lines.push(`${c.cyan}│${c.reset}  ${c.dim}${offset > 0 ? `↑ ${offset} lagi di atas` : ''}${c.reset}`);
      for (let idx = offset; idx < end; idx++) lines.push(renderItem(items[idx], idx));
      if (items.length > visible) lines.push(`${c.cyan}│${c.reset}  ${c.dim}${end < items.length ? `↓ ${items.length - end} lagi di bawah` : ''}${c.reset}`);
      if (errorMsg) lines.push(`${c.cyan}│${c.reset}  ${c.yellow}${errorMsg}${c.reset}`);
      lines.push(`${c.cyan}└${c.reset}  ${c.dim}↑/↓ gerak • Space centang • a pilih semua • Enter konfirmasi • Esc batal${c.reset}`);
      lastRows = renderFrame(lines, lastRows);
    }

    function finish(val, state) {
      if (settled) return;
      settled = true;
      closeRawReader(rl, onKeypress, onClose);
      draw(state);
      resolve(val);
    }

    function onClose() { finish(CANCEL_SYMBOL, 'cancel'); }
    function onKeypress(str, key = {}) {
      errorMsg = '';
      if (key.name === 'escape' || (key.ctrl && key.name === 'c')) return finish(CANCEL_SYMBOL, 'cancel');
      if (key.name === 'up' || key.name === 'k') { moveCursor(-1); draw(); return; }
      if (key.name === 'down' || key.name === 'j') { moveCursor(1); draw(); return; }
      if (key.name === 'space') {
        const v = items[cursor]?.value;
        if (v) { if (selected.has(v)) selected.delete(v); else selected.add(v); }
        draw();
        return;
      }
      if (str === 'a' || (key.ctrl && key.name === 'a')) {
        if (options.every((i) => selected.has(i.value))) selected.clear();
        else options.forEach((i) => selected.add(i.value));
        draw();
        return;
      }
      if (key.name === 'return' || key.name === 'enter') {
        if (required && countSelected() === 0) {
          errorMsg = 'Pilih minimal 1 aturan menggunakan Space.';
          draw();
          return;
        }
        const ordered = options.filter((i) => selected.has(i.value)).map((i) => i.value);
        return finish(ordered, 'submit');
      }
    }

    draw();
    process.stdin.on('keypress', onKeypress);
    rl.on('close', onClose);
  });
}

export function confirmPrompt({ message, initialValue = true }) {
  if (!process.stdin.isTTY) return Promise.resolve(initialValue);

  return new Promise((resolve) => {
    let value = initialValue;
    let lastRows = 0;
    let settled = false;
    const rl = openRawReader();

    function draw(finalState = null) {
      if (finalState) {
        const lines = [
          `${c.gray}│${c.reset}`,
          finalState === 'cancel'
            ? `${c.red}■${c.reset}  ${message}`
            : `${c.green}◇${c.reset}  ${c.bold}${message}${c.reset}`,
          `${c.gray}│${c.reset}  ${c.dim}${finalState === 'cancel' ? 'Dibatalkan' : value ? 'Ya' : 'Tidak'}${c.reset}`,
        ];
        lastRows = renderFrame(lines, lastRows);
        return;
      }
      const yesStr = value ? `${c.green}● Ya${c.reset}` : `${c.dim}○ Ya${c.reset}`;
      const noStr = !value ? `${c.green}● Tidak${c.reset}` : `${c.dim}○ Tidak${c.reset}`;
      const lines = [
        `${c.gray}│${c.reset}`,
        `${c.cyan}◆${c.reset}  ${c.bold}${message}${c.reset}`,
        `${c.cyan}│${c.reset}  ${yesStr}   ${c.dim}/${c.reset}   ${noStr}`,
        `${c.cyan}└${c.reset}  ${c.dim}←/→ atau Tab ubah • Enter konfirmasi${c.reset}`,
      ];
      lastRows = renderFrame(lines, lastRows);
    }

    function finish(val, state) {
      if (settled) return;
      settled = true;
      closeRawReader(rl, onKeypress, onClose);
      draw(state);
      resolve(val);
    }

    function onClose() { finish(CANCEL_SYMBOL, 'cancel'); }
    function onKeypress(str, key = {}) {
      if (key.name === 'escape' || (key.ctrl && key.name === 'c')) return finish(CANCEL_SYMBOL, 'cancel');
      if (key.name === 'left' || key.name === 'right' || key.name === 'tab') { value = !value; draw(); return; }
      if (str === 'y' || str === 'Y') { value = true; draw(); return; }
      if (str === 'n' || str === 'N') { value = false; draw(); return; }
      if (key.name === 'return' || key.name === 'enter') return finish(value, 'submit');
    }

    draw();
    process.stdin.on('keypress', onKeypress);
    rl.on('close', onClose);
  });
}
