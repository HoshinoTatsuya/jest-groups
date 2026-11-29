import { assertSignalablePid } from './assert-signalable-pid';

/**
 * Whether the group `pgid` has at least one process. `kill(-pgid, 0)` sends no signal,
 * it only checks: ESRCH means no group, EPERM means there is one but foreign (also "alive").
 */
export const isProcessGroupAlive = (pgid: number): boolean => {
  assertSignalablePid(pgid);
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};
