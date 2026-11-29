import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The built `vitest-groups` against the REAL vitest of each supported
 * line (the package devDependencies: 4.1 and the latest 5.x) in a temporary project.
 * What vitest does differently from jest is checked: a path in the command is
 * a substring filter, the project workers come from the config, the shape of the selection and of the report.
 *
 * The binary is taken by the package path, not `.bin/vitest`: both packages declare the same
 * bin, and the `.bin` link goes to one of them at the will of the package manager.
 * Line 5 with its coverage provider is a separate workspace package
 * (`test-deps/vitest-5`): under an alias in the root the 5.x provider would find
 * its `vitest` peer in the root, that is, vitest 4.
 */
const RUNNER = join(__dirname, '..', '..', 'dist', 'bin', 'vitest-groups.js');
const ASSERT = join(__dirname, '..', '..', 'dist', 'bin', 'jest-assert-no-skipped.js');
const MODULES = join(__dirname, '..', '..', 'node_modules');
const MODULES_5 = join(__dirname, '..', '..', 'test-deps', 'vitest-5', 'node_modules');
const VITESTS = [
  ['4', join(MODULES, 'vitest'), join(MODULES, '@vitest', 'coverage-v8')],
  ['5 (latest)', join(MODULES_5, 'vitest'), join(MODULES_5, '@vitest', 'coverage-v8')],
] as const;
if (!existsSync(RUNNER)) {
  throw new Error(`no ${RUNNER}: run pnpm run build first`);
}

it('the fixtures differ: vitest lines 4 and 5', () => {
  const major = (dir: string) =>
    (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string }).version.split(
      '.',
    )[0];
  expect(VITESTS.map(([, dir]) => major(dir))).toEqual(['4', '5']);
  // The coverage provider is of the same line as vitest, and its `vitest` peer is exactly this vitest.
  expect(VITESTS.map(([, , coverage]) => major(coverage))).toEqual(['4', '5']);
  expect(
    VITESTS.map(
      ([, dir, coverage]) => realpathSync(join(coverage, '..', '..', 'vitest')) === realpathSync(dir),
    ),
  ).toEqual([true, true]);
});

describe.each(VITESTS)('vitest-groups on a real vitest %s', (_line, vitest, coverageProvider) => {
  let work = '';
  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'vitest-groups-real-')));
    mkdirSync(join(work, 'test'));
    writeFileSync(join(work, 'package.json'), '{"name":"probe","private":true,"type":"module"}\n');
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  const write = (file: string, text: string): void => writeFileSync(join(work, file), text);
  const runner = (env: Record<string, string> = {}, flags: readonly string[] = []) =>
    spawnSync(
      process.execPath,
      [
        RUNNER,
        '--out',
        join(work, 'r.json'),
        ...flags,
        '--',
        process.execPath,
        join(vitest, 'vitest.mjs'),
        '--config',
        'vitest.config.mjs',
      ],
      {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...process.env,
          JEST_GROUP_WORKERS: '2',
          JEST_GROUP_MIN_FREE_MB: '0',
          JEST_GROUPS_STRICT: '',
          CI: '1',
          ...env,
        },
      },
    );
  const report = () =>
    JSON.parse(readFileSync(join(work, 'r.json'), 'utf8')) as {
      numTotalTests: number;
      testResults: { name: string }[];
      jestGroups: unknown;
    };
  const groupLines = (stdout: string): string[] =>
    stdout.split('\n').filter((line) => line.startsWith('[group '));

  it('a file whose name is a substring of another path goes in one group with it: nothing is executed twice', () => {
    write(
      'vitest.config.mjs',
      "export default { test: { globals: true, include: ['test/**/*.test.js'] } };\n",
    );
    // vitest 4.1 compares the filter as a substring: `test/a.test.js` captures `test/data.test.js`.
    write('test/a.test.js', "it('a', () => expect(1).toBe(1));\n");
    write('test/data.test.js', "it('data', () => expect(1).toBe(1));\n");
    write('test/b.test.js', "it('b', () => expect(1).toBe(1));\n");
    // The ceiling of 1 is to spread the files; a plan unit of two files is heavier than it
    // by itself (it cannot be split). "Nothing twice" is checked, the excess is a log line.
    const result = runner({ JEST_GROUP_MAX_TESTS: '1', JEST_GROUPS_STRICT: '0' });

    expect(result.stdout).toContain('the fact ceiling 1 is exceeded');
    expect({ status: result.status, stderr: result.stderr }).toEqual({
      status: 0,
      stderr: expect.not.stringContaining('FAILED'),
    });
    expect(groupLines(result.stdout)).toHaveLength(2);
    expect(
      report()
        .testResults.map((suite) => suite.name.slice(work.length + 1))
        .sort(),
    ).toEqual(['test/a.test.js', 'test/b.test.js', 'test/data.test.js']);
    expect(report().jestGroups).toEqual({ tool: 'vitest', groups: 2 });
  }, 120_000);

  /** The project asks for 8 workers; six files of 300 ms each: reasons to take more than two. */
  const writeWideProject = (): void => {
    write(
      'vitest.config.mjs',
      "export default { test: { projects: [{ test: { name: 'p', globals: true, maxWorkers: 8, include: ['test/**/*.test.js'] } }] } };\n",
    );
    for (let index = 0; index < 6; index++) {
      write(
        `test/w${index}.test.js`,
        `import { appendFileSync } from 'node:fs';\nit('w', async () => {\n  appendFileSync(${JSON.stringify(join(work, 'pool.log'))}, process.env.VITEST_POOL_ID + '\\n');\n  await new Promise((resolve) => setTimeout(resolve, 300));\n});\n`,
      );
    }
  };
  const pools = (): Set<string> =>
    new Set(readFileSync(join(work, 'pool.log'), 'utf8').split('\n').filter(Boolean));

  it('fixture control: without the runner the same project takes more than two workers', () => {
    writeWideProject();
    const direct = spawnSync(
      process.execPath,
      [join(vitest, 'vitest.mjs'), 'run', '--config', 'vitest.config.mjs'],
      {
        cwd: work,
        encoding: 'utf8',
        env: { ...process.env, CI: '1', VITEST_MAX_WORKERS: '' },
      },
    );

    expect(direct.status).toBe(0);
    expect(pools().size).toBeGreaterThan(2);
  }, 120_000);

  it('the project maxWorkers in the config does not raise the number of workers above two', () => {
    writeWideProject();
    const result = runner();

    expect(result.status).toBe(0);
    expect(pools().size).toBeGreaterThanOrEqual(1);
    expect([...pools()].every((id) => Number(id) >= 1 && Number(id) <= 2)).toBe(true);
    expect(report().numTotalTests).toBe(6);
  }, 120_000);

  it('a skipped vitest test is visible to the skip check over the merged report', () => {
    write(
      'vitest.config.mjs',
      "export default { test: { globals: true, include: ['test/**/*.test.js'] } };\n",
    );
    write('test/s.test.js', "it('ok', () => {});\nit.skip('later', () => {});\n");
    expect(runner().status).toBe(0);
    const check = spawnSync(process.execPath, [ASSERT, join(work, 'r.json')], { encoding: 'utf8' });
    expect(check.status).toBe(1);
    expect(check.stderr).toContain('skipped tests: 1');
  }, 120_000);

  describe('coverage merging by vitest itself (--merge-coverage)', () => {
    const MERGED = 'coverage-final.json';
    /** Two specs, each covering half of src/math.js; the threshold is in the project config. */
    const writeCoverageProject = (thresholds: string, extra = ''): void => {
      mkdirSync(join(work, 'src'));
      mkdirSync(join(work, 'node_modules', '@vitest'), { recursive: true });
      symlinkSync(coverageProvider, join(work, 'node_modules', '@vitest', 'coverage-v8'), 'dir');
      write(
        'src/math.js',
        `export function add(a, b) {\n  return a + b;\n}\nexport function mul(a, b) {\n  return a * b;\n}\n${extra}`,
      );
      write(
        'test/add.test.js',
        "import { add } from '../src/math.js';\nit('add', () => expect(add(1, 2)).toBe(3));\n",
      );
      write(
        'test/mul.test.js',
        "import { mul } from '../src/math.js';\nit('mul', () => expect(mul(2, 3)).toBe(6));\n",
      );
      write(
        'vitest.config.mjs',
        "export default { test: { globals: true, include: ['test/**/*.test.js'], " +
          `coverage: { provider: 'v8', include: ['src/**'], thresholds: ${thresholds} } } };\n`,
      );
    };
    const coverageOf = (): Record<string, { s: Record<string, number> }> =>
      JSON.parse(readFileSync(join(work, MERGED), 'utf8')) as Record<string, { s: Record<string, number> }>;
    const twoGroups = { JEST_GROUP_MAX_TESTS: '1' };

    it('fixture control: one group by itself is below the 90 % threshold: vitest exits with code 1', () => {
      writeCoverageProject('{ lines: 90, functions: 90 }');
      const alone = spawnSync(
        process.execPath,
        [
          join(vitest, 'vitest.mjs'),
          'run',
          '--config',
          'vitest.config.mjs',
          '--coverage.enabled=true',
          'test/add.test.js',
        ],
        { cwd: work, encoding: 'utf8', env: { ...process.env, CI: '1' } },
      );
      expect(alone.status).toBe(1);
      expect(`${alone.stdout}${alone.stderr}`).toContain('does not meet');
    }, 120_000);

    it('groups of 50 % do not fail on the 90 % threshold, the merged 100 % passes it; the coverage is merged over all groups', () => {
      writeCoverageProject('{ lines: 90, functions: 90 }');
      const result = runner(twoGroups, ['--merge-coverage', join(work, MERGED)]);

      expect({ status: result.status, stderr: result.stderr }).toEqual({
        status: 0,
        stderr: expect.not.stringContaining('FAILED'),
      });
      expect(groupLines(result.stdout)).toHaveLength(2);
      const math = Object.entries(coverageOf()).find(([file]) => file.endsWith(join('src', 'math.js')));
      expect(math).toBeDefined();
      // Every statement of the file was executed by at least one group: both halves are merged, not the last one.
      expect(Object.values(math?.[1].s ?? {}).every((hits) => hits > 0)).toBe(true);
      expect(report().numTotalTests).toBe(2);
    }, 120_000);

    it('the merged one is below the threshold: code 1 and a refusal by the threshold, the threshold text is from vitest', () => {
      writeCoverageProject(
        '{ lines: 100, functions: 100 }',
        'export function sub(a, b) {\n  return a - b;\n}\n',
      );
      const result = runner(twoGroups, ['--merge-coverage', join(work, MERGED)]);
      const output = `${result.stdout}${result.stderr}`;

      expect(result.status).toBe(1);
      expect(output).toContain('does not meet');
      expect(output).toContain('the coverage threshold is not met by the merged coverage of all groups');
      // The merged coverage is written also on a refusal by the threshold: it shows what is missing.
      expect(existsSync(join(work, MERGED))).toBe(true);
    }, 120_000);

    it('a shard is a part of the suite: the threshold is not checked, and this is named', () => {
      writeCoverageProject('{ lines: 90, functions: 90 }');
      const result = runner(twoGroups, ['--merge-coverage', join(work, MERGED), '--shard', '1/2']);

      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        'the coverage threshold is not checked: the run did not cover the whole suite',
      );
      expect(existsSync(join(work, MERGED))).toBe(true);
    }, 120_000);
  });
});
