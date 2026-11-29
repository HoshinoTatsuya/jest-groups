import { spawnSync } from 'node:child_process';

import { assertSignalablePid } from './assert-signalable-pid';

/**
 * A signal to the WHOLE process group headed by `pid`: the wrapper, jest and its
 * workers. Previously only the direct child got the signal, and jest behind a wrapper
 * without exec (`-- ./scripts/jest.sh`, `sh -c '…; …'`, a package manager) played on
 * as an orphan, with workers, on a machine the runner promised not to overload.
 *
 * Windows does not know POSIX process groups: the tree is taken down by `taskkill /T /F`
 * (there is no soft signal there: a console Ctrl-C cannot be delivered to a foreign tree).
 * An answer "the process is already gone" is not an error: there is nothing to take down. pid 0, ±1 and non-integers
 * are refused without a signal (`kill(-1)` means all user processes).
 */
export const signalProcessGroup = (
  pid: number,
  signal: NodeJS.Signals,
  platform: NodeJS.Platform = process.platform,
  run: typeof spawnSync = spawnSync,
): void => {
  assertSignalablePid(pid);
  if (platform === 'win32') {
    run('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
      throw error;
    }
  }
};
