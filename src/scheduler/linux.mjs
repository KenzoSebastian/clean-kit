import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ensureDir } from '../core/config.mjs';

function pad(n) {
  return String(n).padStart(2, '0');
}

export function buildSystemdUnits({ runtimePath, cliEntry, hour = 0, minute = 0 }) {
  const service = `[Unit]
Description=clean-kit daily storage housekeeper

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'if command -v node >/dev/null 2>&1; then exec node "$1" --clean --once; elif [ -x "$2" ]; then exec "$2" "$1" --clean --once; elif command -v bun >/dev/null 2>&1; then exec bun "$1" --clean --once; else echo "node/bun not found" >&2; exit 1; fi' clean-kit "${cliEntry}" "${runtimePath}"
`;
  const timer = `[Unit]
Description=Run clean-kit daily at ${pad(hour)}:${pad(minute)} (with Persistent catch-up on wake/boot)

[Timer]
OnCalendar=*-*-* ${pad(hour)}:${pad(minute)}:00
Persistent=true
Unit=clean-kit.service

[Install]
WantedBy=timers.target
`;
  return { service, timer };
}

export function installLinuxSchedule({ runtimePath, cliEntry, homeDir, hour = 0, minute = 0 }) {
  const unitDir = path.join(homeDir, '.config', 'systemd', 'user');
  ensureDir(unitDir);
  const servicePath = path.join(unitDir, 'clean-kit.service');
  const timerPath = path.join(unitDir, 'clean-kit.timer');
  const { service, timer } = buildSystemdUnits({ runtimePath, cliEntry, hour, minute });

  fs.writeFileSync(servicePath, service, 'utf8');
  fs.writeFileSync(timerPath, timer, 'utf8');

  spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
  const res = spawnSync('systemctl', ['--user', 'enable', '--now', 'clean-kit.timer'], { encoding: 'utf8' });
  return {
    osId: 'linux',
    serviceFile: timerPath,
    status: res.status === 0 ? 'aktif' : 'tertulis (aktifkan manual via systemctl --user jika headless/WSL)',
  };
}

export function uninstallLinuxSchedule({ homeDir }) {
  const unitDir = path.join(homeDir, '.config', 'systemd', 'user');
  const servicePath = path.join(unitDir, 'clean-kit.service');
  const timerPath = path.join(unitDir, 'clean-kit.timer');
  spawnSync('systemctl', ['--user', 'disable', '--now', 'clean-kit.timer'], { stdio: 'ignore' });
  if (fs.existsSync(timerPath)) fs.unlinkSync(timerPath);
  if (fs.existsSync(servicePath)) fs.unlinkSync(servicePath);
  spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
  return { removed: true, serviceFile: timerPath };
}
