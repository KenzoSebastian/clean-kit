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

function countPhysicalRows(lines, columns) {
  const cols = Math.max(columns || 80, 20);
  let rows = 0;
  for (const line of lines) {
    const w = stripVTControlCharacters(line).length;
    rows += w === 0 ? 1 : Math.ceil(w / cols);
  }
  return rows;
}

function renderFrame(lines, prevRows) {
  const prefix = prevRows > 0 ? `\x1b[${prevRows}A\x1b[J` : '';
  process.stdout.write(`${prefix}${lines.join('\n')}\n`);
  return countPhysicalRows(lines, process.stdout.columns);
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

export function multiSelect({ message, items, initialValues = [], required = true }) {
  if (!process.stdin.isTTY) return Promise.resolve(initialValues);

  return new Promise((resolve) => {
    const selected = new Set(initialValues);
    let cursor = 0;
    let lastRows = 0;
    let settled = false;
    let errorMsg = '';
    const rl = openRawReader();

    function draw(finalState = null) {
      if (finalState) {
        const chosen = items.filter((i) => selected.has(i.value)).map((i) => i.label);
        const lines = [
          `${c.gray}│${c.reset}`,
          finalState === 'cancel'
            ? `${c.red}■${c.reset}  ${message}`
            : `${c.green}◇${c.reset}  ${c.bold}${message}${c.reset}`,
          `${c.gray}│${c.reset}  ${c.dim}${finalState === 'cancel' ? 'Dibatalkan' : `${chosen.length} aturan dipilih`}${c.reset}`,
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
        const checked = selected.has(item.value);
        const box = checked ? `${c.green}◼${c.reset}` : `${c.dim}◻${c.reset}`;
        const ptr = active ? `${c.cyan}▸${c.reset}` : ' ';
        const label = active ? `${c.bold}${item.label}${c.reset}` : item.label;
        const hint = item.hint ? ` ${c.dim}${item.hint}${c.reset}` : '';
        lines.push(`${c.cyan}│${c.reset} ${ptr} ${box} ${label}${hint}`);
      });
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
      if (key.name === 'up' || key.name === 'k') { cursor = (cursor - 1 + items.length) % items.length; draw(); return; }
      if (key.name === 'down' || key.name === 'j') { cursor = (cursor + 1) % items.length; draw(); return; }
      if (key.name === 'space') {
        const v = items[cursor]?.value;
        if (v) { if (selected.has(v)) selected.delete(v); else selected.add(v); }
        draw();
        return;
      }
      if (str === 'a' || (key.ctrl && key.name === 'a')) {
        if (selected.size === items.length) selected.clear();
        else items.forEach((i) => selected.add(i.value));
        draw();
        return;
      }
      if (key.name === 'return' || key.name === 'enter') {
        if (required && selected.size === 0) {
          errorMsg = 'Pilih minimal 1 aturan menggunakan Space.';
          draw();
          return;
        }
        const ordered = items.filter((i) => selected.has(i.value)).map((i) => i.value);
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
