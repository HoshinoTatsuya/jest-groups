import { spawn } from 'node:child_process';

import { GROUP_DEFAULTS } from '../constants/group-defaults.constant';
import { PROCESS_OUTCOME } from '../constants/process-outcome.constant';
import type { ProcessOutcome } from '../types/process-outcome.type';
import type { ProcessRunner } from '../types/process-runner.type';
import { buildSpawnCommand } from './build-spawn-command';
import { isProcessGroupAlive } from './is-process-group-alive';
import { LIVE_PROCESS_GROUPS } from './live-process-groups';
import { readGroupRss } from './read-group-rss';
import { RUNNER_WATCHDOG } from './runner-watchdog';
import { signalGroupQuietly } from './signal-group-quietly';

/**
 * A real process start: its own process group (`detached`), and everything the
 * runner does with a start is done with the WHOLE group: the wrapper, jest,
 * the workers.
 *
 * - A cancellation, a time ceiling, a memory ceiling: SIGTERM to the group, after
 *   `killGraceMs` SIGKILL. Previously only the direct child got the signal, and
 *   jest behind a shell wrapper without exec played on as an orphan.
 * - An exit of the direct child is not the end: if processes are left in the group (the wrapper
 *   exited, jest did not; a test left a server), they are taken down in the same order, and
 *   the result is marked `leftovers`.
 * - The selection (`capture`): after the group exits the pipe is waited for no longer than
 *   PIPE_DRAIN_MS. Previously the runner waited for the pipe 'close', and it was held by a process
 *   that escaped the group: forever, if that one hung.
 * - stdin is /dev/null: a process of a separate group reading the terminal would be
 *   stopped by SIGTTIN and would hang.
 *
 * On Windows there are no POSIX groups: the process is in the same console, taking down is by tree
 * (`taskkill /T /F`), leftovers after the exit are not looked for, memory is not measured.
 */
export const spawnProcess: ProcessRunner = (executable, args, mode, options = {}) =>
  new Promise((resolvePromise, reject) => {
    const windows = process.platform === 'win32';
    const plan = buildSpawnCommand(executable, args);
    const child = spawn(plan.command, [...plan.args], {
      stdio: ['ignore', mode === 'capture' ? 'pipe' : 'inherit', 'inherit'],
      detached: !windows,
      windowsVerbatimArguments: plan.verbatim,
      env: options.env === undefined ? process.env : { ...process.env, ...options.env },
    });
    const pid = child.pid;
    const graceMs = options.killGraceMs ?? GROUP_DEFAULTS.KILL_GRACE_S * 1000;
    const timers: NodeJS.Timeout[] = [];
    const later = (ms: number, action: () => void): void => {
      const timer = setTimeout(action, ms);
      timer.unref();
      timers.push(timer);
    };
    let outcome: ProcessOutcome = PROCESS_OUTCOME.exited;
    let stopping = false;
    let peak: number | null = null;
    const chunks: Buffer[] = [];
    let piped = mode !== 'capture';
    child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk));
    const pipeClosed = new Promise<void>((resolve) => {
      if (child.stdout === null) {
        resolve();
      } else {
        child.stdout.once('close', () => {
          piped = true;
          resolve();
        });
      }
    });

    const signalGroup = (signal: NodeJS.Signals): void => {
      if (pid !== undefined) {
        signalGroupQuietly(pid, signal);
      }
    };
    const stop = (why: ProcessOutcome, signal: NodeJS.Signals): void => {
      if (stopping) {
        return;
      }
      stopping = true;
      outcome = why;
      signalGroup(signal);
      later(graceMs, () => signalGroup('SIGKILL'));
    };
    const onAbort = (): void => {
      const reason = options.signal?.reason;
      stop(PROCESS_OUTCOME.aborted, typeof reason === 'string' ? (reason as NodeJS.Signals) : 'SIGTERM');
    };

    if (pid !== undefined) {
      LIVE_PROCESS_GROUPS.add(pid);
      if (!windows) {
        // A runner killed by SIGKILL will not take the group down: the watchdog will.
        RUNNER_WATCHDOG.watch(pid, graceMs);
      }
    }
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) {
      onAbort();
    }
    if (options.timeoutMs !== undefined) {
      later(options.timeoutMs, () => stop(PROCESS_OUTCOME.timeout, 'SIGTERM'));
    }
    if (options.stallAfterMs !== undefined && options.onStall !== undefined) {
      const onStall = options.onStall;
      const after = options.stallAfterMs;
      later(after, () => onStall(after));
    }
    let sampler: NodeJS.Timeout | undefined;
    if (options.maxRssBytes !== undefined && pid !== undefined && !windows) {
      const ceiling = options.maxRssBytes;
      sampler = setInterval(() => {
        const rss = readGroupRss(pid);
        if (rss === null) {
          return;
        }
        peak = Math.max(peak ?? 0, rss);
        if (rss > ceiling) {
          stop(PROCESS_OUTCOME.memory, 'SIGTERM');
        }
      }, GROUP_DEFAULTS.RSS_POLL_MS);
      sampler.unref();
    }

    const settle = (): void => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      if (sampler !== undefined) {
        clearInterval(sampler);
      }
      options.signal?.removeEventListener('abort', onAbort);
      if (pid !== undefined) {
        LIVE_PROCESS_GROUPS.delete(pid);
        RUNNER_WATCHDOG.unwatch(pid);
      }
    };
    const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
    /** Wait until no processes are left in the group, no longer than `ms`. */
    const drained = async (ms: number): Promise<boolean> => {
      for (let waited = 0; waited < ms; waited += 50) {
        if (pid === undefined || !isProcessGroupAlive(pid)) {
          return true;
        }
        await pause(50);
      }
      return pid === undefined || !isProcessGroupAlive(pid);
    };

    child.once('error', (error) => {
      settle();
      reject(error);
    });
    child.once('exit', (status) => {
      void (async () => {
        let leftovers = false;
        if (!windows && pid !== undefined && isProcessGroupAlive(pid)) {
          // The direct child exited, but the group is alive: a wrapper without exec, an escaped
          // worker, a server from a test. They are taken down in the same order as by a signal.
          if (!stopping) {
            leftovers = true;
            signalGroup('SIGTERM');
          }
          if (!(await drained(graceMs))) {
            signalGroup('SIGKILL');
            await drained(GROUP_DEFAULTS.PIPE_DRAIN_MS);
          }
        }
        settle();
        if (!piped) {
          await Promise.race([pipeClosed, pause(GROUP_DEFAULTS.PIPE_DRAIN_MS)]);
          child.stdout?.destroy();
        }
        resolvePromise({
          status,
          stdout: Buffer.concat(chunks).toString('utf8'),
          outcome,
          peakRssBytes: peak,
          leftovers,
        });
      })();
    });
  });
