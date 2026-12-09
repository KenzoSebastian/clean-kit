import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ensureDir } from '../core/config.mjs';

function ensureUnixShellPath(binDir) {
  const home = os.homedir();
  const currentPath = (process.env.PATH || '').split(':');
  if (currentPath.includes(binDir)) return { updatedRc: null };

  const shell = path.basename(process.env.SHELL || '');
  const rcCandidates = [];
  if (shell === 'zsh' || fs.existsSync(path.join(home, '.zshrc'))) {
    rcCandidates.push(path.join(home, '.zshrc'));
  }
  if (shell === 'bash' || process.platform === 'linux') {
    rcCandidates.push(path.join(home, '.bashrc'));
  }
  if (rcCandidates.length === 0) rcCandidates.push(path.join(home, '.profile'));

  const rcPath = rcCandidates[0];
  const existing = fs.existsSync(rcPath) ? fs.readFileSync(rcPath, 'utf8') : '';
  if (existing.includes('# >>> clean-kit >>>') || existing.includes('.local/bin')) {
    return { updatedRc: null };
  }
  const block = `\n# >>> clean-kit >>>\nexport PATH="$HOME/.local/bin:$PATH"\n# <<< clean-kit <<<\n`;
  fs.writeFileSync(rcPath, `${existing.trimEnd()}\n${block}`, 'utf8');
  return { updatedRc: rcPath };
}

export function installGlobalCommand(kitRoot, { osId, binDir } = {}) {
  const targetBinDir = binDir || path.join(os.homedir(), '.local', 'bin');
  ensureDir(targetBinDir);
  const cliEntry = path.join(kitRoot, 'bin', 'cli.mjs');

  if (osId === 'windows' || process.platform === 'win32') {
    const cmdPath = path.join(targetBinDir, 'clean-kit.cmd');
    const cmdBody = `@echo off\r\nwhere node >nul 2>nul\r\nif %ERRORLEVEL%==0 (\r\n  node "${cliEntry}" %*\r\n) else (\r\n  bun "${cliEntry}" %*\r\n)\r\n`;
    fs.writeFileSync(cmdPath, cmdBody, 'utf8');

    const res = spawnSync(
      'powershell',
      ['-NoProfile', '-Command', '[Environment]::GetEnvironmentVariable("Path", "User")'],
      { encoding: 'utf8' }
    );
    const curPath = (res.stdout || '').trim();
    let updatedPath = false;
    if (!curPath.toLowerCase().includes(targetBinDir.toLowerCase())) {
      const next = curPath ? `${curPath};${targetBinDir}` : targetBinDir;
      const setRes = spawnSync(
        'powershell',
        ['-NoProfile', '-Command', `[Environment]::SetEnvironmentVariable("Path", "${next.replaceAll('"', '\\"')}", "User")`],
        { encoding: 'utf8' }
      );
      updatedPath = setRes.status === 0;
    }
    return { binPath: cmdPath, updatedRc: updatedPath ? 'Windows User PATH' : null };
  }

  const wrapperPath = path.join(targetBinDir, 'clean-kit');
  const wrapperBody = `#!/bin/sh
CLI="${cliEntry}"
if command -v node >/dev/null 2>&1; then
  exec node "$CLI" "$@"
elif [ -x "/opt/homebrew/bin/node" ]; then
  exec /opt/homebrew/bin/node "$CLI" "$@"
elif [ -x "/usr/local/bin/node" ]; then
  exec /usr/local/bin/node "$CLI" "$@"
elif command -v bun >/dev/null 2>&1; then
  exec bun "$CLI" "$@"
elif [ -x "$HOME/.bun/bin/bun" ]; then
  exec "$HOME/.bun/bin/bun" "$CLI" "$@"
else
  echo "Error: node atau bun diperlukan untuk menjalankan clean-kit." >&2
  exit 1
fi
`;
  fs.writeFileSync(wrapperPath, wrapperBody, 'utf8');
  fs.chmodSync(wrapperPath, 0o755);

  const { updatedRc } = ensureUnixShellPath(targetBinDir);
  return { binPath: wrapperPath, updatedRc };
}

/**
 * On macOS, overrides system `osxkeychain` with `gh auth git-credential` when logged in
 * so nightly auto-pull daemons do not trigger macOS Keychain password pop-ups.
 */
export function ensureMacosGhCredentialHelper({ platform = process.platform, exec = spawnSync } = {}) {
  if (platform !== 'darwin') return { updated: false, reason: 'not_macos' };

  const ghStatus = exec('gh', ['auth', 'status'], { encoding: 'utf8', stdio: 'ignore' });
  if (ghStatus.status !== 0) return { updated: false, reason: 'gh_not_logged_in' };

  const ghHelpers = exec('git', ['config', '--global', '--get-all', 'credential.https://github.com.helper'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const ghConfigured = (ghHelpers.stdout || '').includes('gh auth git-credential');

  const defaultHelpers = exec('git', ['config', '--global', '--get-all', 'credential.helper'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const hasReset = (defaultHelpers.stdout || '').split(/\r?\n/).some((line) => line === '');

  if (ghConfigured && hasReset) {
    return { updated: false, reason: 'already_configured' };
  }

  if (!hasReset) {
    exec('git', ['config', '--global', '--add', 'credential.helper', ''], { stdio: 'ignore' });
  }
  const setupRes = exec('gh', ['auth', 'setup-git'], { stdio: 'ignore' });
  return { updated: setupRes.status === 0, reason: setupRes.status === 0 ? 'configured' : 'setup_failed' };
}
