/**
 * How the coverage of the tool groups is merged (`--merge-coverage`).
 *
 * - `runner`: every group writes `file` (istanbul `coverage-final.json`), the runner merges them itself
 *   and checks the project threshold over the merged one (jest: the threshold from `--showConfig`, the failure text as in jest).
 * - `tool`: every group writes `file` (a vitest blob report with coverage), and the tool itself merges
 *   and checks the threshold with the `mergeArgs` command (vitest `--merge-reports`): the threshold shape and the providers
 *   are its own, and a check "as the tool does it" would otherwise be an invention of the runner. The merge writes
 *   `coverage-final.json` into `outputDir` and its own JSON report into `reportPath`.
 */
export type CoverageMerge =
  | { readonly by: 'runner'; readonly file: string }
  | {
      readonly by: 'tool';
      readonly file: string;
      readonly mergeArgs: (options: {
        readonly baseArgs: readonly string[];
        readonly inputsDir: string;
        readonly outputDir: string;
        readonly reportPath: string;
        readonly checkThreshold: boolean;
      }) => string[];
    };
