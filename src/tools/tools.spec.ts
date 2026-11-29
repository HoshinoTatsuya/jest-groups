import { findOwnedFlags } from './find-owned-flags';
import { JEST_TOOL } from './jest.tool';
import { parseShowConfigOutput } from './parse-show-config-output';
import { parseVitestListOutput } from './parse-vitest-list-output';
import { VITEST_TOOL } from './vitest.tool';
import { vitestFilterUnits } from './vitest-filter-units';
import { withoutFlag } from './without-flag';

describe('findOwnedFlags (jest)', () => {
  const owned = (args: string[]) => findOwnedFlags(args, JEST_TOOL.owned);

  it.each([
    ['--maxWorkers=4'],
    ['--max-workers=4'],
    ['--max-workers'],
    ['--runInBand'],
    ['--run-in-band'],
    ['--watch'],
    ['--watchAll'],
    ['--watch-all'],
    ['--shard=1/2'],
    ['--json'],
    ['--outputFile=x'],
    ['--output-file=x'],
    ['-w'],
    ['-w4'],
    ['-w=4'],
    ['-i'],
    ['-bi'],
    ['-ib'],
  ])('%s: a runner flag', (flag) => {
    expect(owned([flag])).toEqual([flag]);
  });

  it.each([
    ['--config=jest.db.js'],
    ['--testPathPatterns'],
    ['--watchman=false'],
    ['--no-watch'],
    ['--no-watchman'],
    ['-b'],
    ['-c'],
    ['-o'],
    ['--onlyChanged'],
    ['--changedSince=main'],
    ['a.spec.ts'],
    ['watch'],
  ])('%s: not a runner flag (control)', (flag) => {
    expect(owned([flag])).toEqual([]);
  });

  it('returns only the runner flags from a mix, in the command order', () => {
    expect(owned(['--config', 'x.js', '--max-workers=3', '-b', '--watch-all'])).toEqual([
      '--max-workers=3',
      '--watch-all',
    ]);
  });
});

describe('findOwnedFlags (vitest)', () => {
  const owned = (args: string[]) => findOwnedFlags(args, VITEST_TOOL.owned);

  it.each([
    ['run'],
    ['watch'],
    ['list'],
    ['-w'],
    ['--maxWorkers=8'],
    ['--max-workers=8'],
    ['--poolOptions.forks.maxForks=16'],
    ['--reporter=dot'],
    ['--outputFile.json=x'],
    ['--ui'],
  ])('%s: a runner flag or subcommand', (flag) => {
    expect(owned([flag])).toEqual([flag]);
  });

  it.each([['--config=vitest.config.ts'], ['--project=unit'], ['--no-watch'], ['--silent'], ['src']])(
    '%s: not a runner flag (control)',
    (flag) => {
      expect(owned([flag])).toEqual([]);
    },
  );
});

describe('withoutFlag', () => {
  it('removes the flag in all spellings, with a value as a separate argument and through =', () => {
    expect(
      withoutFlag(
        [
          '--config',
          'c.js',
          '--coverageThreshold',
          '{"global":{}}',
          '--coverage-threshold={}',
          '--coverageThreshold={"a":1}',
          '--coverage-threshold',
          '{}',
          '-b',
        ],
        'coverageThreshold',
      ),
    ).toEqual(['--config', 'c.js', '-b']);
  });
});

describe('a jest group', () => {
  it('the coverage threshold is removed only when merging coverage, the flag is removed from the command', () => {
    const args = (coverageDir?: string) =>
      JEST_TOOL.groupArgs({
        baseArgs: ['--config', 'c.js', '--coverageThreshold={"global":{"lines":90}}'],
        reportPath: '/w/r.json',
        workers: 2,
        files: ['/p/a.spec.ts'],
        ...(coverageDir === undefined ? {} : { coverageDir }),
      });
    expect(args('/w/cov')).toEqual([
      '--config',
      'c.js',
      '--ci',
      '--silent',
      '--json',
      '--outputFile=/w/r.json',
      '--maxWorkers=2',
      '--coverage',
      '--coverageReporters=json',
      '--coverageDirectory=/w/cov',
      '--coverageThreshold={}',
      '--runTestsByPath',
      '/p/a.spec.ts',
    ]);
    // Without merging the threshold is not touched: coverage is not collected, the threshold does not apply.
    expect(args()).toContain('--coverageThreshold={"global":{"lines":90}}');
  });

  it('"changed only" goes into the selection, but not into the group', () => {
    expect(JEST_TOOL.listArgs(['--config', 'c.js'], 2, 'main')).toEqual([
      '--config',
      'c.js',
      '--listTests',
      '--json',
      '--changedSince=main',
    ]);
    expect(
      JEST_TOOL.groupArgs({ baseArgs: [], reportPath: 'r', workers: 2, files: ['/a'] }).join(' '),
    ).not.toContain('changed');
  });
});

describe('a vitest group', () => {
  it('workers by a flag and by a variable (the variable also applies to projects with maxWorkers in the config)', () => {
    expect(VITEST_TOOL.groupEnv(2)).toEqual({ VITEST_MAX_WORKERS: '2' });
    expect(
      VITEST_TOOL.groupArgs({ baseArgs: ['--config', 'v.ts'], reportPath: 'r', workers: 2, files: ['/a'] }),
    ).toEqual([
      '--config',
      'v.ts',
      'run',
      '--reporter=default',
      '--reporter=json',
      '--outputFile.json=r',
      '--maxWorkers=2',
      // The value explicitly: in vitest 4 `--silent` takes a value, and a bare flag ate the first group path.
      '--silent=true',
      '/a',
    ]);
    expect(VITEST_TOOL.listArgs([], 2, 'HEAD')).toEqual([
      'list',
      '--filesOnly',
      '--json',
      '--maxWorkers=2',
      '--changed=HEAD',
    ]);
  });
});

describe('parseVitestListOutput', () => {
  it('files from an array of objects; a file in two projects gives two entries', () => {
    const stdout = `noise\n${JSON.stringify(
      [
        { file: '/p/a.test.ts', projectName: 'unit' },
        { file: '/p/a.test.ts', projectName: 'int' },
        { file: '/p/b.test.ts' },
      ],
      null,
      2,
    )}\n`;
    expect(parseVitestListOutput(stdout)).toEqual(['/p/a.test.ts', '/p/a.test.ts', '/p/b.test.ts']);
  });

  it('nested brackets inside objects do not cut the array', () => {
    expect(parseVitestListOutput('[{"file":"/a","tags":["x"]},{"file":"/b"}]\n')).toEqual(['/a', '/b']);
  });

  it('an array of strings is not a vitest selection; no array gives null', () => {
    expect(parseVitestListOutput('["/a"]\n')).toBeNull();
    expect(parseVitestListOutput('nothing\n')).toBeNull();
  });
});

describe('vitestFilterUnits', () => {
  it('a file whose name is a substring of another path goes with it as one unit; the others separately', () => {
    // vitest 4.1 compares the filter as a substring: `a.spec.ts` captures `data.spec.ts`.
    expect(
      vitestFilterUnits(['a.spec.ts', 'data.spec.ts', 'b.spec.ts', 'x/c.spec.ts', 'y/x/c.spec.ts']),
    ).toEqual([['a.spec.ts', 'data.spec.ts'], ['b.spec.ts'], ['x/c.spec.ts', 'y/x/c.spec.ts']]);
  });

  it('the relation is transitive: a chain of captures is one unit', () => {
    expect(vitestFilterUnits(['b.ts', 'ab.ts', 'cab.ts', 'z.ts'])).toEqual([
      ['ab.ts', 'b.ts', 'cab.ts'],
      ['z.ts'],
    ]);
  });

  it('case does not matter (vitest compares in lower case)', () => {
    expect(vitestFilterUnits(['A.spec.ts', 'da.spec.ts'])).toEqual([['A.spec.ts', 'da.spec.ts']]);
  });
});

describe('parseShowConfigOutput', () => {
  it('the number of projects and the coverage threshold from the global config, wrapper noise around', () => {
    const shown = JSON.stringify(
      {
        configs: [{ rootDir: '/p' }, { rootDir: '/p' }],
        globalConfig: { coverageThreshold: { global: { lines: 90 } } },
        version: '30.5.2',
      },
      null,
      '  ',
    );
    expect(parseShowConfigOutput(`> pnpm\n${shown}\ndone\n`)).toEqual({
      projects: 2,
      coverageThreshold: { global: { lines: 90 } },
      version: '30.5.2',
    });
  });

  it('no threshold: null; no output of that form: null', () => {
    expect(parseShowConfigOutput(JSON.stringify({ configs: [{}], globalConfig: {}, version: 30 }))).toEqual({
      projects: 1,
      coverageThreshold: null,
      version: null,
    });
    expect(parseShowConfigOutput('{"a": 1}\n')).toBeNull();
  });
});
