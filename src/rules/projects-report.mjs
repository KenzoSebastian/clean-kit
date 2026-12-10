import fs from 'node:fs';
import path from 'node:path';
import { dirStats, isSymlink } from '../core/fs-safe.mjs';
import { formatBytes } from '../core/format.mjs';

const ARTIFACT_NAMES = new Set(['node_modules', '.next', 'dist', '.astro', 'target']);
const MIN_REPORT_BYTES = 50 * 1024 * 1024; // 50 MB

function findLargeBuildArtifacts(rootDir, maxDepth = 3) {
  const hits = [];
  if (!rootDir || !fs.existsSync(rootDir) || isSymlink(rootDir)) return hits;

  const queue = [{ dir: rootDir, depth: 0 }];
  while (queue.length > 0) {
    const { dir, depth } = queue.shift();
    if (depth > maxDepth) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.git')) continue;
      const full = path.join(dir, ent.name);
      if (isSymlink(full)) continue;
      if (ARTIFACT_NAMES.has(ent.name)) {
        const st = dirStats(full);
        if (st.bytes >= MIN_REPORT_BYTES) {
          hits.push({ path: full, bytes: st.bytes, files: st.files });
        }
        continue;
      }
      if (depth < maxDepth) {
        queue.push({ dir: full, depth: depth + 1 });
      }
    }
  }
  return hits;
}

/**
 * Large, user-curated downloads that are expensive to get back (local AI models,
 * emulator images, SDK/toolchain packages). They are only *reported* so the owner
 * can remove what they no longer need with the tool's own command.
 */
function resolveHeavyAssetDirs(ctx) {
  const home = ctx.paths.home;
  const local = ctx.paths.localAppData;
  const env = process.env;
  const androidSdk = ctx.osId === 'macos'
    ? path.join(home, 'Library', 'Android', 'sdk')
    : ctx.osId === 'windows'
      ? path.join(local, 'Android', 'Sdk')
      : path.join(home, 'Android', 'Sdk');
  const items = [
    { name: 'Ollama', dir: env.OLLAMA_MODELS || path.join(home, '.ollama', 'models'), how: 'ollama rm <model>' },
    { name: 'LM Studio', dir: path.join(home, '.lmstudio', 'models'), how: 'hapus model di LM Studio' },
    { name: 'LM Studio (lama)', dir: path.join(home, '.cache', 'lm-studio', 'models'), how: 'hapus model di LM Studio' },
    { name: 'Hugging Face', dir: env.HF_HOME ? path.join(env.HF_HOME, 'hub') : path.join(home, '.cache', 'huggingface'), how: 'hf cache delete' },
    { name: 'Android system images', dir: path.join(androidSdk, 'system-images'), how: 'sdkmanager --uninstall' },
    { name: 'Android emulator (AVD)', dir: path.join(home, '.android', 'avd'), how: 'hapus AVD di Android Studio' },
    { name: 'Gradle wrapper', dir: path.join(home, '.gradle', 'wrapper', 'dists'), how: 'hapus versi Gradle lama' },
    { name: 'Maven', dir: path.join(home, '.m2', 'repository'), how: 'mvn dependency:purge-local-repository' },
    { name: 'NuGet packages', dir: path.join(home, '.nuget', 'packages'), how: 'dotnet nuget locals all --clear' },
    { name: 'Dart/Flutter pub', dir: ctx.osId === 'windows' ? path.join(local, 'Pub', 'Cache') : path.join(home, '.pub-cache'), how: 'dart pub cache clean' },
    { name: 'Rust toolchains', dir: path.join(home, '.rustup', 'toolchains'), how: 'rustup toolchain uninstall <ver>' },
  ];
  if (ctx.osId === 'macos') {
    items.push(
      { name: 'Xcode iOS DeviceSupport', dir: path.join(home, 'Library', 'Developer', 'Xcode', 'iOS DeviceSupport'), how: 'hapus versi iOS lama' },
      { name: 'iOS Simulator devices', dir: path.join(home, 'Library', 'Developer', 'CoreSimulator', 'Devices'), how: 'xcrun simctl delete unavailable' }
    );
  }
  return items;
}

export function createProjectReportRules() {
  return [
    {
      id: 'report:project-build-artifacts',
      category: 'report-only',
      label: 'Build Artifacts Proyek (node_modules / .next / dist / target)',
      description: 'Laporan informatif folder build besar di workspace (TIDAK PERNAH dihapus otomatis).',
      os: ['macos', 'linux', 'windows'],
      tier: 3,
      defaultEnabled: false,
      neverTouch: 'Seluruh kode & dependensi proyek (hanya laporan --scan)',
      scan(ctx) {
        const defaultRoots = ['project', 'projects', 'dev', 'work', 'workspace', 'code']
          .map((name) => path.join(ctx.paths.home, name));
        const roots = [...new Set([...defaultRoots, ...(ctx.extraScanDirs || [])])].filter((d) => fs.existsSync(d));
        if (roots.length === 0) return { available: false, bytes: 0, files: 0 };

        const hits = [];
        for (const root of roots) {
          hits.push(...findLargeBuildArtifacts(root, 4));
        }
        hits.sort((a, b) => b.bytes - a.bytes);
        const totalBytes = hits.reduce((s, h) => s + h.bytes, 0);
        const totalFiles = hits.reduce((s, h) => s + h.files, 0);
        const topPreview = hits
          .slice(0, 3)
          .map((h) => `${path.relative(ctx.paths.home, h.path)} (${formatBytes(h.bytes)})`)
          .join(', ');

        return {
          available: hits.length > 0,
          bytes: totalBytes,
          files: totalFiles,
          detail: hits.length > 0 ? `${hits.length} folder >=50MB · top: ${topPreview}` : 'tidak ada folder >=50MB',
        };
      },
    },
    {
      id: 'report:ai-models-and-sdks',
      category: 'report-only',
      label: 'Model AI Lokal & SDK Besar (Ollama, LM Studio, Hugging Face, Android, Xcode, Gradle, Maven, NuGet, Flutter, Rust)',
      description: 'Laporan ukuran model AI lokal, image emulator, & paket SDK (TIDAK PERNAH dihapus otomatis; hapus lewat perintah tool-nya).',
      os: ['macos', 'linux', 'windows'],
      tier: 3,
      defaultEnabled: false,
      neverTouch: 'Seluruh model, image emulator, & paket SDK (hanya laporan --scan)',
      scan(ctx) {
        const hits = [];
        for (const item of resolveHeavyAssetDirs(ctx)) {
          if (!item.dir || !fs.existsSync(item.dir) || isSymlink(item.dir)) continue;
          const st = dirStats(item.dir);
          if (st.bytes > 0) hits.push({ ...item, bytes: st.bytes, files: st.files });
        }
        hits.sort((a, b) => b.bytes - a.bytes);
        return {
          available: hits.length > 0,
          bytes: hits.reduce((sum, h) => sum + h.bytes, 0),
          files: hits.reduce((sum, h) => sum + h.files, 0),
          detail: hits.length > 0
            ? hits.slice(0, 4).map((h) => `${h.name} ${formatBytes(h.bytes)} (${h.how})`).join(' · ')
            : 'tidak ada model/SDK besar terdeteksi',
        };
      },
    },
  ];
}
