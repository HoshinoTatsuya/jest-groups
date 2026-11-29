import { parseListTestsOutput } from '../parse-list-tests-output';
import type { ToolAdapter } from '../types/tool-adapter.type';
import { withoutFlag } from './without-flag';

/**
 * jest. A group is `--runTestsByPath <paths>`: the paths are literal, without pattern
 * matching, so every file is its own plan unit. `--ci`: new snapshots are not
 * written silently. The coverage threshold in the groups is removed (`--coverageThreshold={}`):
 * a group sees part of the coverage and would fail falsely (25 % with 100 % for the suite):
 * the runner checks the threshold over the merged coverage, with the same text as jest.
 */
export const JEST_TOOL: ToolAdapter = {
  name: 'jest',
  owned: {
    long: ['maxworkers', 'runinband', 'watch', 'watchall', 'shard', 'json', 'outputfile', 'collecttests'],
    short: ['w', 'i'],
    words: [],
  },
  coverageFlag: /^--(?:coverage|collectCoverage|collect-coverage)(?:=(?:true|1))?$/,
  coverageMerge: { by: 'runner', file: 'coverage-final.json' },
  listsTests: false,
  listOkStatuses: [0],
  supportsChangedSince: true,
  listsCopies: false,
  listArgs: (baseArgs, _workers, changedSince) => [
    ...baseArgs,
    '--listTests',
    '--json',
    ...(changedSince === undefined ? [] : [`--changedSince=${changedSince}`]),
  ],
  parseList: parseListTestsOutput,
  groupArgs: ({ baseArgs, reportPath, workers, coverageDir, files }) => [
    ...(coverageDir === undefined ? baseArgs : withoutFlag(baseArgs, 'coverageThreshold')),
    '--ci',
    '--silent',
    '--json',
    `--outputFile=${reportPath}`,
    `--maxWorkers=${workers}`,
    ...(coverageDir === undefined
      ? []
      : [
          '--coverage',
          '--coverageReporters=json',
          `--coverageDirectory=${coverageDir}`,
          '--coverageThreshold={}',
        ]),
    '--runTestsByPath',
    ...files,
  ],
  groupEnv: () => ({}),
  units: (files) => files.map((file) => [file]),
};
