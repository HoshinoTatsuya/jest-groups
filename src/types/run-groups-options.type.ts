import type { MachineGate } from './machine-gate.type';
import type { ProcessRunner } from './process-runner.type';
import type { ToolName } from './tool-name.type';
import type { TypescriptApi } from './typescript-api.type';

export interface RunGroupsOptions {
  /** The selection command: `["node_modules/.bin/jest", "--config", "jest.db.config.js"]`. */
  readonly command: readonly string[];
  /** The command tool; jest by default. */
  readonly tool?: ToolName;
  /** Where to write the merged report in the `jest --json` shape. */
  readonly out: string;
  /** The project root: paths are counted from it and the cache lives there. */
  readonly cwd: string;
  readonly maxTests: number;
  readonly workers: number;
  /** Do not stop at the first failed group. */
  readonly keepGoing: boolean;
  /** Print the plan and exit without running anything. */
  readonly dryRun: boolean;
  readonly run: ProcessRunner;
  readonly log: (line: string) => void;
  /**
   * The TypeScript JS API for the text estimate; null means a regex estimate. For
   * a project on TypeScript 7, `@typescript/typescript6` (`loadProjectTypescript`
   * chooses itself); the main entry of `typescript` 7 is refused.
   */
  readonly typescript: TypescriptApi | null;
  /**
   * An interruption (SIGINT/SIGTERM/SIGHUP): the current group is taken down entirely,
   * the next ones do not start, the cache with the facts of the finished groups is saved,
   * a JestGroupsError with code 128 + the signal goes out. The cancellation reason is the signal name.
   */
  readonly signal?: AbortSignal;
  /** The ceiling of the argument length of one jest run, bytes (GROUP_DEFAULTS.ARGV_BUDGET_BYTES). */
  readonly argvBudgetBytes?: number;
  /**
   * Where to write the merged coverage (istanbul `coverage-final.json`). Every
   * group writes its own into the runner work directory; the project coverage threshold
   * (`coverageThreshold`) is removed in the groups and checked by the runner over the merged one.
   */
  readonly mergeCoverageTo?: string;
  /** Where to write JUnit XML for all groups. */
  readonly junitTo?: string;
  /**
   * A group in which the FACT of tests exceeded `maxTests` is a failure (a runner code)
   * after all groups; `false` means only a log line. A failure by default.
   * The cache is updated with the facts in any case.
   */
  readonly strictCeiling?: boolean;
  /**
   * Changed only: the selection is the specs changed relative to a git ref
   * (and related to the changed files, as the tool decides), then the usual
   * group plan. The flag goes only into the selection: a group runs exactly its own paths.
   */
  readonly changedSince?: string;
  /** A CI shard (from 1): the plan is split deterministically by the text estimate. */
  readonly shard?: { readonly index: number; readonly count: number };
  /**
   * Count the tests of files without history whose number the text does not prove (the tests are built by a function,
   * a table from an import) by jest itself: `--collectTests` (jest 30.4+). As in a run, the
   * test environment, `setupFiles`, `setupFilesAfterEnv` and the top level of the specs are executed; `globalSetup`, the test
   * bodies and the hooks are not; coverage is not collected. Without this such a file is planned as a full group
   * and goes alone. jest only; skipped with `dryRun`.
   */
  readonly collectTests?: boolean;
  /** Resuming by the state of a previous run of the same command. */
  readonly resume?: { readonly fromGroup?: number; readonly failedOnly?: boolean };
  /** The ceilings of the group process. */
  readonly limits?: {
    readonly timeoutMs?: number;
    readonly killGraceMs?: number;
    readonly maxRssBytes?: number;
    /** The ceiling of a group duration by the plan (the file time cache), ms. */
    readonly maxDurationMs?: number;
  };
  /** The machine normality before each group; absent means do not wait. */
  readonly machine?: MachineGate;
}
