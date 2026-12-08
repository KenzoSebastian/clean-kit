import fs from 'node:fs';
import path from 'node:path';
import { clearDirectorySafe, DAY_MS, pruneFilesOlderThan } from '../core/fs-safe.mjs';

function resolveWhatsAppCacheTargets(ctx) {
  if (ctx.osId === 'macos') {
    const shared = path.join(ctx.paths.groupContainers, 'group.net.whatsapp.WhatsApp.shared');
    return [
      { dir: path.join(shared, 'Library', 'Caches'), ageMs: DAY_MS },
      { dir: path.join(shared, 'Logs'), ageMs: 3 * DAY_MS },
      { dir: path.join(ctx.paths.containers, 'net.whatsapp.WhatsApp', 'Data', 'Library', 'Caches'), ageMs: DAY_MS },
    ];
  }
  if (ctx.osId === 'windows') {
    const pkgDir = path.join(ctx.paths.localAppData, 'Packages');
    const found = [];
    if (fs.existsSync(pkgDir)) {
      for (const ent of fs.readdirSync(pkgDir, { withFileTypes: true })) {
        if (!ent.isDirectory() || !ent.name.includes('WhatsAppDesktop')) continue;
        const base = path.join(pkgDir, ent.name);
        found.push({ dir: path.join(base, 'LocalCache'), ageMs: DAY_MS });
        found.push({ dir: path.join(base, 'TempState'), ageMs: DAY_MS });
      }
    }
    return found;
  }
  return [];
}

export function createMessagingRules() {
  return [
    {
      id: 'app:whatsapp-cache',
      category: 'messaging',
      label: 'WhatsApp Desktop Caches & Logs',
      description: 'Hanya membersihkan Caches & Logs WhatsApp; media chat, stiker, kontak, & database chat tetap utuh.',
      os: ['macos', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: 'Message/Media, stickers, Sticker.sqlite, ChatStorage.sqlite, Cookies',
      scan(ctx) {
        const targets = resolveWhatsAppCacheTargets(ctx).filter((t) => fs.existsSync(t.dir));
        if (targets.length === 0) return { available: false, bytes: 0, files: 0 };
        let bytes = 0;
        let files = 0;
        for (const t of targets) {
          const r = ctx.force
            ? clearDirectorySafe(t.dir, { dryRun: true, homeDir: ctx.paths.home })
            : pruneFilesOlderThan(t.dir, t.ageMs, { nowMs: ctx.nowMs, dryRun: true, homeDir: ctx.paths.home });
          bytes += r.bytes;
          files += r.files;
        }
        return { available: true, bytes, files };
      },
      clean(ctx) {
        const targets = resolveWhatsAppCacheTargets(ctx).filter((t) => fs.existsSync(t.dir));
        let bytes = 0;
        let files = 0;
        let skippedLocked = 0;
        for (const t of targets) {
          const r = ctx.force
            ? clearDirectorySafe(t.dir, { dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home })
            : pruneFilesOlderThan(t.dir, t.ageMs, { nowMs: ctx.nowMs, dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home });
          bytes += r.bytes;
          files += r.files;
          skippedLocked += r.skippedLocked;
        }
        return { bytes, files, skippedLocked };
      },
    },
  ];
}
