import { deepFreeze } from '../deep-freeze';

/**
 * The runner exit codes. They differ because they are treated differently: failed
 * tests are code, a runner failure (an empty selection, jest did not write a report,
 * a file executed twice, a wrong setting) is configuration, an interruption is
 * neither (CI cancelled the job, a pod got SIGTERM, a terminal was closed: SIGHUP).
 */
export const EXIT_CODE = {
  testsFailed: 1,
  runner: 2,
  /** 128 + the signal number, as in a shell. */
  sighup: 129,
  sigint: 130,
  sigterm: 143,
} as const;

export type ExitCode = (typeof EXIT_CODE)[keyof typeof EXIT_CODE];

deepFreeze(EXIT_CODE);
