import type { ToolAdapter } from '../types/tool-adapter.type';
import { parsePytestCollectOutput } from './parse-pytest-collect-output';
import { readPytestJunit } from './read-pytest-junit';

/**
 * pytest (with pytest-xdist). The selection is `--collect-only -q`: the tests are not
 * executed, and the number of tests of each file is known EXACTLY (no estimate is needed).
 * A group is `pytest <files> -n <workers>`: the workers are xdist processes, they are
 * children of pytest and are taken down together with its process group. The report is JUnit XML
 * (`junit_family=xunit1`, the `file` attribute), the runner reads it in the jest shape.
 * Runner flags are also looked for in `PYTEST_ADDOPTS`: pytest appends it to the arguments.
 *
 * Paths in the pytest command are a selection, not a filter: a directory in the command would get into
 * EVERY group (the runner will answer "executed outside their group"). Set the selection
 * with `-k`, `-m`, `testpaths` in the config. pytest cannot do "changed only" by itself,
 * so `--changed-since` is refused for it. Coverage (`--cov`) without merging is
 * refused; pytest coverage merging is not supported.
 */
export const PYTEST_TOOL: ToolAdapter = {
  name: 'pytest',
  owned: {
    long: ['numprocesses', 'maxprocesses', 'junitxml', 'looponfail', 'collectonly', 'co'],
    short: ['n', 'f'],
    valuedShort: ['k', 'm', 'p', 'c', 'o', 'r', 'W'],
    words: [],
  },
  coverageFlag: /^--cov(?:=.*)?$/,
  coverageMerge: null,
  listsTests: true,
  listOkStatuses: [0, 5],
  supportsChangedSince: false,
  argsEnv: 'PYTEST_ADDOPTS',
  listsCopies: false,
  listArgs: (baseArgs) => [...baseArgs, '--collect-only', '-q'],
  parseList: parsePytestCollectOutput,
  readReport: readPytestJunit,
  groupArgs: ({ baseArgs, reportPath, workers, files }) => [
    ...baseArgs,
    '-n',
    String(workers),
    '-o',
    'junit_family=xunit1',
    `--junitxml=${reportPath}`,
    ...files,
  ],
  groupEnv: () => ({}),
  units: (files) => files.map((file) => [file]),
};
