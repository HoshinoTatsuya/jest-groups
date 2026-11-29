import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { cacheKey } from './cache/cache-key';
import { JestGroupsError } from './jest-groups.error';
import { mergeShardReports } from './merge-shard-reports';
import { runGroups } from './run-groups';
import { FakeToolRunner } from './testing/fake-tool-runner';
import type { MachineLoad } from './types/machine-load.type';
import type { ProcessResult, ProcessRunner } from './types/process-runner.type';
import type { RunGroupsOptions } from './types/run-groups-options.type';

/**
 * The runner orchestration in the spec process: a fake run port instead of
 * processes. This way every branch of `runGroups` is checked without a build and without
 * child processes, and is available to a mutation run (previously run-groups.ts
 * was executed only through the built CLI, and mutants in it were not checked).
 */
describe('runGroups', () => {
  let root = '';
  let fake: FakeToolRunner;
  let lines: string[];
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'jest-groups-run-')));
    fake = new FakeToolRunner();
    lines = [];
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const specs = (counts: Record<string, number>): void => {
    fake.counts = {};
    for (const [file, tests] of Object.entries(counts)) {
      if (!existsSync(join(root, file))) {
        writeFileSync(join(root, file), '');
      }
      fake.counts[join(root, file)] = tests;
    }
  };
  const options = (over: Partial<RunGroupsOptions> = {}): RunGroupsOptions => ({
    command: ['jest'],
    out: join(root, 'out', 'report.json'),
    cwd: root,
    maxTests: 300,
    workers: 2,
    keepGoing: false,
    dryRun: false,
    run: fake.run,
    log: (line) => lines.push(line),
    typescript: null,
    ...over,
  });
  const relGroups = (): string[][] =>
    fake.groups().map((group) => group.map((file) => file.slice(root.length + 1)));
  const report = (): Record<string, unknown> =>
    JSON.parse(readFileSync(join(root, 'out', 'report.json'), 'utf8')) as Record<string, unknown>;
  const failure = async (promise: Promise<void>): Promise<JestGroupsError> => {
    try {
      await promise;
    } catch (error) {
      if (error instanceof JestGroupsError) {
        return error;
      }
      throw error;
    }
    throw new Error('a runner refusal was expected');
  };
  /** A "full suite" run so that the cache knows the facts: three groups of 200. */
  const three = async (): Promise<void> => {
    specs({ 'a.spec.ts': 200, 'b.spec.ts': 200, 'c.spec.ts': 200 });
    await runGroups(options());
    fake.reset();
    await runGroups(options());
  };

  describe('resuming', () => {
    it('--failed-only runs the failed and the not started groups of the same plan; the report is partial', async () => {
      await three();
      const plan = relGroups();
      expect(plan).toHaveLength(3);
      fake.failing.add(join(root, plan[1]?.[0] ?? ''));
      fake.reset();
      expect((await failure(runGroups(options()))).exitCode).toBe(1);
      // The third group did not start: a stop at the first failed one.
      expect(relGroups()).toEqual(plan.slice(0, 2));
      fake.failing.clear();
      fake.reset();

      await runGroups(options({ resume: { failedOnly: true } }));

      expect(relGroups()).toEqual(plan.slice(1));
      expect(report().jestGroups).toEqual({ tool: 'jest', groups: 2, partial: 'failed-only' });
      expect(report().numTotalTests).toBe(400);
      // The state is updated: a repeated --failed-only has nothing to run.
      fake.reset();
      await runGroups(options({ resume: { failedOnly: true } }));
      expect(relGroups()).toEqual([]);
      expect(lines.some((line) => line.includes('all groups of the previous run passed'))).toBe(true);
      expect(report().numTotalTests).toBe(0);
    });

    it('--from-group N: from group N to the end of the previous plan', async () => {
      await three();
      const plan = relGroups();
      fake.reset();
      await runGroups(options({ resume: { fromGroup: 3 } }));
      expect(relGroups()).toEqual(plan.slice(2));
      expect(report().jestGroups).toEqual({ tool: 'jest', groups: 1, partial: 'from-group 3' });
    });

    it('no state, a stale plan, a number beyond the plan: refused', async () => {
      specs({ 'a.spec.ts': 2 });
      expect((await failure(runGroups(options({ resume: { failedOnly: true } })))).message).toContain(
        'there is no state of a previous full run of this command',
      );
      await runGroups(options());
      expect((await failure(runGroups(options({ resume: { fromGroup: 2 } })))).message).toContain(
        '--from-group 2: the previous plan has 1 groups',
      );
      specs({ 'b.spec.ts': 2 });
      expect((await failure(runGroups(options({ resume: { failedOnly: true } })))).message).toContain(
        'the plan of the previous run is stale: files are not in the selection: a.spec.ts',
      );
    });

    it('a partial run (changed only) does not spoil the state of a full one', async () => {
      await three();
      const plan = relGroups();
      specs({ 'a.spec.ts': 200 });
      await runGroups(options({ changedSince: 'main' }));
      specs({ 'a.spec.ts': 200, 'b.spec.ts': 200, 'c.spec.ts': 200 });
      fake.reset();
      await runGroups(options({ resume: { fromGroup: 1 } }));
      expect(relGroups()).toEqual(plan);
    });
  });

  describe('changed only', () => {
    it('the ref goes into the selection, not into the groups; the groups follow the usual plan', async () => {
      specs({ 'a.spec.ts': 200, 'b.spec.ts': 200 });
      for (const file of ['a.spec.ts', 'b.spec.ts']) {
        writeFileSync(join(root, file), "it('t', f);\n".repeat(200));
      }
      await runGroups(options({ changedSince: 'origin/main' }));
      const listing = fake.calls.find((call) => call.args.includes('--listTests'));
      expect(listing?.args).toContain('--changedSince=origin/main');
      expect(fake.groups()).toHaveLength(2);
      for (const call of fake.calls.filter((entry) => entry.args.includes('--runTestsByPath'))) {
        expect(call.args.join(' ')).not.toContain('changedSince');
      }
      expect(report().jestGroups).toEqual({
        tool: 'jest',
        groups: 2,
        partial: 'changed-since origin/main',
      });
    });

    it('nothing changed: code 0 and an empty partial report; without the flag an empty selection is refused', async () => {
      specs({});
      await runGroups(options({ changedSince: 'HEAD' }));
      expect(report()).toEqual({
        numTotalTests: 0,
        numTotalTestSuites: 0,
        success: true,
        testResults: [],
        jestGroups: { tool: 'jest', groups: 0, partial: 'changed-since HEAD' },
      });
      expect((await failure(runGroups(options()))).message).toContain('is empty');
    });

    it('nothing changed, shards: each has an empty layout: jest-groups-merge will merge them into an empty partial one', async () => {
      specs({});
      const shards = [];
      for (const index of [1, 2]) {
        await runGroups(options({ changedSince: 'HEAD', shard: { index, count: 2 } }));
        shards.push({ path: `shard-${index}`, report: report() as never });
      }
      const metas = shards.map(
        (shard) => (shard.report as { jestGroups: Record<string, unknown> }).jestGroups,
      );
      expect(metas[0]).toMatchObject({ shard: '1/2', files: [], partial: 'changed-since HEAD, shard 1/2' });
      expect(typeof metas[0]?.plan).toBe('string');
      expect(metas[0]?.plan).toBe(metas[1]?.plan);
      expect(mergeShardReports(shards).jestGroups).toEqual({
        tool: 'jest',
        groups: 0,
        shards: 2,
        partial: 'changed-since HEAD',
      });
    });
  });

  describe('sharding', () => {
    it('the shards together are the whole selection exactly once each, the plan fingerprint is the same', async () => {
      const counts = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`s${index}.spec.ts`, 1]));
      specs(counts);
      for (const file of Object.keys(counts)) {
        writeFileSync(join(root, file), "it('a', f);\n".repeat(1 + Number(file.slice(1, 2))));
      }
      const ran: string[] = [];
      const prints: string[] = [];
      for (const index of [1, 2, 3]) {
        fake.reset();
        lines = [];
        await runGroups(options({ shard: { index, count: 3 } }));
        const shardFiles = relGroups().flat().sort();
        ran.push(...shardFiles);
        prints.push(lines.find((line) => line.includes('plan '))?.replace(/.* plan /, '') ?? '');
        // A shard is a part of the suite: without the mark jest-assert-no-skipped would accept
        // the report of one machine as a check of the whole suite.
        // The plan fingerprint and the shard files are for jest-groups-merge.
        const print = lines.find((line) => line.includes('plan '))?.replace(/.* plan /, '');
        expect(report().jestGroups).toEqual({
          tool: 'jest',
          groups: 1,
          partial: `shard ${index}/3`,
          shard: `${index}/3`,
          plan: print,
          files: shardFiles,
        });
      }
      expect(ran.sort()).toEqual(Object.keys(counts).sort());
      expect(new Set(prints).size).toBe(1);
    });

    it('shard 1/1 is the whole suite: the report is not partial', async () => {
      specs({ 'a.spec.ts': 1, 'b.spec.ts': 1 });
      await runGroups(options({ shard: { index: 1, count: 1 } }));
      expect(relGroups().flat().sort()).toEqual(['a.spec.ts', 'b.spec.ts']);
      const meta = report().jestGroups;
      expect(meta).toMatchObject({ tool: 'jest', shard: '1/1' });
      expect(meta).not.toHaveProperty('partial');
    });

    it('a shard together with "changed only": both reasons are in the mark', async () => {
      specs({ 'a.spec.ts': 1, 'b.spec.ts': 1 });
      await runGroups(options({ changedSince: 'origin/main', shard: { index: 1, count: 2 } }));
      expect(report().jestGroups).toMatchObject({
        tool: 'jest',
        partial: 'changed-since origin/main, shard 1/2',
        shard: '1/2',
      });
    });

    it('more shards than files, and a number beyond the limit: refused', async () => {
      specs({ 'a.spec.ts': 1 });
      expect((await failure(runGroups(options({ shard: { index: 2, count: 2 } })))).message).toContain(
        'shard 2/2 is empty',
      );
      expect((await failure(runGroups(options({ shard: { index: 3, count: 2 } })))).message).toContain(
        '--shard 3/2',
      );
    });
  });

  describe('ceilings and machine protection', () => {
    it('a group taken down by time: a runner failure, the report is not written, the others did not start', async () => {
      await three();
      fake.reset();
      fake.outcomes.set(2, 'timeout');
      const error = await failure(runGroups(options({ limits: { timeoutMs: 5_000 } })));
      expect({ code: error.exitCode, message: error.message }).toEqual({
        code: 2,
        message:
          'group 2: taken down by the time ceiling 5 s (JEST_GROUP_TIMEOUT_S): a hanging test or an unclosed handle; ' +
          'the cache is saved, the report is not written',
      });
      expect(fake.groups()).toHaveLength(2);
      expect(existsSync(join(root, 'out', 'report.json'))).toBe(false);
      // The ceiling is passed to the group process.
      expect(fake.calls.filter((call) => call.args.includes('--runTestsByPath'))[0]?.options?.timeoutMs).toBe(
        5_000,
      );
    });

    it('a group taken down by memory: refused with the ceiling in MB', async () => {
      specs({ 'a.spec.ts': 2 });
      fake.outcomes.set(1, 'memory');
      expect(
        (await failure(runGroups(options({ limits: { maxRssBytes: 512 * 2 ** 20 } })))).message,
      ).toContain('group 1: taken down by the memory ceiling 512 MB (JEST_GROUP_MAX_RSS_MB)');
    });

    it('before EACH group the machine normality is checked; if it did not come, not a single group', async () => {
      await three();
      fake.reset();
      let probes = 0;
      const free: MachineLoad = { freeBytes: 8 * 2 ** 30, totalBytes: 16 * 2 ** 30, load1: 1, cores: 8 };
      const machine = {
        minFreeBytes: 2 ** 30,
        maxLoadPercent: 150,
        maxWaitMs: 1_000,
        pollMs: 500,
        probe: () => {
          probes++;
          return free;
        },
        sleep: async () => undefined,
        now: () => 0,
      };
      await runGroups(options({ machine }));
      expect(probes).toBe(3);

      fake.reset();
      let clock = 0;
      const busy = {
        ...machine,
        probe: () => ({ ...free, load1: 100 }),
        sleep: async (ms: number) => {
          clock += ms;
        },
        now: () => clock,
      };
      expect((await failure(runGroups(options({ machine: busy })))).message).toContain(
        'the machine did not become normal within 1 s',
      );
      expect(fake.groups()).toEqual([]);
    });

    it('a suspected hang: the threshold is 4 × the expected group time, no less than a minute', async () => {
      await three();
      const call = fake.calls.find((entry) => entry.args.includes('--runTestsByPath'));
      // A cache fact: 200 tests of 10 ms = 2 s; 4 × 2 s < 60 s: the threshold is a minute.
      expect(call?.options?.stallAfterMs).toBe(60_000);
      call?.options?.onStall?.(60_000);
      expect(lines).toContain(
        '[jest groups] group 1 has been running for 60 s with an expected 2 s: looks like a hanging test (the ceiling is JEST_GROUP_TIMEOUT_S)',
      );
    });

    it('a duration ceiling by the plan: the tests fit one group by number, two by time', async () => {
      specs({ 'a.spec.ts': 100, 'b.spec.ts': 100 });
      for (const file of ['a.spec.ts', 'b.spec.ts']) {
        writeFileSync(join(root, file), "it('t', f);\n".repeat(100));
      }
      await runGroups(options());
      expect(fake.groups()).toHaveLength(1);
      fake.reset();
      // The cache knows 1 s per file; a ceiling of 1.5 s separates them.
      await runGroups(options({ limits: { maxDurationMs: 1_500 } }));
      expect(fake.groups()).toHaveLength(2);
    });

    it('processes left after a group are named in the log; the memory peak is in the group line', async () => {
      specs({ 'a.spec.ts': 2 });
      fake.leftovers = true;
      await runGroups(options());
      expect(lines).toContain(
        '[jest groups] after group 1 processes were left in its process group: taken down (a leak from a test?)',
      );
      expect(
        lines.some((line) => line.startsWith('[group 1, 1/1]') && line.endsWith('memory up to 300 MB')),
      ).toBe(true);
    });
  });

  describe('a plan by a stale cache: the ceiling is the limit of the FACT', () => {
    /** `n` calls of `it` visible to the text estimate. */
    const visible = (n: number, tag = 'v'): string =>
      Array.from({ length: n }, (_, index) => `it('${tag}${index}', f);\n`).join('');
    /** A table from a variable: the text estimate does not see its rows. */
    const table = (rows: number): string =>
      `const CASES = [\n${Array.from({ length: rows }, (_, index) => `  ['r${index}'],\n`).join('')}];\n` +
      "it.each(CASES)('%s', f);\n";
    /** A text of exactly `size` bytes: the tail is a comment, so that an edit does not change the size. */
    const padded = (text: string, size: number): string => {
      const room = size - Buffer.byteLength(text) - 4;
      if (room < 0) {
        throw new Error(`the fixture is longer than ${size} bytes`);
      }
      return `${text}// ${'x'.repeat(room)}\n`;
    };
    /** A file edit with a certainly different mtime (the file system clock does not take part). */
    const edit = (file: string, text: string): void => {
      const path = join(root, file);
      const before = statSync(path).mtimeMs;
      writeFileSync(path, text);
      utimesSync(path, new Date(before + 60_000), new Date(before + 60_000));
    };
    const cacheEntry = (file: string): Record<string, unknown> | undefined =>
      (
        JSON.parse(
          readFileSync(
            join(root, 'node_modules', '.cache', 'jest-test-groups', `${cacheKey('jest', ['jest'])}.json`),
            'utf8',
          ),
        ) as { files: Record<string, Record<string, unknown>> }
      ).files[file];
    /** Two runs: the cache knows the facts, the plan is by them. a has 150 visible, b has 10 visible and 120 table rows. */
    const known = async (bText: string): Promise<void> => {
      specs({ 'a.spec.ts': 150, 'b.spec.ts': 130 });
      writeFileSync(join(root, 'a.spec.ts'), visible(150));
      writeFileSync(join(root, 'b.spec.ts'), bText);
      await runGroups(options());
      fake.reset();
      lines = [];
      await runGroups(options());
      // Control: the cache is correct: the plan equals the fact (150 + 130 = 280 ≤ 285), one group, no excess lines.
      expect(relGroups()).toEqual([['a.spec.ts', 'b.spec.ts']]);
      expect(lines.filter((line) => line.includes('came out'))).toEqual([]);
      fake.reset();
      lines = [];
    };

    it('visible tests were added to an underestimated file, the size is the same: the plan grows with the file calibration', async () => {
      // This happened twice: a cache fact of 130, a text estimate of 11 (the table is not visible);
      // +25 tests gave a plan of max(130, 1.25 × 36) = 130, the group came out at 305.
      await known(padded(visible(10) + table(120), 4_000));
      edit('b.spec.ts', padded(visible(10) + visible(25, 'n') + table(120), 4_000));
      fake.counts[join(root, 'b.spec.ts')] = 155;

      await runGroups(options());

      expect(relGroups()).toEqual([['b.spec.ts'], ['a.spec.ts']]);
      expect(lines.filter((line) => line.includes('came out'))).toEqual([]);
    });

    it('rows were added to a table, the text estimate is the same: the plan grows with the file size', async () => {
      await known(visible(10) + table(120));
      edit('b.spec.ts', visible(10) + table(155));
      fake.counts[join(root, 'b.spec.ts')] = 165;

      await runGroups(options());

      expect(relGroups()).toEqual([['b.spec.ts'], ['a.spec.ts']]);
      expect(lines.filter((line) => line.includes('came out'))).toEqual([]);
    });

    it('a false alarm: the file was only touched (a different mtime, the same text): the plan equals the fact', async () => {
      // c is overestimated by the text (140 visible, a fact of 130): the old "larger of the fact and
      // the estimate × 1.25" would give 175 and an extra group on every git checkout.
      specs({ 'a.spec.ts': 150, 'c.spec.ts': 130 });
      writeFileSync(join(root, 'a.spec.ts'), visible(150));
      writeFileSync(join(root, 'c.spec.ts'), visible(140));
      await runGroups(options());
      fake.reset();
      await runGroups(options());
      expect(relGroups()).toEqual([['a.spec.ts', 'c.spec.ts']]);
      edit('c.spec.ts', visible(140));
      fake.reset();
      lines = [];

      await runGroups(options({ dryRun: true }));

      expect(lines).toContain('group 1: files 2, planned tests 280');
    });

    it.each([
      ['a table from a variable', "it.each(ROWS)('%s', f);\n"],
      ['not a single visible test (the tests are built by a helper)', 'rules.all(config);\n'],
    ])(
      'a file without history whose number of tests the text does not show (%s): a group of one',
      async (_case, text) => {
        specs({ 'a.spec.ts': 150, 'd.spec.ts': 200 });
        writeFileSync(join(root, 'a.spec.ts'), visible(150));
        writeFileSync(join(root, 'd.spec.ts'), text);

        await runGroups(options());

        expect(relGroups()).toEqual([['d.spec.ts'], ['a.spec.ts']]);
      },
    );

    it('after the run the fact is checked against the ceiling: the excess is named by files, a refusal after ALL groups, the cache is updated', async () => {
      // a and b are underestimated by the text (140 and 80 visible against 200 and 150): a plan of 275, a fact of 350.
      specs({ 'a.spec.ts': 200, 'b.spec.ts': 150, 'c.spec.ts': 40 });
      writeFileSync(join(root, 'a.spec.ts'), visible(140));
      writeFileSync(join(root, 'b.spec.ts'), visible(80));
      writeFileSync(join(root, 'c.spec.ts'), visible(40));

      const error = await failure(runGroups(options()));

      expect(relGroups()).toEqual([['a.spec.ts', 'b.spec.ts'], ['c.spec.ts']]);
      expect(error.exitCode).toBe(2);
      expect(error.message).toContain(
        'group 1: 350 tests (plan 275): more than planned: a.spec.ts 200 (plan 175), b.spec.ts 150 (plan 100)',
      );
      // The line comes right after the group, not only in the summary.
      expect(lines.findIndex((line) => line.includes('group 1: 350 tests'))).toBeLessThan(
        lines.findIndex((line) => line.startsWith('[group 2,')),
      );
      expect(report().numTotalTests).toBe(390);
      expect([cacheEntry('a.spec.ts')?.tests, cacheEntry('c.spec.ts')?.tests]).toEqual([200, 40]);
      // The next plan is by the facts: without an excess and without a refusal.
      fake.reset();
      lines = [];
      await runGroups(options());
      expect(relGroups()).toEqual([['a.spec.ts', 'c.spec.ts'], ['b.spec.ts']]);
    });

    it('an excess with strictness turned off (strictCeiling: false): a log line, code 0', async () => {
      specs({ 'a.spec.ts': 200, 'b.spec.ts': 150 });
      writeFileSync(join(root, 'a.spec.ts'), visible(140));
      writeFileSync(join(root, 'b.spec.ts'), visible(80));

      await runGroups(options({ strictCeiling: false }));

      expect(lines.some((line) => line.includes('group 1: 350 tests (plan 275)'))).toBe(true);
    });

    it('tests failed AND the ceiling is exceeded: code 1 (failed tests), the excess in the log', async () => {
      specs({ 'a.spec.ts': 200, 'b.spec.ts': 150 });
      writeFileSync(join(root, 'a.spec.ts'), visible(140));
      writeFileSync(join(root, 'b.spec.ts'), visible(80));
      fake.failing.add(join(root, 'a.spec.ts'));

      const error = await failure(runGroups(options()));

      expect(error.exitCode).toBe(1);
      expect(lines.some((line) => line.includes('group 1: 350 tests (plan 275)'))).toBe(true);
    });

    it('resuming by an old plan when a file grew: refused before starting: a full run is required', async () => {
      await known(padded(visible(10) + table(120), 4_000));
      edit('b.spec.ts', padded(visible(10) + visible(25, 'n') + table(120), 4_000));
      fake.counts[join(root, 'b.spec.ts')] = 155;

      const error = await failure(runGroups(options({ resume: { fromGroup: 1 } })));

      expect(error.message).toContain('group 1 of the previous plan would exceed the ceiling 300');
      expect(error.message).toContain('a full run is required');
      expect(fake.groups()).toEqual([]);
    });

    it('the duration ceiling: the expected time of a grown file grows together with the number of tests', async () => {
      specs({ 'a.spec.ts': 10, 'b.spec.ts': 10 });
      writeFileSync(join(root, 'a.spec.ts'), visible(10));
      writeFileSync(join(root, 'b.spec.ts'), visible(10));
      await runGroups(options());
      fake.reset();
      // The cache: 100 ms per file; a ceiling of 250 ms holds both.
      await runGroups(options({ limits: { maxDurationMs: 250 } }));
      expect(relGroups()).toEqual([['a.spec.ts', 'b.spec.ts']]);
      edit('a.spec.ts', visible(20));
      fake.counts[join(root, 'a.spec.ts')] = 20;
      fake.reset();

      await runGroups(options({ limits: { maxDurationMs: 250 } }));

      // 200 ms (twice as many tests) + 100 ms > 250 ms.
      expect(relGroups()).toEqual([['a.spec.ts'], ['b.spec.ts']]);
    });

    it('the text estimate of the same content goes into the cache with the fact: a calibration of the next plan', async () => {
      await known(visible(10) + table(120));
      // An estimate without TypeScript: 10 visible + it.each = 11; the fact is 130.
      expect(cacheEntry('b.spec.ts')).toMatchObject({ tests: 130, estimate: 11 });
      expect(cacheEntry('a.spec.ts')).toMatchObject({ tests: 150, estimate: 150 });
    });

    it('while the file did not change, the estimate from the entry is carried over instead of being recomputed (the calibration is tied to the content)', async () => {
      await known(visible(10) + table(120));
      const path = join(
        root,
        'node_modules',
        '.cache',
        'jest-test-groups',
        `${cacheKey('jest', ['jest'])}.json`,
      );
      const cache = JSON.parse(readFileSync(path, 'utf8')) as {
        files: Record<string, Record<string, unknown>>;
      };
      // An estimate written by an earlier estimator version differs from the current one (11).
      cache.files['b.spec.ts'] = { ...cache.files['b.spec.ts'], estimate: 7 };
      writeFileSync(path, JSON.stringify(cache));

      await runGroups(options());

      expect(cacheEntry('b.spec.ts')).toMatchObject({ tests: 130, estimate: 7 });
    });
  });

  describe('checking the report', () => {
    it('a file in two jest projects: two copies in its group are legitimate, the fact is the sum', async () => {
      specs({ 'a.spec.ts': 3, 'b.spec.ts': 1 });
      fake.copies[join(root, 'a.spec.ts')] = 2;
      fake.projects = 2;
      await runGroups(options());
      expect(report().numTotalTests).toBe(7);
      const cache = JSON.parse(
        readFileSync(
          join(root, 'node_modules', '.cache', 'jest-test-groups', `${cacheKey('jest', ['jest'])}.json`),
          'utf8',
        ),
      ) as { files: Record<string, { tests: number }> };
      expect(cache.files['a.spec.ts']?.tests).toBe(6);
      // The number of projects is asked from jest once, only when a copy appeared.
      expect(fake.calls.filter((call) => call.args.includes('--showConfig'))).toHaveLength(1);
    });

    it('two copies with one project: a positional path in the command: refused as "executed twice"', async () => {
      specs({ 'a.spec.ts': 3 });
      fake.copies[join(root, 'a.spec.ts')] = 2;
      expect((await failure(runGroups(options()))).message).toContain('executed twice: a.spec.ts');
    });

    it('a spec path in the jest command itself: refused BEFORE the groups start, not after a double run', async () => {
      // jest takes a positional path TOGETHER with the group paths: the file runs
      // twice, with two workers at once. A refusal after the run is already too late:
      // the double load on the machine has happened (measured on 15.11: 8 tests instead of 4).
      specs({ 'a.spec.ts': 3, 'b.spec.ts': 2 });
      const error = await failure(runGroups(options({ command: ['jest', 'a.spec.ts', './b.spec.ts'] })));
      expect(error.message).toContain('spec paths in the jest command: a.spec.ts, b.spec.ts');
      expect(fake.groups()).toEqual([]);
    });

    it('a positional argument that is not a selection spec (a directory) is not a refusal', async () => {
      specs({ 'a.spec.ts': 3 });
      await runGroups(options({ command: ['jest', '.'] }));
      expect(fake.groups()).toHaveLength(1);
    });

    it('a file of another group in the report: refused (the path filter captured a foreign file)', async () => {
      specs({ 'a.spec.ts': 3 });
      writeFileSync(join(root, 'stray.spec.ts'), '');
      fake.extra = [join(root, 'stray.spec.ts')];
      expect((await failure(runGroups(options()))).message).toContain(
        'files executed outside their group: stray.spec.ts',
      );
    });

    it('coverage enabled by the config without merging: refused with an explanation', async () => {
      specs({ 'a.spec.ts': 3 });
      fake.reportExtra = { coverageMap: {} };
      expect((await failure(runGroups(options()))).message).toContain(
        'coverage is collected by the project config',
      );
    });

    it('JUnit for all groups: one file', async () => {
      specs({ 'a.spec.ts': 200, 'b.spec.ts': 200 });
      await runGroups(options({ junitTo: join(root, 'out', 'junit.xml') }));
      const xml = readFileSync(join(root, 'out', 'junit.xml'), 'utf8');
      expect(xml).toContain(
        '<testsuites name="jest-groups" tests="400" failures="0" errors="0" skipped="0">',
      );
      expect(xml.match(/<testsuite /g)).toHaveLength(2);
    });
  });

  describe('the coverage threshold over the merged coverage', () => {
    /** Group coverage: each of its files covers its own source, not the others. */
    const coverage = (sources: Record<string, string>) => (files: readonly string[]) =>
      Object.fromEntries(
        Object.entries(sources).map(([spec, source]) => [
          source,
          {
            path: source,
            statementMap: { 0: { start: { line: 1 } }, 1: { start: { line: 2 } } },
            s: { 0: files.includes(spec) ? 1 : 0, 1: files.includes(spec) ? 1 : 0 },
            f: {},
            b: {},
          },
        ]),
      );

    beforeEach(() => {
      specs({ 'a.spec.ts': 200, 'b.spec.ts': 200 });
      // A text of 200 tests: an estimate of 250 spreads the specs over groups already in the first run.
      for (const file of ['a.spec.ts', 'b.spec.ts']) {
        writeFileSync(join(root, file), "it('t', f);\n".repeat(200));
      }
      fake.coverageOf = coverage({
        [join(root, 'a.spec.ts')]: '/src/a.ts',
        [join(root, 'b.spec.ts')]: '/src/b.ts',
      });
    });

    it('each group sees 50 %, the merged one 100 %: the 90 % threshold is met; the threshold is removed in the groups', async () => {
      fake.threshold = { global: { lines: 90 } };
      await runGroups(options({ mergeCoverageTo: join(root, 'cov', 'coverage-final.json') }));
      expect(fake.groups()).toHaveLength(2);
      for (const call of fake.calls.filter((entry) => entry.args.includes('--runTestsByPath'))) {
        expect(call.args).toContain('--coverageThreshold={}');
      }
    });

    it.each([
      ['30.3.0', 'Jest: "global" coverage threshold for lines (90%) not met: 50%'],
      ['30.5.2', 'Jest: Coverage for lines (50%) does not meet "global" threshold (90%)'],
      [undefined, 'Jest: Coverage for lines (50%) does not meet "global" threshold (90%)'],
    ])(
      'the merged one is below the threshold: refused (code 1) with the same text as jest %s from --showConfig',
      async (version, message) => {
        fake.threshold = { global: { lines: 90 } };
        fake.version = version;
        fake.coverageOf = coverage({ [join(root, 'a.spec.ts')]: '/src/a.ts', '/nobody': '/src/b.ts' });
        const error = await failure(
          runGroups(options({ mergeCoverageTo: join(root, 'cov', 'coverage-final.json') })),
        );
        expect({ code: error.exitCode, message: error.message }).toEqual({ code: 1, message });
      },
    );

    it('a partial run: the threshold is not checked, and this is named', async () => {
      fake.threshold = { global: { lines: 90 } };
      fake.coverageOf = coverage({ [join(root, 'a.spec.ts')]: '/src/a.ts', '/nobody': '/src/b.ts' });
      await runGroups(options({ mergeCoverageTo: join(root, 'cov', 'c.json'), changedSince: 'main' }));
      expect(lines).toContain(
        '[jest groups] the coverage threshold is not checked: the run did not cover the whole suite',
      );
    });

    it('a shard of two sees 50 %: the threshold is not checked; shard 1/1 is the whole suite, the threshold is checked', async () => {
      fake.threshold = { global: { lines: 90 } };
      fake.coverageOf = coverage({ [join(root, 'a.spec.ts')]: '/src/a.ts', '/nobody': '/src/b.ts' });
      await runGroups(
        options({ mergeCoverageTo: join(root, 'cov', 'c.json'), shard: { index: 1, count: 2 } }),
      );
      expect(lines).toContain(
        '[jest groups] the coverage threshold is not checked: the run did not cover the whole suite',
      );

      const error = await failure(
        runGroups(options({ mergeCoverageTo: join(root, 'cov', 'c.json'), shard: { index: 1, count: 1 } })),
      );
      expect(error.exitCode).toBe(1);
      expect(error.message).toContain('threshold (90%)');
    });
  });

  describe('vitest coverage merging (--merge-reports)', () => {
    /** A fake vitest: the selection, a group (a report and a blob), the merge by a given outcome. */
    const vitest =
      (merge: ProcessResult): ProcessRunner =>
      async (_executable, args) => {
        const value = (prefix: string) => args.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
        if (args.includes('list')) {
          return { status: 0, stdout: JSON.stringify([{ file: join(root, 'a.test.js') }]) };
        }
        if (args.some((arg) => arg.startsWith('--merge-reports='))) {
          const dir = value('--coverage.reportsDirectory=') ?? '';
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, 'coverage-final.json'), '{}');
          writeFileSync(
            value('--outputFile.json=') ?? '',
            JSON.stringify({ success: true, testResults: [] }),
          );
          return merge;
        }
        const blob = value('--outputFile.blob=') ?? '';
        mkdirSync(dirname(blob), { recursive: true });
        writeFileSync(blob, 'blob');
        writeFileSync(
          value('--outputFile.json=') ?? '',
          JSON.stringify({
            success: true,
            numTotalTests: 1,
            testResults: [
              { name: join(root, 'a.test.js'), assertionResults: [{ status: 'passed', fullName: 'a' }] },
            ],
          }),
        );
        return { status: 0, stdout: '', outcome: 'exited' };
      };
    const runVitest = (merge: ProcessResult) => {
      writeFileSync(join(root, 'a.test.js'), "it('a', f);\n");
      return runGroups(
        options({ tool: 'vitest', run: vitest(merge), mergeCoverageTo: join(root, 'cov', 'c.json') }),
      );
    };

    it('the merge was taken down by the time ceiling: a runner refusal with a reason, not "the threshold is not met"', async () => {
      const error = await failure(runVitest({ status: null, stdout: '', outcome: 'timeout' }));
      expect(error.exitCode).toBe(2);
      expect(error.message).toContain(
        'coverage merging (vitest --merge-reports) was taken down by the time ceiling',
      );
    });

    it('code 1 with green tests: the threshold is not met (code 1); code 0: the coverage is written', async () => {
      const failed = await failure(runVitest({ status: 1, stdout: '', outcome: 'exited' }));
      expect(failed.exitCode).toBe(1);
      expect(failed.message).toContain('the coverage threshold is not met');
      await runVitest({ status: 0, stdout: '', outcome: 'exited' });
      expect(existsSync(join(root, 'cov', 'c.json'))).toBe(true);
    });
  });

  describe('counting without running (--collect-tests)', () => {
    const collectCalls = () => fake.calls.filter((call) => call.args.includes('--collectTests'));

    it('batches no longer than the command line budget, like groups', async () => {
      // A long directory, so that the paths do not fit into one batch even on a system with a short tmp (Linux CI).
      const deep = 'd'.repeat(120);
      mkdirSync(join(root, deep));
      specs(Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`${deep}/s${index}.spec.ts`, 2])));
      const budget = 700;
      await runGroups(options({ collectTests: true, argvBudgetBytes: budget }));
      const calls = collectCalls();
      expect(calls.length).toBeGreaterThan(1);
      for (const call of calls) {
        const bytes = ['jest', ...call.args].reduce((total, arg) => total + Buffer.byteLength(arg) + 1, 0);
        expect(bytes).toBeLessThanOrEqual(budget);
      }
      expect(
        calls.flatMap((call) => call.args.slice(call.args.indexOf('--runTestsByPath') + 1)),
      ).toHaveLength(6);
    });

    it('counting does not collect coverage: the coverage flags of the command are removed, --coverage=false', async () => {
      specs({ 'a.spec.ts': 2 });
      fake.coverageOf = () => ({});
      await runGroups(
        options({
          collectTests: true,
          command: ['jest', '--coverage', '--coverageThreshold={"global":{"lines":1}}'],
          mergeCoverageTo: join(root, 'cov', 'c.json'),
        }),
      );
      const [call] = collectCalls();
      expect(call?.args).toContain('--coverage=false');
      expect(call?.args).not.toContain('--coverage');
      expect(call?.args.some((arg) => arg.startsWith('--coverageThreshold'))).toBe(false);
    });

    it('a dry run does not load files: counting is skipped, and this is named', async () => {
      specs({ 'a.spec.ts': 2 });
      await runGroups(options({ collectTests: true, dryRun: true }));
      expect(collectCalls()).toEqual([]);
      expect(lines.join('\n')).toContain('counting without running (--collect-tests) is skipped');
    });

    it('counting taken down by the time ceiling: the reason is named, the plan is the old one', async () => {
      specs({ 'a.spec.ts': 2 });
      fake.outcomes.set(1, 'timeout');
      await runGroups(options({ collectTests: true }));
      expect(lines.join('\n')).toContain('counting without running failed: taken down by the time ceiling');
    });
  });
});
