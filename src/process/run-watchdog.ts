import type { Readable } from 'node:stream';

import { isProcessGroupAlive } from './is-process-group-alive';
import { isSignalablePid } from './is-signalable-pid';
import { signalGroupQuietly } from './signal-group-quietly';

/**
 * The body of the watchdog process (`watchdog-main`). From `input` (stdin, the runner pipe) come the lines
 * `+ <pgid> <graceMs>` (a group started) and `- <pgid>` (a group taken down). The end of `input` means the runner
 * is gone: normally (then there are no groups in the list) or killed by SIGKILL, which cannot be caught. In
 * the second case the jest groups would live on, with workers, on a machine the runner promised not to
 * overload; the watchdog takes down each one in the same order as the runner: SIGTERM, after `graceMs`
 * SIGKILL, and exits.
 *
 * The pid is checked by the same rule as everywhere (`isSignalablePid`): a line with 0, ±1 or a non-integer
 * is skipped instead of turning into `kill(-1)`. The `done` promise: the watchdog finished.
 */
export const runWatchdog = (input: Readable, pollMs = 100): Promise<void> =>
  new Promise((resolve) => {
    const groups = new Map<number, number>();
    let buffered = '';
    let reaping = false;
    const reap = async (): Promise<void> => {
      if (reaping) {
        return;
      }
      reaping = true;
      const alive = [...groups].filter(([pgid]) => isProcessGroupAlive(pgid));
      for (const [pgid] of alive) {
        signalGroupQuietly(pgid, 'SIGTERM');
      }
      const until = Date.now() + Math.max(0, ...alive.map(([, grace]) => grace));
      while (alive.some(([pgid]) => isProcessGroupAlive(pgid)) && Date.now() < until) {
        await new Promise((wake) => setTimeout(wake, pollMs));
      }
      for (const [pgid] of alive) {
        if (isProcessGroupAlive(pgid)) {
          signalGroupQuietly(pgid, 'SIGKILL');
        }
      }
      resolve();
    };
    input.setEncoding('utf8');
    input.on('data', (chunk: string) => {
      buffered += chunk;
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) {
        const [op, pidText, graceText] = line.trim().split(/\s+/);
        const pgid = Number(pidText);
        // A group is a strictly positive pgid > 1: a negative number would turn the "group"
        // into a single process with this number (kill(-(-n)) = kill(n)).
        if (!isSignalablePid(pgid) || pgid <= 1) {
          continue;
        }
        if (op === '+') {
          const grace = Number(graceText);
          groups.set(pgid, Number.isSafeInteger(grace) && grace >= 0 ? grace : 10_000);
        } else if (op === '-') {
          groups.delete(pgid);
        }
      }
    });
    input.on('end', () => void reap());
    input.on('close', () => void reap());
    input.on('error', () => void reap());
  });
