import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const WINDOWS_TASK_NAME = 'CleanKitDailyHousekeeper';
export const WINDOWS_LAUNCHER_NAME = 'clean-kit-silent.vbs';

/** Launcher lives in the state dir, outside the Git-backed app clone, so auto-pull never sees it. */
export function windowsLauncherPath(homeDir = os.homedir()) {
  return path.join(homeDir, '.clean-kit', WINDOWS_LAUNCHER_NAME);
}

function escapeXml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/**
 * Account the task belongs to, as `DOMAIN\\user`.
 *
 * A logon trigger without a `UserId` fires for *any* user, which Task Scheduler
 * only lets an Administrator register ("Access is denied" otherwise). Pinning the
 * trigger and the principal to the current user keeps `--setup` working from a
 * normal, non-elevated terminal.
 */
export function currentWindowsUserId(env = process.env) {
  const user = env.USERNAME || os.userInfo().username;
  const domain = env.USERDOMAIN;
  return domain ? `${domain}\\${user}` : user;
}

/**
 * VBScript that runs the cleaner with a hidden window.
 *
 * WHY: node.exe is a console program, and the task runs with an interactive
 * token, so starting node directly flashes a console window at midnight and at
 * every logon. wscript.exe has no console, and `Run ..., 0` hides node's too.
 *
 * `Run(..., True)` waits for node and `WScript.Quit` forwards its exit code, so
 * Task Scheduler's "Last Result" still reflects the real run and the task's
 * `IgnoreNew` policy still prevents overlapping runs.
 */
export function buildWindowsSilentVbs({ runtimePath, cliEntry }) {
  // VBScript escapes a quote inside a string literal by doubling it.
  const q = (s) => `""${String(s).replaceAll('"', '""')}""`;
  return [
    'Set sh = CreateObject("WScript.Shell")',
    `WScript.Quit sh.Run("${q(runtimePath)} ${q(cliEntry)} --clean --once", 0, True)`,
    '',
  ].join('\r\n');
}

export function buildWindowsTaskXml({ launcherPath, hour = 0, minute = 0, userId = currentWindowsUserId() }) {
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>clean-kit daily storage housekeeper (midnight + catch-up on boot/wake)</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>2026-01-01T${pad(hour)}:${pad(minute)}:00</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByDay>
        <DaysInterval>1</DaysInterval>
      </ScheduleByDay>
    </CalendarTrigger>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${escapeXml(userId)}</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${escapeXml(userId)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <Hidden>true</Hidden>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>wscript.exe</Command>
      <Arguments>//B //Nologo "${escapeXml(launcherPath)}"</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

export function installWindowsSchedule({ runtimePath, cliEntry, homeDir = os.homedir(), hour = 0, minute = 0 }) {
  const launcherPath = windowsLauncherPath(homeDir);
  fs.mkdirSync(path.dirname(launcherPath), { recursive: true });
  // UTF-16LE + BOM: wscript reads BOM-less files as ANSI, which would garble a
  // non-ASCII user name in the paths.
  fs.writeFileSync(launcherPath, `﻿${buildWindowsSilentVbs({ runtimePath, cliEntry })}`, 'utf16le');
  const xml = buildWindowsTaskXml({ launcherPath, hour, minute });
  const tmpXml = path.join(os.tmpdir(), `clean-kit-task-${process.pid}.xml`);
  // schtasks only reads the file as UTF-16 when it starts with a BOM. Node's
  // 'utf16le' encoding writes none, so without it schtasks parses the bytes as
  // ANSI and fails with "The task XML is malformed ... one root element".
  fs.writeFileSync(tmpXml, `\uFEFF${xml}`, 'utf16le');
  try {
    const res = spawnSync('schtasks', ['/Create', '/TN', WINDOWS_TASK_NAME, '/XML', tmpXml, '/F'], { encoding: 'utf8' });
    return {
      osId: 'windows',
      serviceFile: `Task Scheduler: ${WINDOWS_TASK_NAME}`,
      ok: res.status === 0,
      status: res.status === 0 ? 'aktif' : `gagal: ${(res.stderr || res.stdout || res.error?.message || '').replace(/\s+/g, ' ').trim()}`,
    };
  } finally {
    try { fs.unlinkSync(tmpXml); } catch {}
  }
}

export function uninstallWindowsSchedule({ homeDir = os.homedir() } = {}) {
  spawnSync('schtasks', ['/Delete', '/TN', WINDOWS_TASK_NAME, '/F'], { stdio: 'ignore' });
  try { fs.unlinkSync(windowsLauncherPath(homeDir)); } catch {}
  return { removed: true, serviceFile: `Task Scheduler: ${WINDOWS_TASK_NAME}` };
}
