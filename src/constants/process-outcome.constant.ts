import { deepFreeze } from '../deep-freeze';

/**
 * How a group process ended. They differ because they are treated differently:
 * failed tests are code, being taken down by time is a hanging test, by memory a heavy
 * spec, by a signal an external stop.
 */
export const PROCESS_OUTCOME = {
  exited: 'exited',
  aborted: 'aborted',
  timeout: 'timeout',
  memory: 'memory',
} as const;

deepFreeze(PROCESS_OUTCOME);
