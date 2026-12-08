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
          hits.push(...findLargeBuildArtifacts(root, 2));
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
  ];
}
