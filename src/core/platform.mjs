import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SUPPORTED_OS = [
  { id: 'macos', label: 'macOS (LaunchAgent)', nodePlatform: 'darwin' },
  { id: 'linux', label: 'Linux / WSL (systemd user timer)', nodePlatform: 'linux' },
  { id: 'windows', label: 'Windows (Task Scheduler)', nodePlatform: 'win32' },
];

export function detectOsId(platform = process.platform) {
  if (platform === 'darwin') return 'macos';
  if (platform === 'win32') return 'windows';
  if (platform === 'linux') return 'linux';
  return 'linux';
}

export function isWsl() {
  if (process.platform !== 'linux') return false;
  try {
    const version = fs.readFileSync('/proc/version', 'utf8').toLowerCase();
    return version.includes('microsoft') || version.includes('wsl');
  } catch {
    return false;
  }
}

export function normalizeOsId(input) {
  if (!input) return null;
  const v = String(input).trim().toLowerCase();
  if (v === 'mac' || v === 'macos' || v === 'darwin') return 'macos';
  if (v === 'linux' || v === 'wsl') return 'linux';
  if (v === 'win' || v === 'win32' || v === 'windows') return 'windows';
  return null;
}

export function getOsLabel(osId) {
  const found = SUPPORTED_OS.find((item) => item.id === osId);
  if (!found) return osId;
  if (osId === 'linux' && isWsl()) return 'Linux (WSL)';
  return found.label;
}

/**
 * Resolves canonical OS directories cleanly without hardcoding machine paths.
 */
export function getOsPaths(osId = detectOsId(), env = process.env, homeDir = os.homedir()) {
  const tmpDir = os.tmpdir();

  if (osId === 'macos') {
    return {
      osId,
      home: homeDir,
      tmp: tmpDir,
      caches: path.join(homeDir, 'Library', 'Caches'),
      appSupport: path.join(homeDir, 'Library', 'Application Support'),
      containers: path.join(homeDir, 'Library', 'Containers'),
      groupContainers: path.join(homeDir, 'Library', 'Group Containers'),
      localAppData: path.join(homeDir, 'Library', 'Application Support'),
      roamingAppData: path.join(homeDir, 'Library', 'Application Support'),
      stateDir: path.join(homeDir, '.clean-kit'),
      binDir: path.join(homeDir, '.local', 'bin'),
    };
  }

  if (osId === 'windows') {
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    const roamingAppData = env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
    return {
      osId,
      home: homeDir,
      tmp: env.TEMP || env.TMP || tmpDir,
      caches: path.join(localAppData, 'Temp'),
      appSupport: roamingAppData,
      containers: localAppData,
      groupContainers: localAppData,
      localAppData,
      roamingAppData,
      stateDir: path.join(homeDir, '.clean-kit'),
      binDir: path.join(homeDir, '.local', 'bin'),
    };
  }

  const xdgCache = env.XDG_CACHE_HOME || path.join(homeDir, '.cache');
  const xdgConfig = env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
  const xdgData = env.XDG_DATA_HOME || path.join(homeDir, '.local', 'share');
  return {
    osId: 'linux',
    home: homeDir,
    tmp: tmpDir,
    caches: xdgCache,
    appSupport: xdgConfig,
    containers: xdgData,
    groupContainers: xdgData,
    localAppData: xdgData,
    roamingAppData: xdgConfig,
    stateDir: path.join(homeDir, '.clean-kit'),
    binDir: path.join(homeDir, '.local', 'bin'),
  };
}
