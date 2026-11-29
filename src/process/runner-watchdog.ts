import { ProcessWatchdog } from './process-watchdog';

/** The watchdog of the runner process groups, one per process (`spawnProcess` tells it about each group). */
export const RUNNER_WATCHDOG = new ProcessWatchdog();
