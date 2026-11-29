import type { ExitCode } from './constants/exit-code.constant';
import { EXIT_CODE } from './constants/exit-code.constant';

/** The interruption exit code: 128 + the signal number, as in a shell. */
export const signalExitCode = (reason: unknown): ExitCode =>
  reason === 'SIGINT' ? EXIT_CODE.sigint : reason === 'SIGHUP' ? EXIT_CODE.sighup : EXIT_CODE.sigterm;
