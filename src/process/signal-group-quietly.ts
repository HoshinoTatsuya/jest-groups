import { signalProcessGroup } from './signal-process-group';

/**
 * A signal to a group during CLEANUP (an exit of the direct child, a ceiling, a runner exit, the watchdog): EPERM is not
 * an error but "there is nobody to deliver to any more". macOS answers EPERM to `kill(-pgid)` when only
 * zombies are left in the group: jest behind a shell wrapper was killed, but has not been reaped yet. A thrown exception in
 * the exit handler brought the runner down with code 1 instead of 143 ("interrupted by a signal"), and the watchdog in the middle of
 * cleaning up the other groups. Other errors are rethrown; the pid protection (0, ±1) is as before.
 */
export const signalGroupQuietly = (pgid: number, signal: NodeJS.Signals): void => {
  try {
    signalProcessGroup(pgid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') {
      throw error;
    }
  }
};
