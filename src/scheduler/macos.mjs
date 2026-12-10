import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { ensureDir } from '../core/config.mjs';

export const MACOS_LABEL = 'com.clean-kit.housekeeper';

function escapeXml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/**
 * WHY `runtimePath` is passed as `$2`: launchd starts jobs with a bare PATH, so a
 * Node installed through nvm / fnm / volta / asdf is invisible to `command -v node`.
 * The absolute runtime resolved during setup is the fallback that keeps the nightly
 * job working on those machines (same contract as the systemd unit on Linux).
 */
export function buildLaunchAgentPlist({ runtimePath = '', cliEntry, logPath, homeDir, hour = 0, minute = 0, catchUpIntervalSeconds = 1800 }) {
  const pathEnv = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
    path.join(homeDir, '.bun', 'bin'),
    path.join(homeDir, '.local', 'bin'),
  ].join(':');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${MACOS_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>if command -v node &gt;/dev/null 2&gt;&amp;1; then exec node "$1" --clean --once; elif [ -n "$2" ] &amp;&amp; [ -x "$2" ]; then exec "$2" "$1" --clean --once; elif command -v bun &gt;/dev/null 2&gt;&amp;1; then exec bun "$1" --clean --once; else echo "node/bun not found" &gt;&amp;2; exit 1; fi</string>
    <string>clean-kit</string>
    <string>${escapeXml(cliEntry)}</string>
    <string>${escapeXml(runtimePath)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${escapeXml(pathEnv)}</string>
    <key>HOME</key>
    <string>${escapeXml(homeDir)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>${hour}</integer>
    <key>Minute</key>
    <integer>${minute}</integer>
  </dict>
  <key>StartInterval</key>
  <integer>${catchUpIntervalSeconds}</integer>
  <key>StandardOutPath</key>
  <string>${escapeXml(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(logPath)}</string>
</dict>
</plist>
`;
}

export function installMacosSchedule({ runtimePath = '', cliEntry, logPath, homeDir, hour = 0, minute = 0 }) {
  const launchAgentsDir = path.join(homeDir, 'Library', 'LaunchAgents');
  ensureDir(launchAgentsDir);
  const plistPath = path.join(launchAgentsDir, `${MACOS_LABEL}.plist`);
  const plist = buildLaunchAgentPlist({ runtimePath, cliEntry, logPath, homeDir, hour, minute });
  fs.writeFileSync(plistPath, plist, 'utf8');

  const uid = typeof process.getuid === 'function' ? process.getuid() : '';
  const domain = `gui/${uid}`;

  spawnSync('launchctl', ['bootout', domain, plistPath], { stdio: 'ignore' });
  const bootRes = spawnSync('launchctl', ['bootstrap', domain, plistPath], { encoding: 'utf8' });
  if (bootRes.status !== 0) {
    spawnSync('launchctl', ['unload', plistPath], { stdio: 'ignore' });
    execFileSync('launchctl', ['load', '-w', plistPath], { stdio: 'pipe' });
  }
  return { osId: 'macos', serviceFile: plistPath, status: 'aktif' };
}

export function uninstallMacosSchedule({ homeDir, label = MACOS_LABEL }) {
  const plistPath = path.join(homeDir, 'Library', 'LaunchAgents', `${label}.plist`);
  const uid = typeof process.getuid === 'function' ? process.getuid() : '';
  const domain = `gui/${uid}`;
  spawnSync('launchctl', ['bootout', `${domain}/${label}`], { stdio: 'ignore' });
  spawnSync('launchctl', ['bootout', domain, plistPath], { stdio: 'ignore' });
  if (fs.existsSync(plistPath)) fs.unlinkSync(plistPath);
  return { removed: true, serviceFile: plistPath };
}
