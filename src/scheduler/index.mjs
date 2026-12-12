import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { installLinuxSchedule, uninstallLinuxSchedule } from './linux.mjs';
import { installMacosSchedule, uninstallMacosSchedule } from './macos.mjs';
import { installWindowsSchedule, uninstallWindowsSchedule } from './windows.mjs';

function resolveNodeExecutable(osId) {
  if (osId !== 'windows') {
    for (const candidate of ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  const cmd = osId === 'windows' ? 'where' : 'which';
  const res = spawnSync(cmd, ['node'], { encoding: 'utf8' });
  if (res.status === 0 && res.stdout.trim()) {
    return res.stdout.trim().split(/\r?\n/)[0];
  }
  return process.execPath;
}

export function installSchedule({ osId, cliEntry, logPath, homeDir, hour = 0, minute = 0 }) {
  const runtimePath = resolveNodeExecutable(osId);
  if (osId === 'macos') {
    return installMacosSchedule({ runtimePath, cliEntry, logPath, homeDir, hour, minute });
  }
  if (osId === 'linux') {
    return installLinuxSchedule({ runtimePath, cliEntry, homeDir, hour, minute });
  }
  if (osId === 'windows') {
    return installWindowsSchedule({ runtimePath, cliEntry, homeDir, hour, minute });
  }
  return { osId, serviceFile: '', status: 'tidak didukung' };
}

export function uninstallSchedule({ osId, homeDir }) {
  if (osId === 'macos') return uninstallMacosSchedule({ homeDir });
  if (osId === 'linux') return uninstallLinuxSchedule({ homeDir });
  if (osId === 'windows') return uninstallWindowsSchedule({ homeDir });
  return { removed: false, serviceFile: '' };
}
