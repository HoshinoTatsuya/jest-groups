import type { ProcessOutcome } from './process-outcome.type';
import type { RunProcessOptions } from './run-process-options.type';

export interface ProcessResult {
  readonly status: number | null;
  readonly stdout: string;
  /** How the run ended; for ports without this knowledge, `exited`. */
  readonly outcome?: ProcessOutcome;
  /** The peak total memory of the group processes, bytes; null means it was not measured. */
  readonly peakRssBytes?: number | null;
  /** After jest exited, processes were left in its group: they were taken down. */
  readonly leftovers?: boolean;
}

/**
 * Starting a child process. `capture`: stdout is returned as a string (the `--listTests`
 * selection), `inherit`: the output goes to the terminal (a group run). The port is needed by
 * the tests: the runner layout and refusals are checked without a real jest.
 *
 * Since 0.5.0 with limits (`RunProcessOptions`): a cancellation takes down the WHOLE process
 * group (jest behind a wrapper without exec used to play on as an orphan), time and memory
 * ceilings.
 */
export type ProcessRunner = (
  executable: string,
  args: readonly string[],
  mode: 'capture' | 'inherit',
  options?: RunProcessOptions,
) => Promise<ProcessResult>;
