import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { FAKE_JEST } from '../testing/fake-jest.source';
import { readCacheTests } from '../testing/read-cache-tests';
import { RunnerSandbox } from '../testing/runner-sandbox';

/**
 * The jest group runner (the jest-groups bin) is what the hook promise
 * "no more than 300 tests at a time, groups one after another" rests on: one jest for
 * the whole suite brought a developer laptop down (09.11.2026). That the hook calls the runner
 * is held by the project gate; here, that the runner does what it promised.
 *
 * The runner runs for real, but instead of jest there is a fake command: it
 * gives the selection on `--listTests`, writes a call log and a report in the
 * `jest --json` shape with a given number of tests per file. This way groups,
 * order, workers, report merging and refusals are checked without running a suite.
 */

/**
 * The BUILT CLI is checked: the file that goes into the package. `pnpm test`
 * builds the package before the run; without a build the spec fails with an explanation instead of
 * checking a stale dist.
 */
const RUNNER = join(__dirname, '..', '..', 'dist', 'bin', 'jest-groups.js');
if (!existsSync(RUNNER)) {
  throw new Error(`no ${RUNNER}: run pnpm run build first`);
}

type Run = {
  status: number | null;
  stdout: string;
  stderr: string;
  calls: { event: string; files?: string[]; workers?: string; argv?: number }[];
  report: { numTotalTests: number; success: boolean; testResults: unknown[] } | null;
  cache: Record<string, number>;
};

describe('jest-groups CLI: the group ceiling and the order', () => {
  let work = '';
  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'jest-groups-spec-')));
  });
  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  /** Running the runner in the work directory; the test numbers are known to the runner from the cache. */
  const run = (
    counts: Record<string, number>,
    env: Record<string, string> = {},
    cached = true,
    flags: string[] = [],
    jestArgs: string[] = [],
    afterCache: () => void = () => undefined,
  ): Run => {
    const absolute = Object.fromEntries(Object.entries(counts).map(([file, n]) => [join(work, file), n]));
    // Files are created but not rewritten: the fingerprint (mtime, size) is what
    // the runner uses to decide whether a cache fact is fresh.
    for (const file of Object.keys(absolute)) {
      if (!existsSync(file)) {
        writeFileSync(file, '');
      }
    }
    writeFileSync(join(work, 'counts.json'), JSON.stringify(absolute));
    writeFileSync(join(work, 'fake-jest.cjs'), FAKE_JEST);
    writeFileSync(join(work, 'calls.log'), '');
    const cacheDir = join(work, 'node_modules', '.cache', 'jest-test-groups');
    mkdirSync(cacheDir, { recursive: true });
    if (cached) {
      writeFileSync(join(cacheDir, 'counts.json'), JSON.stringify(counts));
    }
    afterCache();
    const result = spawnSync(
      process.execPath,
      [
        RUNNER,
        '--out',
        join(work, 'merged.json'),
        ...flags,
        '--',
        process.execPath,
        'fake-jest.cjs',
        ...jestArgs,
      ],
      {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...process.env,
          FAKE_COUNTS: join(work, 'counts.json'),
          FAKE_LOG: join(work, 'calls.log'),
          JEST_GROUP_MAX_TESTS: '',
          JEST_GROUP_WORKERS: '',
          JEST_GROUPS_KEEP_GOING: '',
          JEST_GROUPS_STRICT: '',
          FAKE_TWICE: '',
          FAKE_HANG: '',
          FAKE_REPORT: '',
          JEST_GROUP_ARGV_BUDGET: '',
          JEST_GROUP_MIN_FREE_MB: '0',
          JEST_GROUP_MAX_LOAD_PERCENT: '1000',
          ...env,
        },
      },
    );
    const read = (path: string): string => {
      try {
        return readFileSync(path, 'utf8');
      } catch {
        return '';
      }
    };
    const calls = read(join(work, 'calls.log'))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Run['calls'][number]);
    const report = read(join(work, 'merged.json'));
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      calls,
      report: report ? (JSON.parse(report) as Run['report']) : null,
      cache: readCacheTests(work, [process.execPath, 'fake-jest.cjs', ...jestArgs]),
    };
  };
  const groupsOf = (calls: Run['calls']): string[][] =>
    calls
      .filter((call) => call.event === 'start')
      .map((call) => (call.files ?? []).map((file) => file.slice(work.length + 1)));

  it('jest-assert-no-skipped will not accept the report of one shard as the whole suite; --allow-partial and shard 1/1 it will', () => {
    const ASSERT = join(__dirname, '..', '..', 'dist', 'bin', 'jest-assert-no-skipped.js');
    const assert = (...args: string[]) =>
      spawnSync(process.execPath, [ASSERT, ...args, join(work, 'merged.json')], { encoding: 'utf8' });
    const counts = { 'a.spec.ts': 3, 'b.spec.ts': 3 };

    const shard = run(counts, {}, true, ['--shard', '1/2']);
    expect(shard.status).toBe(0);
    expect(shard.report?.numTotalTests).toBe(3);
    const rejected = assert();
    expect(rejected.status).toBe(1);
    expect(rejected.stderr).toContain('the report is partial (shard 1/2)');
    expect(assert('--allow-partial').status).toBe(0);

    const whole = run(counts, {}, true, ['--shard', '1/1']);
    expect(whole.report?.numTotalTests).toBe(6);
    expect(assert().status).toBe(0);
  });

  it('jest-groups-merge merges the reports of all shards into the whole suite; without one shard: refused', () => {
    const MERGE = join(__dirname, '..', '..', 'dist', 'bin', 'jest-groups-merge.js');
    const ASSERT = join(__dirname, '..', '..', 'dist', 'bin', 'jest-assert-no-skipped.js');
    const counts = { 'a.spec.ts': 3, 'b.spec.ts': 3, 'c.spec.ts': 2 };
    const shards: string[] = [];
    for (const index of [1, 2]) {
      const result = run(counts, {}, true, ['--shard', `${index}/2`]);
      expect(result.status).toBe(0);
      const path = join(work, `shard-${index}.json`);
      writeFileSync(path, readFileSync(join(work, 'merged.json')));
      shards.push(path);
    }
    const merge = (...paths: string[]) =>
      spawnSync(process.execPath, [MERGE, '--out', join(work, 'all.json'), ...paths], { encoding: 'utf8' });

    const merged = merge(...shards);
    expect({ status: merged.status, stderr: merged.stderr }).toEqual({ status: 0, stderr: '' });
    const all = JSON.parse(readFileSync(join(work, 'all.json'), 'utf8')) as { numTotalTests: number };
    expect(all.numTotalTests).toBe(8);
    // The merged report is the whole suite: the skip check accepts it without --allow-partial.
    expect(spawnSync(process.execPath, [ASSERT, join(work, 'all.json')], { encoding: 'utf8' }).status).toBe(
      0,
    );

    const one = merge(shards[0] ?? '');
    expect(one.status).toBe(2);
    expect(one.stderr).toContain('no reports of shards 2/2');
    expect(existsSync(join(work, 'all.json'))).toBe(false);
  });

  it('groups are no larger than the plan (285 with a ceiling of 300); a heavier file goes in a group of one', () => {
    // The fixture carries both cases: files that MUST fit into a group
    // (140 + 145 = exactly the plan), and files that must NOT (146 + 140).
    const result = run({
      'a.spec.ts': 140,
      'b.spec.ts': 145,
      'c.spec.ts': 146,
      'd.spec.ts': 140,
      'e.spec.ts': 290,
      'f.spec.ts': 1,
    });

    expect(result.status).toBe(0);
    // Packing from heavy to light: f (1 test) goes with c instead of opening
    // its own group; nothing is added to e (above the plan).
    expect(groupsOf(result.calls)).toEqual([
      ['e.spec.ts'],
      ['c.spec.ts', 'f.spec.ts'],
      ['a.spec.ts', 'b.spec.ts'],
      ['d.spec.ts'],
    ]);
  });

  it('a file that is itself above the ceiling: a group of one and a refusal with a hint to split it', () => {
    const result = run({ 'a.spec.ts': 400, 'b.spec.ts': 2 });

    expect(groupsOf(result.calls)).toEqual([['a.spec.ts'], ['b.spec.ts']]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(
      'group 1: 400 tests (plan 400): the single file a.spec.ts is heavier than the ceiling',
    );
  });

  it('a growth margin: the plan keeps a group below the ceiling', () => {
    // 290 + 5 fits into the ceiling of 300, but not into the plan of 285: a file that grew
    // between runs must not push the group over the ceiling.
    const result = run({ 'a.spec.ts': 290, 'b.spec.ts': 5 });

    expect(groupsOf(result.calls)).toEqual([['a.spec.ts'], ['b.spec.ts']]);
    expect(result.stdout).toContain('up to 300 tests, planned up to 285');
  });

  it('groups run strictly one after another, each with no more than 2 workers', () => {
    const result = run({ 'a.spec.ts': 200, 'b.spec.ts': 200, 'c.spec.ts': 200 });

    expect(result.calls.map((call) => call.event)).toEqual(['start', 'end', 'start', 'end', 'start', 'end']);
    expect(result.calls.filter((call) => call.event === 'start').map((call) => call.workers)).toEqual([
      '--maxWorkers=2',
      '--maxWorkers=2',
      '--maxWorkers=2',
    ]);
  });

  it('the report is a merge of the groups: all files and the sum of tests; the cache gets the facts', () => {
    const result = run({ 'a.spec.ts': 200, 'b.spec.ts': 200 }, {}, false);

    expect(result.status).toBe(0);
    expect(result.report?.numTotalTests).toBe(400);
    expect(result.report?.testResults).toHaveLength(2);
    expect(result.report?.success).toBe(true);
    // Without history an empty file does not show a number of tests: each one goes in a group
    // of its own (previously both went in one group of 400 tests). The facts are in the cache.
    expect(groupsOf(result.calls)).toEqual([['a.spec.ts'], ['b.spec.ts']]);
    expect(result.cache).toEqual({ 'a.spec.ts': 200, 'b.spec.ts': 200 });
    expect(result.stdout).not.toContain('exceeded');
  });

  it('a selection file that is in no report: refused', () => {
    const result = run({ 'a.spec.ts': 10, 'b.spec.ts': 10 }, { FAKE_DROP: '' });
    const dropped = run({ 'a.spec.ts': 10, 'b.spec.ts': 10 }, { FAKE_DROP: join(work, 'b.spec.ts') });

    expect(result.status).toBe(0);
    // A runner failure, not failed tests: its own code.
    expect(dropped.status).toBe(2);
    expect(dropped.stderr).toContain('not executed in any group: b.spec.ts');
    // A report without a selection file is not a check of the suite: it is removed, and the shard merge will not accept it.
    expect(dropped.report).toBeNull();
    expect(dropped.stderr).toContain('the report is removed');
  });

  it('a failed group stops the run; KEEP_GOING goes on', () => {
    const counts = { 'a.spec.ts': 200, 'b.spec.ts': 200, 'c.spec.ts': 200 };
    const stopped = run(counts, { FAKE_FAIL: join(work, 'b.spec.ts') });

    expect(stopped.status).toBe(1);
    expect(groupsOf(stopped.calls)).toEqual([['a.spec.ts'], ['b.spec.ts']]);
    expect(stopped.report?.success).toBe(false);

    const kept = run(counts, {
      FAKE_FAIL: join(work, 'b.spec.ts'),
      JEST_GROUPS_KEEP_GOING: '1',
    });

    expect(kept.status).toBe(1);
    expect(groupsOf(kept.calls)).toHaveLength(3);
  });

  it('a file executed twice: refused with a hint about a positional path', () => {
    // jest takes a positional path in the command together with the group paths and runs
    // the file with two workers at once: specs with a shared Redis overwrite each other, and
    // it looks like a flake (09.11.2026).
    const result = run({ 'a.spec.ts': 10 }, { FAKE_TWICE: join(work, 'a.spec.ts') });

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('executed twice: a.spec.ts');
    expect(result.report).toBeNull();
  });

  it('an empty selection: refused, not a green run', () => {
    const result = run({});

    expect(result.status).toBe(2);
    expect(result.calls).toEqual([]);
    expect(result.stderr).toContain('is empty');
  });

  /**
   * A cache fact is correct while the file has the same fingerprint (mtime and size) as
   * before the run that gave the fact. A file to which dozens of tests were appended AFTER that
   * would go into a group by the old number and push it over the ceiling (it was
   * 337 with 300).
   */
  it('a file changed after the run that gave the fact: the fact plus the growth of visible tests with calibration', () => {
    const grown = `${Array.from({ length: 300 }, (_, i) => `it('t${i}', () => undefined);`).join('\n')}\n`;
    // The first run gives the facts 10 and 10 with the file fingerprints.
    expect(run({ 'a.spec.ts': 10, 'b.spec.ts': 10 }, {}, false).status).toBe(0);
    writeFileSync(join(work, 'a.spec.ts'), grown);
    const result = run({ 'a.spec.ts': 10, 'b.spec.ts': 10 }, {}, false);

    // By the fact (10 + 10) the specs would go in one group; the growth of 299 visible
    // tests moves the grown file into a separate one.
    expect(groupsOf(result.calls)).toEqual([['a.spec.ts'], ['b.spec.ts']]);
  });

  it('a file did not change after the run: the fact from the cache, even if the text estimate is higher', () => {
    // A control for the test above: the text has 300 tests, but the file did not change after
    // the run that gave the fact 10: the fact is correct, otherwise the estimate would split groups.
    const grown = `${Array.from({ length: 300 }, (_, i) => `it('t${i}', () => undefined);`).join('\n')}\n`;
    writeFileSync(join(work, 'a.spec.ts'), grown);
    writeFileSync(join(work, 'b.spec.ts'), '');
    expect(run({ 'a.spec.ts': 10, 'b.spec.ts': 10 }, {}, false).status).toBe(0);
    const result = run({ 'a.spec.ts': 10, 'b.spec.ts': 10 }, {}, false);

    expect(groupsOf(result.calls)).toEqual([['a.spec.ts', 'b.spec.ts']]);
  });

  it('the pre-0.5.0 cache (a shared counts.json) is a hint for a command without its own history: a lower bound', () => {
    // The old fact of 200 per file is known only to counts.json: every spec goes in its own group.
    const result = run({ 'a.spec.ts': 200, 'b.spec.ts': 200 });
    expect(groupsOf(result.calls)).toEqual([['a.spec.ts'], ['b.spec.ts']]);
    expect(result.cache).toEqual({ 'a.spec.ts': 200, 'b.spec.ts': 200 });
  });

  it('the cache is written through a temporary file and rename: there is never a truncated write on disk', () => {
    expect(run({ 'a.spec.ts': 3 }).status).toBe(0);
    const dir = join(work, 'node_modules', '.cache', 'jest-test-groups');
    const own = readdirSync(dir).find((name) => /^jest-[0-9a-f]{16}\.json$/.test(name)) ?? '';
    const before = statSync(join(dir, own)).ino;
    const result = run({ 'a.spec.ts': 3 });
    expect(result.status).toBe(0);
    // The file was replaced (a new inode), not appended in place; no temporary files are left.
    expect(statSync(join(dir, own)).ino).not.toBe(before);
    expect(result.cache).toEqual({ 'a.spec.ts': 3 });
    expect(readdirSync(dir).sort()).toEqual(
      ['counts.json', own, own.replace('.json', '.last-run.json')].sort(),
    );
  });

  it('arguments above the ceiling: the group is split, each run is within the ceiling', () => {
    const counts = Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [`f${String(index).padStart(2, '0')}.spec.ts`, 1]),
    );
    const whole = run(counts);
    expect(groupsOf(whole.calls)).toHaveLength(1);
    const fixed = (whole.calls[0]?.argv ?? 0) - 12 * (join(work, 'f00.spec.ts').length + 1);
    // The ceiling is the common part and four paths: with 12 files, three runs (with a margin for the group number).
    const budget = fixed + 4 * (join(work, 'f00.spec.ts').length + 1) + 40;
    const split = run(counts, { JEST_GROUP_ARGV_BUDGET: String(budget) });

    expect(split.status).toBe(0);
    const groups = groupsOf(split.calls);
    expect(groups.length).toBeGreaterThanOrEqual(3);
    expect(groups.flat().sort()).toEqual(Object.keys(counts).sort());
    for (const call of split.calls.filter((entry) => entry.event === 'start')) {
      expect(call.argv ?? 0).toBeLessThanOrEqual(budget);
    }
  });

  it('a truncated group report: refused as "not JSON", not "jest did not write a report"', () => {
    const truncated = run({ 'a.spec.ts': 2 }, { FAKE_REPORT: 'truncated' });
    expect(truncated.status).toBe(2);
    expect(truncated.stderr).toContain('not JSON');
    expect(truncated.stderr).not.toContain('did not write');
    // Control: no report at all gives the old reason, and it can be told apart.
    const missing = run({ 'a.spec.ts': 2 }, { FAKE_REPORT: 'none' });
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('jest did not write a report');
  });

  /**
   * The report of the previous run is removed BEFORE the work: a run cut off before
   * the write would otherwise leave a green report on disk, and the skip check would
   * read it as its own.
   */
  it('a refusal before the report is written (an empty selection): no previous green report is left on disk', () => {
    const stale = JSON.stringify({ numTotalTests: 5, success: true, testResults: [] });
    const result = run({}, {}, true, [], [], () => writeFileSync(join(work, 'merged.json'), stale));
    expect(result.status).toBe(2);
    expect(existsSync(join(work, 'merged.json'))).toBe(false);
  });

  it('the previous merged coverage is removed before the work too', () => {
    const target = join(work, 'cov', 'coverage-final.json');
    const result = run({}, {}, true, ['--merge-coverage', target], [], () => {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, '{"old": {}}');
    });
    expect(result.status).toBe(2);
    expect(existsSync(target)).toBe(false);
  });

  it.each([
    ['--maxWorkers=4'],
    ['-w'],
    ['--runInBand'],
    ['-i'],
    ['--watch'],
    ['--shard=1/2'],
    ['--json'],
    ['--collectTests'],
  ])('%s in the selection command: refused before starting: the runner sets this flag', (flag) => {
    const result = run({ 'a.spec.ts': 2 }, {}, true, [], [flag]);
    expect(result.status).toBe(2);
    expect(result.calls).toEqual([]);
    expect(result.stderr).toContain(flag.split('=')[0] ?? flag);
  });

  it('control: ordinary jest flags (--config, --testPathPatterns) are let through by the runner', () => {
    const result = run({ 'a.spec.ts': 2 }, {}, true, [], ['--testPathPatterns', 'a']);
    expect(result.status).toBe(0);
  });

  it('a group fact above the ceiling: a refusal by default, JEST_GROUPS_STRICT=0 gives a log line', () => {
    const strict = run({ 'a.spec.ts': 301 });
    expect(strict.status).toBe(2);
    expect(strict.stderr).toContain('the fact ceiling is exceeded');
    expect(strict.report?.numTotalTests).toBe(301);
    const loose = run({ 'a.spec.ts': 301 }, { JEST_GROUPS_STRICT: '0' });
    expect(loose.status).toBe(0);
    expect(loose.stdout).toContain('more than 300 tests came out in: group 1: 301 tests');
    const typo = run({ 'a.spec.ts': 2 }, { JEST_GROUPS_STRICT: 'yes' });
    expect(typo.status).toBe(2);
    expect(typo.stderr).toContain('JEST_GROUPS_STRICT must be an integer');
  });

  it('failed tests: code 1, different from a runner failure', () => {
    const result = run({ 'a.spec.ts': 2 }, { FAKE_FAIL: join(work, 'a.spec.ts') });
    expect(result.status).toBe(1);
  });

  it('--coverage in the command without merging: refused: the groups would overwrite each other coverage', () => {
    const result = run({ 'a.spec.ts': 2 }, {}, true, [], ['--coverage']);
    expect(result.status).toBe(2);
    expect(result.calls).toEqual([]);
    expect(result.stderr).toContain('--merge-coverage');
  });

  it('--merge-coverage: the coverage of all groups is merged into one file', () => {
    const counts = { 'a.spec.ts': 200, 'b.spec.ts': 200 };
    const target = join(work, 'cov', 'coverage-final.json');
    const result = run(counts, {}, true, ['--merge-coverage', target]);

    expect(result.status).toBe(0);
    expect(groupsOf(result.calls)).toHaveLength(2);
    const merged = JSON.parse(readFileSync(target, 'utf8')) as Record<string, { s: Record<string, number> }>;
    expect(merged['/src/shared.ts']?.s['0']).toBe(2);
    expect(Object.keys(merged).sort()).toEqual(
      ['/src/shared.ts', `${join(work, 'a.spec.ts')}.src`, `${join(work, 'b.spec.ts')}.src`].sort(),
    );
  });

  /**
   * Under Kubernetes and in CI only the runner gets the signal. With a synchronous spawn
   * it could not even receive it: jest played the group on as an orphan, the cache was not
   * saved.
   */
  it('SIGTERM to the runner: passed on to jest, the next groups do not run, the cache is saved, code 143', async () => {
    const counts = { 'a.spec.ts': 200, 'b.spec.ts': 200, 'c.spec.ts': 200 };
    // A reference run without a hang, to know the group order.
    const order = groupsOf(run(counts).calls).map((group) => group[0] ?? '');
    const hang = order[1] ?? '';
    const cacheFile = join(work, 'node_modules', '.cache', 'jest-test-groups', 'counts.json');
    // The cache knows 201 per file (one per group), the fake will report 200: you can see
    // which facts went into the cache.
    // The command has no history of its own (removed after the reference run): the facts of 201 come from the old shared cache.
    for (const name of readdirSync(dirname(cacheFile)).filter((entry) => entry !== 'counts.json')) {
      rmSync(join(dirname(cacheFile), name));
    }
    writeFileSync(cacheFile, JSON.stringify({ 'a.spec.ts': 201, 'b.spec.ts': 201, 'c.spec.ts': 201 }));
    writeFileSync(join(work, 'calls.log'), '');
    rmSync(join(work, 'merged.json'), { force: true });
    const child = spawn(
      process.execPath,
      [RUNNER, '--out', join(work, 'merged.json'), '--', process.execPath, 'fake-jest.cjs'],
      {
        cwd: work,
        env: {
          ...process.env,
          FAKE_COUNTS: join(work, 'counts.json'),
          FAKE_LOG: join(work, 'calls.log'),
          FAKE_HANG: join(work, hang),
          JEST_GROUP_MAX_TESTS: '',
          JEST_GROUP_WORKERS: '',
          JEST_GROUPS_KEEP_GOING: '',
          JEST_GROUPS_STRICT: '',
          JEST_GROUP_ARGV_BUDGET: '',
          JEST_GROUP_MIN_FREE_MB: '0',
          JEST_GROUP_MAX_LOAD_PERCENT: '1000',
          FAKE_TWICE: '',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const exited = new Promise<number | null>((resolve) => child.once('close', resolve));
    const events = (): { event: string; pid?: number }[] =>
      readFileSync(join(work, 'calls.log'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { event: string; pid?: number });
    try {
      // The signal only when the fake has set its handler (the hanging line comes after it).
      for (let waited = 0; !events().some((e) => e.event === 'hanging') && waited < 10_000; waited += 50) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      child.kill('SIGTERM');
      const status = await exited;

      expect(status).toBe(143);
      expect(events().map((e) => e.event)).toEqual(['start', 'end', 'start', 'hanging', 'term']);
      // The facts of the first group are saved; the interrupted group is not counted.
      expect(readCacheTests(work, [process.execPath, 'fake-jest.cjs'])).toEqual({
        'a.spec.ts': 201,
        'b.spec.ts': 201,
        'c.spec.ts': 201,
        [order[0] ?? '']: 200,
      });
      expect(existsSync(join(work, 'merged.json'))).toBe(false);
    } finally {
      // A failed check must not leave processes behind: neither the runner nor the fake.
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      for (const { pid } of events()) {
        RunnerSandbox.killQuietly(pid);
      }
    }
  }, 30_000);
});

describe('jest-groups: a signal during the selection', () => {
  it('SIGTERM while --listTests is running: code 143 (an interruption), not "the selection was not obtained"', async () => {
    const work = realpathSync(mkdtempSync(join(tmpdir(), 'jest-groups-list-')));
    const log = join(work, 'calls.log');
    writeFileSync(join(work, 'counts.json'), '{}');
    writeFileSync(join(work, 'fake-jest.cjs'), FAKE_JEST);
    writeFileSync(log, '');
    const child = spawn(
      process.execPath,
      [RUNNER, '--out', join(work, 'merged.json'), '--', process.execPath, 'fake-jest.cjs'],
      {
        cwd: work,
        env: { ...process.env, FAKE_COUNTS: join(work, 'counts.json'), FAKE_LOG: log, FAKE_LIST_HANG: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const exited = new Promise<number | null>((resolve) => child.once('close', resolve));
    const events = (): { event: string; pid?: number }[] =>
      readFileSync(log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { event: string; pid?: number });
    try {
      for (let waited = 0; !events().some((e) => e.event === 'hanging') && waited < 10_000; waited += 50) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      child.kill('SIGTERM');
      expect(await exited).toBe(143);
      expect(stderr).toContain('during the selection');
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      for (const { pid } of events()) {
        RunnerSandbox.killQuietly(pid);
      }
      rmSync(work, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('jest-groups --plan-only', () => {
  let work = '';
  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'jest-plan-spec-')));
  });
  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  /** A plan from a string (`null` means no file) and a runner run on it. */
  const plan = (content: string | null) => {
    const path = join(work, 'plan.json');
    if (content !== null) {
      writeFileSync(path, content);
    }
    const result = spawnSync(process.execPath, [RUNNER, '--plan-only', path], { encoding: 'utf8' });
    return { path, status: result.status, stdout: result.stdout, stderr: result.stderr };
  };

  it('a layout by the plan with a margin: 200 + 200 with a ceiling of 300 gives two groups', () => {
    const result = plan(JSON.stringify({ max: 300, counts: { a: 200, b: 200 } }));
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual([['a'], ['b']]);
  });

  it('broken JSON and a missing file: refused with the plan path, code 2', () => {
    const broken = plan('{"max": 300, "cou');
    expect(broken.status).toBe(2);
    expect(broken.stderr).toContain(`plan ${broken.path} could not be read`);
    rmSync(broken.path);
    const missing = plan(null);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain(`plan ${missing.path} could not be read`);
  });

  // Previously a plan without `max` was laid out silently: a NaN ceiling, every file
  // in a separate group, code 0: the gate would check a layout that does not exist.
  it('a plan of the wrong shape: refused, not a silent layout', () => {
    for (const content of [{ counts: { a: 1 } }, { max: 300 }, { max: 300, counts: { a: 'many' } }]) {
      const result = plan(JSON.stringify(content));
      expect({ content, status: result.status }).toEqual({ content, status: 2 });
      expect(result.stderr).toContain('has the wrong shape');
    }
  });
});

describe('jest-assert-no-skipped CLI', () => {
  const ASSERT = join(__dirname, '..', '..', 'dist', 'bin', 'jest-assert-no-skipped.js');
  let work = '';
  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'jest-skipped-spec-')));
  });
  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  const check = (report: unknown): number | null => {
    writeFileSync(join(work, 'r.json'), JSON.stringify(report));
    return spawnSync(process.execPath, [ASSERT, join(work, 'r.json')], { encoding: 'utf8' }).status;
  };
  // The shape of a real jest --json report: success and testResults are always present.
  const suite = (status: string) => ({
    success: true,
    numTotalTests: 2,
    testResults: [
      {
        name: 'a.spec.ts',
        assertionResults: [
          { status: 'passed', fullName: 'a' },
          { status, fullName: 'b' },
        ],
      },
    ],
  });

  it('without skipped tests: code 0', () => {
    expect(check(suite('passed'))).toBe(0);
  });

  it('a suite did not load (an error in the file, not a single test): code 1, although there are no skipped tests', () => {
    expect(
      check({
        success: false,
        numTotalTests: 2,
        numFailedTestSuites: 1,
        numRuntimeErrorTestSuites: 1,
        testResults: [
          { name: 'a.spec.ts', status: 'passed', assertionResults: [{ status: 'passed', fullName: 'a' }] },
          { name: 'broken.spec.ts', status: 'failed', assertionResults: [] },
        ],
      }),
    ).toBe(1);
  });

  it('a skipped test: code 1', () => {
    expect(check(suite('pending'))).toBe(1);
  });

  it('the report cannot be read: code 2 (the run did not get to the report), not a stack', () => {
    writeFileSync(join(work, 'r.json'), '{"numTotalTests": 3, "testRes');
    const result = spawnSync(process.execPath, [ASSERT, join(work, 'r.json')], { encoding: 'utf8' });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('could not be read');
  });

  it('a list of skipped tests larger than 64 KB arrives in full: the exit goes through exitCode, not process.exit', async () => {
    // 10 000 names, about 590 KB: far above any pipe buffer (64 KB on Linux, 16-64 KB on macOS), so the child
    // is still writing while the reader stalls, whatever the language or length of the lines.
    const tests = Array.from({ length: 10_000 }, (_, index) => ({
      status: 'pending',
      fullName: `skipped test number ${index} ${'x'.repeat(20)}`,
    }));
    writeFileSync(
      join(work, 'r.json'),
      JSON.stringify({
        success: true,
        numTotalTests: 10_000,
        testResults: [{ name: 'a.spec.ts', assertionResults: tests }],
      }),
    );
    // The reader is slower than the writer (CI that writes the log to a file): the pipe buffer
    // is full, the rest waits in the process queue: an immediate process.exit()
    // would throw it away.
    const child = spawn(process.execPath, [ASSERT, join(work, 'r.json')], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    // Listeners first, pause second. With no data listener Node treats stderr as unused: when the child
    // exits it drains and discards that stream, and 'close' may fire before a late listener is attached
    // (the test then hung on Linux once the output got shorter). A paused stream with a listener keeps the data.
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const closed = new Promise<number | null>((resolve) => child.once('close', resolve));
    child.stderr.pause();
    await new Promise((resolve) => setTimeout(resolve, 500));
    child.stderr.resume();
    const status = await closed;
    expect(status).toBe(1);
    expect(Buffer.byteLength(stderr)).toBeGreaterThan(64 * 1024);
    expect(stderr).toContain('skipped test number 9999');
    // A child node process plus a 500 ms stall: under a loaded CI runner this outgrew jest's 5 s default.
  }, 30_000);

  it('an empty report: code 1: "no skipped tests" does not equal "no tests found"', () => {
    expect(check({ numTotalTests: 0, testResults: [] })).toBe(1);
  });
});
