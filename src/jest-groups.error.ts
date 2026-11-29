import { EXIT_CODE, type ExitCode } from './constants/exit-code.constant';

/**
 * A runner failure. `exitCode` tells failed tests (1), a failure of the runner itself
 * (2, the default) and an interruption by a signal (130/143) apart.
 */
export class JestGroupsError extends Error {
  public override readonly name = 'JestGroupsError';

  public constructor(
    message: string,
    public readonly exitCode: ExitCode = EXIT_CODE.runner,
  ) {
    super(message);
  }
}
