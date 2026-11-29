import { JestGroupsError } from './jest-groups.error';
import { mergeShardReports } from './merge-shard-reports';
import type { JestReport } from './types/jest-report.type';
import type { ReportMeta } from './types/report-meta.type';

/** A shard report in the shape the runner writes: tests per file, a shard mark with the plan and the files. */
const shard = (
  index: number,
  count: number,
  files: string[],
  meta: Partial<ReportMeta> = {},
): { path: string; report: JestReport } => ({
  path: `shard-${index}.json`,
  report: {
    success: true,
    numTotalTests: files.length,
    numPassedTests: files.length,
    numTotalTestSuites: files.length,
    testResults: files.map((file) => ({
      name: `/repo/${file}`,
      assertionResults: [{ status: 'passed', fullName: file }],
    })),
    jestGroups: {
      tool: 'jest',
      groups: 1,
      partial: `shard ${index}/${count}`,
      shard: `${index}/${count}`,
      plan: 'p1',
      files,
      ...meta,
    },
  } as JestReport,
});

const refusal = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(JestGroupsError);
    return (error as JestGroupsError).message;
  }
  throw new Error('the merge did not refuse');
};

describe('mergeShardReports', () => {
  it('all shards of one layout: a report of the whole suite: not partial, tests and groups added up', () => {
    const merged = mergeShardReports([shard(2, 2, ['b.spec.ts']), shard(1, 2, ['a.spec.ts', 'c.spec.ts'])]);
    expect(merged.jestGroups).toEqual({ tool: 'jest', groups: 2, shards: 2 });
    expect(merged.numTotalTests).toBe(3);
    // The report order is by the shard number, not by the argument order.
    expect((merged.testResults ?? []).map((suite) => suite.name)).toEqual([
      '/repo/a.spec.ts',
      '/repo/c.spec.ts',
      '/repo/b.spec.ts',
    ]);
  });

  it('a missing shard: refused with its number: a missing CI machine does not look like a clean run', () => {
    expect(
      refusal(() => mergeShardReports([shard(1, 3, ['a.spec.ts']), shard(3, 3, ['c.spec.ts'])])),
    ).toContain('no reports of shards 2/3');
  });

  it('a shard twice: refused', () => {
    expect(
      refusal(() =>
        mergeShardReports([
          shard(1, 2, ['a.spec.ts']),
          shard(1, 2, ['a.spec.ts']),
          shard(2, 2, ['b.spec.ts']),
        ]),
      ),
    ).toContain('a shard is given twice: 1/2');
  });

  it.each([
    ['another plan', { plan: 'p2' }, 'plan p2 ≠ p1'],
    ['another tool', { tool: 'vitest' }, 'tool vitest ≠ jest'],
    ['other partiality reasons', { partial: 'changed-since main, shard 2/2' }, 'partiality reasons'],
  ])('%s: shards of different runs, refused', (_, meta, message) => {
    expect(
      refusal(() => mergeShardReports([shard(1, 2, ['a.spec.ts']), shard(2, 2, ['b.spec.ts'], meta)])),
    ).toContain(message);
  });

  it('a different number of shards: refused', () => {
    expect(
      refusal(() =>
        mergeShardReports([
          shard(1, 2, ['a.spec.ts']),
          shard(2, 3, ['b.spec.ts'], { shard: '2/3', partial: 'shard 2/3' }),
        ]),
      ),
    ).toContain('shards 3 ≠ 2');
  });

  it('a file in two shards: refused with the file', () => {
    expect(
      refusal(() =>
        mergeShardReports([shard(1, 2, ['a.spec.ts', 'x.spec.ts']), shard(2, 2, ['b.spec.ts', 'x.spec.ts'])]),
      ),
    ).toContain('x.spec.ts (shard-1.json and shard-2.json)');
  });

  it('a shared partiality reason other than the shard stays in the merged report', () => {
    const merged = mergeShardReports([
      shard(1, 2, ['a.spec.ts'], { partial: 'changed-since main, shard 1/2' }),
      shard(2, 2, ['b.spec.ts'], { partial: 'changed-since main, shard 2/2' }),
    ]);
    expect(merged.jestGroups).toEqual({ tool: 'jest', groups: 2, shards: 2, partial: 'changed-since main' });
  });

  it('not a shard report, a report without a plan (an old version) and an empty list: refused', () => {
    const plain = {
      path: 'plain.json',
      report: { success: true, testResults: [], jestGroups: { tool: 'jest', groups: 1 } },
    };
    expect(refusal(() => mergeShardReports([plain as never]))).toContain('not a shard report');
    const old = shard(1, 1, ['a.spec.ts']);
    const { plan: _plan, files: _files, ...rest } = old.report.jestGroups as ReportMeta;
    expect(
      refusal(() => mergeShardReports([{ ...old, report: { ...old.report, jestGroups: rest } }])),
    ).toContain('before 0.9.0');
    expect(refusal(() => mergeShardReports([]))).toContain('nothing to merge');
  });
});
