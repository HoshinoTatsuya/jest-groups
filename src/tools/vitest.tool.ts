import { join } from 'node:path';

import type { ToolAdapter } from '../types/tool-adapter.type';
import { parseVitestListOutput } from './parse-vitest-list-output';
import { vitestFilterUnits } from './vitest-filter-units';

/**
 * vitest (4.x). The selection is `vitest list --filesOnly --json` (the files are not
 * executed), a group is `vitest run <files>` with a report in the `jest --json` shape
 * (the vitest JSON reporter writes the same shape). Workers are set both by the flag and by
 * `VITEST_MAX_WORKERS`: the variable is applied when parsing the config of EVERY
 * project, while `maxWorkers` in a project config would otherwise beat the root flag.
 *
 * Coverage (`--merge-coverage`) is merged by vitest itself: every group writes a blob report with coverage and
 * with the threshold turned off (`--coverage.thresholds=false`: otherwise a group that sees part of the coverage
 * exited with code 1 with green tests), and at the end `vitest run --merge-reports` merges the blobs
 * and checks the config thresholds (global, perFile, glob) over the merged coverage, with its own provider and
 * its own text. Checked on vitest 4.1 and 5.1: a threshold of 90 % with 50 % in each group and 100 % for
 * the suite: the groups are green, the merge is green; merging one group is a failure.
 */
export const VITEST_TOOL: ToolAdapter = {
  name: 'vitest',
  owned: {
    long: ['maxworkers', 'minworkers', 'watch', 'shard', 'ui', 'standalone', 'mergereports'],
    short: ['w'],
    words: ['run', 'watch', 'dev', 'list', 'bench', 'related', 'init', 'typecheck'],
    longPrefixes: ['pooloptions', 'outputfile', 'reporter'],
  },
  coverageFlag: /^--coverage(?:\.enabled)?(?:=(?:true|1))?$/,
  coverageMerge: {
    by: 'tool',
    file: 'blob.json',
    mergeArgs: ({ baseArgs, inputsDir, outputDir, reportPath, checkThreshold }) => [
      ...baseArgs,
      'run',
      `--merge-reports=${inputsDir}`,
      '--coverage.enabled=true',
      '--coverage.reporter=json',
      `--coverage.reportsDirectory=${outputDir}`,
      '--reporter=json',
      `--outputFile.json=${reportPath}`,
      ...(checkThreshold ? [] : ['--coverage.thresholds=false']),
    ],
  },
  listsTests: false,
  listOkStatuses: [0],
  supportsChangedSince: true,
  listsCopies: true,
  listArgs: (baseArgs, workers, changedSince) => [
    ...baseArgs,
    'list',
    '--filesOnly',
    '--json',
    `--maxWorkers=${workers}`,
    ...(changedSince === undefined ? [] : [`--changed=${changedSince}`]),
  ],
  parseList: parseVitestListOutput,
  groupArgs: ({ baseArgs, reportPath, workers, coverageDir, files }) => [
    ...baseArgs,
    'run',
    '--reporter=default',
    '--reporter=json',
    `--outputFile.json=${reportPath}`,
    ...(coverageDir === undefined
      ? []
      : [
          '--reporter=blob',
          `--outputFile.blob=${join(coverageDir, 'blob.json')}`,
          '--coverage.enabled=true',
          '--coverage.reporter=json',
          `--coverage.reportsDirectory=${join(coverageDir, 'raw')}`,
          '--coverage.thresholds=false',
        ]),
    `--maxWorkers=${workers}`,
    '--silent=true',
    ...files,
  ],
  groupEnv: (workers) => ({ VITEST_MAX_WORKERS: String(workers) }),
  units: vitestFilterUnits,
};
