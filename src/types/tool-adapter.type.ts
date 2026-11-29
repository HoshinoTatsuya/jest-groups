import type { CoverageMerge } from './coverage-merge.type';
import type { JestReport } from './jest-report.type';
import type { JsonFileRead } from './json-file-read.type';
import type { ToolName } from './tool-name.type';

/**
 * What the runner knows about a tool: how to get the selection, how to run a group
 * on exactly its own files and which flags in the command would clash with the group flags.
 * The group plan, the cache, signals, ceilings and report checks are shared.
 */
export interface ToolAdapter {
  readonly name: ToolName;
  readonly owned: {
    readonly long: readonly string[];
    readonly short: readonly string[];
    readonly words: readonly string[];
    readonly longPrefixes?: readonly string[];
    readonly valuedShort?: readonly string[];
  };
  /**
   * The selection lists TESTS (an entry per test), not files: the number of tests of a file
   * is known exactly, the estimate and the cache are not needed for the plan (pytest `--collect-only`).
   */
  readonly listsTests: boolean;
  /** Selection exit codes that mean "the selection was obtained" (for pytest 5 means "no tests"). */
  readonly listOkStatuses: readonly number[];
  /** Whether the tool can do "changed only". */
  readonly supportsChangedSince: boolean;
  /** The environment variable the tool appends to the arguments (`PYTEST_ADDOPTS`). */
  readonly argsEnv?: string;
  /** Reading a group report in the `jest --json` shape; absent means the report is jest JSON itself. */
  readonly readReport?: (path: string, root: string) => JsonFileRead<JestReport>;
  /** The coverage flag in the selection command (without merging every group would overwrite the previous one). */
  readonly coverageFlag: RegExp;
  /** How the coverage of this tool groups is merged; null means `--merge-coverage` is not supported. */
  readonly coverageMerge: CoverageMerge | null;
  /** The number of copies of a file (projects) is visible in the selection itself. */
  readonly listsCopies: boolean;
  readonly listArgs: (baseArgs: readonly string[], workers: number, changedSince?: string) => string[];
  readonly parseList: (stdout: string) => string[] | null;
  readonly groupArgs: (options: {
    readonly baseArgs: readonly string[];
    readonly reportPath: string;
    readonly workers: number;
    readonly coverageDir?: string;
    readonly files: readonly string[];
  }) => string[];
  /** The group environment on top of the inherited one. */
  readonly groupEnv: (workers: number) => Record<string, string>;
  /**
   * Files that must go in ONE group: the tool path filter of one
   * captures others too (vitest compares by substring). Every
   * element is an indivisible plan unit.
   */
  readonly units: (files: readonly string[]) => string[][];
}
