import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The built runner against the REAL jest (the one the package has) in
 * a small temporary project: what the fake jest cannot prove:
 * how jest 30 itself behaves with the flags the runner passes to it.
 * Groups of one file each (`JEST_GROUP_MAX_TESTS=1`), one worker (the spec itself runs in
 * a group of the outer runner), the files
 * are tiny: the whole block takes seconds. `JEST_GROUPS_RUNNER` is the path to another runner
 * build (to check that the spec goes red on an earlier version).
 */
const RUNNER = process.env.JEST_GROUPS_RUNNER ?? join(__dirname, '..', '..', 'dist', 'bin', 'jest-groups.js');
const JEST = join(__dirname, '..', '..', 'node_modules', '.bin', 'jest');
if (!existsSync(RUNNER)) {
  throw new Error(`no ${RUNNER}: run pnpm run build first`);
}

describe('the runner on a real jest', () => {
  let work = '';
  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'jest-groups-real-')));
    mkdirSync(join(work, 'src'));
    mkdirSync(join(work, 'test'));
    writeFileSync(join(work, 'package.json'), '{"name":"probe","private":true}\n');
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  const write = (file: string, text: string): void => writeFileSync(join(work, file), text);
  const config = (extra: Record<string, unknown>): void =>
    write(
      'jest.config.js',
      // The haste root is the whole project: otherwise jest does not see uncovered sources
      // (collectCoverageFrom outside roots), and a group would count as covered everything it loaded.
      `module.exports = ${JSON.stringify({ testEnvironment: 'node', transform: {}, testMatch: ['<rootDir>/test/**/*.spec.js'], ...extra })};\n`,
    );
  const runner = (flags: string[], jestArgs: string[] = [], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [RUNNER, '--out', join(work, 'r.json'), ...flags, '--', JEST, ...jestArgs], {
      cwd: work,
      encoding: 'utf8',
      env: {
        ...process.env,
        JEST_GROUP_MAX_TESTS: '1',
        JEST_GROUP_WORKERS: '1',
        JEST_GROUP_MIN_FREE_MB: '0',
        JEST_GROUPS_STRICT: '',
        ...env,
      },
    });
  const executed = (): string[] =>
    (
      JSON.parse(readFileSync(join(work, 'r.json'), 'utf8')) as { testResults: { name: string }[] }
    ).testResults
      .map((suite) => suite.name.slice(work.length + 1))
      .sort();
  const groupLines = (stdout: string): string[] =>
    stdout.split('\n').filter((line) => line.startsWith('[group '));

  /** Two sources, a spec for each: each group covers half of the code. */
  const halves = (bUncovered: boolean): void => {
    write('src/a.js', 'module.exports = (x) => x + 1;\n');
    write(
      'src/b.js',
      bUncovered
        ? 'module.exports = (x) => {\n  if (x > 100) {\n    return 0;\n  }\n  return x * 2;\n};\n'
        : 'module.exports = (x) => x * 2;\n',
    );
    write('test/a.spec.js', "const a = require('../src/a');\nit('a', () => expect(a(1)).toBe(2));\n");
    write('test/b.spec.js', "const b = require('../src/b');\nit('b', () => expect(b(1)).toBe(2));\n");
  };

  describe('the project coverage threshold and --merge-coverage (N4)', () => {
    it('each group covers half, the suite covers everything: the 90 % threshold is met, both groups passed', () => {
      halves(false);
      config({
        coverageProvider: 'v8',
        collectCoverageFrom: ['src/**/*.js'],
        coverageThreshold: { global: { lines: 90 } },
      });
      const result = runner(['--merge-coverage', join(work, 'cov', 'coverage-final.json')]);

      // Previously group 1 failed with "threshold for lines (90%) not met", the others did not start.
      expect({ status: result.status, stderr: result.stderr.includes('not met') }).toEqual({
        status: 0,
        stderr: false,
      });
      expect(groupLines(result.stdout)).toHaveLength(2);
      const merged = JSON.parse(readFileSync(join(work, 'cov', 'coverage-final.json'), 'utf8')) as object;
      expect(
        Object.keys(merged)
          .map((file) => file.slice(work.length + 1))
          .sort(),
      ).toEqual(['src/a.js', 'src/b.js']);
    }, 60_000);

    it('the threshold is not met on the merged coverage: refused with the same text as a full jest run', () => {
      halves(true);
      config({
        coverageProvider: 'v8',
        collectCoverageFrom: ['src/**/*.js'],
        coverageThreshold: { global: { lines: 100, functions: 100 } },
      });
      const plain = spawnSync(JEST, ['--ci', '--coverage', '--coverageReporters=json', '--maxWorkers=1'], {
        cwd: work,
        encoding: 'utf8',
      });
      const expected = `${plain.stdout}\n${plain.stderr}`
        .split('\n')
        .filter((line) => line.startsWith('Jest: '))
        .map((line) => line.trim());
      expect(expected.length).toBeGreaterThan(0);

      const result = runner(['--merge-coverage', join(work, 'cov', 'coverage-final.json')]);

      expect(result.status).toBe(1);
      expect(groupLines(result.stdout)).toHaveLength(2);
      expect(
        result.stderr
          .replace(/^FAILED: jest group runner: /m, '')
          .split('\n')
          .filter((line) => line.startsWith('Jest: ')),
      ).toEqual(expected);
    }, 60_000);
  });

  describe('"changed only": the hypothesis "every group runs everything" is refuted: pinned', () => {
    const git = (...args: string[]): void => {
      const done = spawnSync(
        'git',
        ['-c', 'user.email=probe@example.invalid', '-c', 'user.name=probe', ...args],
        {
          cwd: work,
          encoding: 'utf8',
        },
      );
      if (done.status !== 0) {
        throw new Error(`git ${args.join(' ')}: ${done.stderr}`);
      }
    };
    beforeEach(() => {
      config({});
      for (const name of ['a', 'b', 'c', 'd']) {
        write(`test/${name}.spec.js`, `it('${name}', () => expect(1).toBe(1));\n`);
      }
      git('init', '-q');
      git('add', '-A');
      git('commit', '-q', '-m', 'probe');
      write('test/a.spec.js', "it('a', () => expect(2).toBe(2));\n");
      write('test/c.spec.js', "it('c', () => expect(3).toBe(3));\n");
    });

    it('-o in the command: the selection is only the changed ones, each group only its own paths', () => {
      const result = runner([], ['-o']);
      expect(result.status).toBe(0);
      expect(executed()).toEqual(['test/a.spec.js', 'test/c.spec.js']);
      // Two groups, each with one file and one test (the log line format does not matter).
      expect(groupLines(result.stdout).map((line) => / files 1, tests 1 /.test(line))).toEqual([true, true]);
    }, 60_000);

    it('--changed-since HEAD: the same, and the report is marked partial', () => {
      const result = runner(['--changed-since', 'HEAD']);
      expect(result.status).toBe(0);
      expect(executed()).toEqual(['test/a.spec.js', 'test/c.spec.js']);
      expect(groupLines(result.stdout)).toHaveLength(2);
      expect(
        (JSON.parse(readFileSync(join(work, 'r.json'), 'utf8')) as { jestGroups: unknown }).jestGroups,
      ).toEqual({
        tool: 'jest',
        groups: 2,
        partial: 'changed-since HEAD',
      });
    }, 60_000);
  });

  it('a file in two projects: jest runs it twice in its group: not "executed twice", the fact is the sum', () => {
    write('test/a.spec.js', "it('a1', () => {});\nit('a2', () => {});\n");
    write('test/b.spec.js', "it('b1', () => {});\nit('b2', () => {});\n");
    write(
      'jest.config.js',
      `module.exports = { projects: [
        { displayName: 'one', testEnvironment: 'node', transform: {}, testMatch: ['<rootDir>/test/*.spec.js'] },
        { displayName: 'two', testEnvironment: 'node', transform: {}, testMatch: ['<rootDir>/test/a.spec.js'] },
      ] };\n`,
    );
    // The ceiling of 1 here is to spread the files over groups; a.spec.js in two
    // projects is heavier than it by itself. The copy check is checked, the excess is a log line.
    const result = runner([], [], { JEST_GROUPS_STRICT: '0' });

    expect(result.stderr).not.toContain('executed twice');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('the fact ceiling 1 is exceeded');
    expect(
      (JSON.parse(readFileSync(join(work, 'r.json'), 'utf8')) as { numTotalTests: number }).numTotalTests,
    ).toBe(6);
  }, 60_000);

  describe('--collect-tests: files without a proven number are counted by jest itself', () => {
    /** The tests are built by a function from another module: the number cannot be proven by the text. The bodies write to ran.log. */
    const generated = (file: string, count: number): void => {
      write(
        `test/${file}.cases.js`,
        `module.exports = () => Array.from({ length: ${count} }, (_, i) => i);\n`,
      );
      write(
        `test/${file}.spec.js`,
        `const cases = require('./${file}.cases');\nfor (const n of cases()) it('case ' + n, () => require('fs').appendFileSync(${JSON.stringify(join(work, 'ran.log'))}, 'x'));\n`,
      );
    };
    const ran = (): number =>
      existsSync(join(work, 'ran.log')) ? readFileSync(join(work, 'ran.log'), 'utf8').length : 0;
    const roomy = { JEST_GROUP_MAX_TESTS: '300' };

    it('control: without the flag every such file goes as a full group: one group per file', () => {
      config({});
      generated('a', 7);
      generated('b', 5);
      const result = runner([], [], roomy);

      expect(result.status).toBe(0);
      expect(groupLines(result.stdout)).toHaveLength(2);
    }, 60_000);

    it('with the flag: exact numbers before the run: one group, the test bodies executed exactly once', () => {
      config({});
      generated('a', 7);
      generated('b', 5);
      const result = runner(['--collect-tests'], [], roomy);

      expect(result.status).toBe(0);
      expect(result.stdout).toContain('tests counted without running for files: 2 of 2');
      expect(groupLines(result.stdout)).toHaveLength(1);
      expect(result.stdout).toContain('tests 12 (plan 12)');
      // Counting does not execute the bodies: each one once, in its group.
      expect(ran()).toBe(12);
    }, 60_000);

    it('a file that did not load during counting is planned the old way, and this is named', () => {
      config({});
      generated('a', 7);
      write('test/broken.cases.js', "throw new Error('broken');\n");
      write(
        'test/broken.spec.js',
        "const cases = require('./broken.cases');\nfor (const n of cases()) it(String(n), () => {});\n",
      );
      const result = runner(['--collect-tests'], [], roomy);

      expect(result.stdout).toContain('tests counted without running for files: 1 of 2');
      // The broken file fails in its own group already, as without counting.
      expect(result.status).toBe(1);
    }, 60_000);
  });
});
