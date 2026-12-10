import fs from 'node:fs';
import path from 'node:path';
import { clearDirectorySafe, DAY_MS, pruneFilesOlderThan } from '../core/fs-safe.mjs';

function resolveWhatsAppCacheTargets(ctx) {
  if (ctx.osId === 'macos') {
    const shared = path.join(ctx.paths.groupContainers, 'group.net.whatsapp.WhatsApp.shared');
    return [
      { dir: path.join(shared, 'Library', 'Caches'), ageMs: DAY_MS },
      { dir: path.join(shared, 'Logs'), ageMs: 3 * DAY_MS },
      { dir: path.join(shared, 'tmp'), ageMs: DAY_MS },
      { dir: path.join(ctx.paths.containers, 'net.whatsapp.WhatsApp', 'Data', 'Library', 'Caches'), ageMs: DAY_MS },
      { dir: path.join(ctx.paths.containers, 'desktop.WhatsApp', 'Data', 'Library', 'Caches'), ageMs: DAY_MS },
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

function resolveDesktopAppsCacheTargets(ctx) {
  if (ctx.osId === 'macos') {
    return [
      path.join(ctx.paths.caches, 'com.tinyspeck.slackmacgap'),
      path.join(ctx.paths.caches, 'com.spotify.client'),
      path.join(ctx.paths.caches, 'com.hnc.Discord'),
      path.join(ctx.paths.appSupport, 'discord', 'Cache', 'Cache_Data'),
      path.join(ctx.paths.appSupport, 'discord', 'Code Cache'),
      path.join(ctx.paths.appSupport, 'Slack', 'Cache', 'Cache_Data'),
      // Zoom: only URL/WebKit network caches; ZoomCefWebView (may hold SSO cookies) is skipped.
      path.join(ctx.paths.caches, 'us.zoom.xos', 'fsCachedData'),
      path.join(ctx.paths.caches, 'us.zoom.xos', 'WebKit'),
    ];
  }
  if (ctx.osId === 'windows') {
    return [
      path.join(ctx.paths.roamingAppData, 'discord', 'Cache', 'Cache_Data'),
      path.join(ctx.paths.roamingAppData, 'discord', 'Code Cache'),
      path.join(ctx.paths.roamingAppData, 'Slack', 'Cache', 'Cache_Data'),
      path.join(ctx.paths.localAppData, 'Spotify', 'Data'),
    ];
  }
  return [
    path.join(ctx.paths.appSupport, 'discord', 'Cache', 'Cache_Data'),
    path.join(ctx.paths.appSupport, 'discord', 'Code Cache'),
    path.join(ctx.paths.appSupport, 'Slack', 'Cache', 'Cache_Data'),
    path.join(ctx.paths.caches, 'spotify'),
  ];
}

function resolveTelegramCacheTargets(ctx) {
  if (ctx.osId === 'macos') {
    return [
      path.join(ctx.paths.caches, 'ru.keepcoder.Telegram'),
      path.join(ctx.paths.groupContainers, '6N38VWS5BX.ru.keepcoder.Telegram', 'stable', 'cache'),
    ];
  }
  if (ctx.osId === 'windows') {
    return [path.join(ctx.paths.roamingAppData, 'Telegram Desktop', 'tdata', 'user_data', 'cache')];
  }
  return [path.join(ctx.paths.localAppData, 'TelegramDesktop', 'tdata', 'user_data', 'cache')];
}

function resolveTrashTargets(ctx) {
  if (ctx.osId === 'macos') return [path.join(ctx.paths.home, '.Trash')];
  if (ctx.osId === 'linux') return [path.join(ctx.paths.localAppData, 'Trash', 'files')];
  return [];
}

function makeTargetListRule({ id, category, label, description, os, tier, defaultEnabled, neverTouch, ageMs, resolveTargets }) {
  return {
    id,
    category,
    label,
    description,
    os,
    tier,
    defaultEnabled,
    neverTouch,
    scan(ctx) {
      const targets = resolveTargets(ctx).filter((d) => fs.existsSync(d));
      if (targets.length === 0) return { available: false, bytes: 0, files: 0 };
      let bytes = 0;
      let files = 0;
      for (const dir of targets) {
        const r = ctx.force
          ? clearDirectorySafe(dir, { dryRun: true, homeDir: ctx.paths.home })
          : pruneFilesOlderThan(dir, ageMs, { nowMs: ctx.nowMs, dryRun: true, homeDir: ctx.paths.home });
        bytes += r.bytes;
        files += r.files;
      }
      return { available: true, bytes, files };
    },
    clean(ctx) {
      const targets = resolveTargets(ctx).filter((d) => fs.existsSync(d));
      let bytes = 0;
      let files = 0;
      let skippedLocked = 0;
      for (const dir of targets) {
        const r = ctx.force
          ? clearDirectorySafe(dir, { dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home })
          : pruneFilesOlderThan(dir, ageMs, { nowMs: ctx.nowMs, dryRun: ctx.dryRun, preserveRoot: true, homeDir: ctx.paths.home });
        bytes += r.bytes;
        files += r.files;
        skippedLocked += r.skippedLocked;
      }
      return { bytes, files, skippedLocked };
    },
  };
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
    makeTargetListRule({
      id: 'app:desktop-apps-cache',
      category: 'messaging',
      label: 'Discord, Slack, Spotify & Zoom Caches',
      description: 'Hanya cache HTTP & media sementara (> 3 hari); sesi login & pengaturan tetap aman.',
      os: ['macos', 'linux', 'windows'],
      tier: 1,
      defaultEnabled: true,
      neverTouch: 'Local Storage, Cookies, Session, Downloads',
      ageMs: 3 * DAY_MS,
      resolveTargets: resolveDesktopAppsCacheTargets,
    }),
    makeTargetListRule({
      id: 'app:telegram-cache',
      category: 'messaging',
      label: 'Telegram Desktop Cache',
      description: 'Hanya folder cache sementara Telegram (> 7 hari); riwayat chat cloud & tdata login tetap utuh.',
      os: ['macos', 'linux', 'windows'],
      tier: 2,
      defaultEnabled: false,
      neverTouch: 'tdata auth keys, saved downloads',
      ageMs: 7 * DAY_MS,
      resolveTargets: resolveTelegramCacheTargets,
    }),
    makeTargetListRule({
      id: 'system:trash-old',
      category: 'system',
      label: 'File Lama di Trash / Tempat Sampah (> 30 hari)',
      description: 'Kosongkan file yang sudah mengendap > 30 hari di Trash.',
      os: ['macos', 'linux'],
      tier: 2,
      defaultEnabled: false,
      neverTouch: 'File di Trash <= 30 hari',
      ageMs: 30 * DAY_MS,
      resolveTargets: resolveTrashTargets,
    }),
  ];
}
