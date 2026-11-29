import { isSignalablePid } from './is-signalable-pid';

/** A refusal BEFORE `process.kill`/`taskkill` (see `isSignalablePid`): the check is at the call, not at the pid source. */
export const assertSignalablePid = (pid: number): void => {
  if (!isSignalablePid(pid)) {
    throw new RangeError(
      `pid ${String(pid)} does not address a single process or group: the signal was not sent`,
    );
  }
};
