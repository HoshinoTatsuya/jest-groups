import { createRequire } from 'node:module';

import type { FileCoverage } from '../types/file-coverage.type';
import { checkCoverageThreshold } from './check-coverage-threshold';
import { coveragePercent } from './coverage-percent';
import { summarizeCoverage } from './summarize-coverage';

/** istanbul of the version that computes jest coverage: the reference our own summary is checked against. */
const istanbul = createRequire(require.resolve('jest'))('istanbul-lib-coverage') as {
  createFileCoverage: (data: unknown) => {
    toSummary: () => { data: Record<string, { total: number; covered: number; pct: number }> };
  };
};

/** File coverage: statements on the lines `lines` with the counters `hits`, functions and branches. */
const file = (
  path: string,
  lines: number[],
  hits: number[],
  functions: number[] = [],
  branches: number[][] = [],
): FileCoverage => ({
  path,
  statementMap: Object.fromEntries(
    lines.map((line, id) => [String(id), { start: { line, column: 0 }, end: { line, column: 1 } }]),
  ),
  fnMap: Object.fromEntries(
    functions.map((_, id) => [
      String(id),
      {
        name: `f${id}`,
        decl: { start: { line: 1, column: 0 }, end: { line: 1, column: 1 } },
        loc: { start: { line: 1, column: 0 }, end: { line: 1, column: 1 } },
        line: 1,
      },
    ]),
  ),
  branchMap: Object.fromEntries(
    branches.map((arms, id) => [
      String(id),
      {
        type: 'if',
        line: 1,
        loc: { start: { line: 1, column: 0 }, end: { line: 1, column: 1 } },
        locations: arms.map(() => ({ start: { line: 1, column: 0 }, end: { line: 1, column: 1 } })),
      },
    ]),
  ),
  s: Object.fromEntries(hits.map((count, id) => [String(id), count])),
  f: Object.fromEntries(functions.map((count, id) => [String(id), count])),
  b: Object.fromEntries(branches.map((arms, id) => [String(id), arms])),
});

describe('summarizeCoverage: the same as istanbul', () => {
  it('a line is covered if at least one of its statements is covered; branches by outcomes', () => {
    const coverage = file('/p/a.ts', [1, 1, 2, 3], [1, 0, 0, 1], [1, 0], [[1, 0], [0]]);
    expect(summarizeCoverage(coverage)).toEqual({
      lines: { total: 3, covered: 2, pct: 66.66 },
      statements: { total: 4, covered: 2, pct: 50 },
      functions: { total: 2, covered: 1, pct: 50 },
      branches: { total: 3, covered: 1, pct: 33.33 },
    });
  });

  it('matches istanbul on a set of random coverages (a deterministic generator)', () => {
    let seed = 7;
    const next = (limit: number): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % limit;
    };
    for (let round = 0; round < 50; round++) {
      const count = 1 + next(30);
      const lines = Array.from({ length: count }, () => 1 + next(10));
      const hits = Array.from({ length: count }, () => (next(3) === 0 ? 0 : next(5)));
      const functions = Array.from({ length: next(6) }, () => next(2));
      const branches = Array.from({ length: next(5) }, () =>
        Array.from({ length: 1 + next(3) }, () => next(2)),
      );
      const coverage = file(`/p/r${round}.ts`, lines, hits, functions, branches);
      const reference = istanbul.createFileCoverage(coverage).toSummary().data;
      const own = summarizeCoverage(coverage);
      for (const key of ['lines', 'statements', 'functions', 'branches'] as const) {
        expect({ round, key, ...own[key] }).toEqual({
          round,
          key,
          total: reference[key]?.total,
          covered: reference[key]?.covered,
          pct: reference[key]?.pct,
        });
      }
    }
  });

  it('the percentage is truncated to hundredths, an empty metric is 100', () => {
    expect([
      coveragePercent(2, 3),
      coveragePercent(1, 3),
      coveragePercent(0, 0),
      coveragePercent(8999, 10000),
    ]).toEqual([66.66, 33.33, 100, 89.99]);
  });
});

describe('checkCoverageThreshold: the semantics and text of jest 30 (before 30.4)', () => {
  const JEST_30_2 = '30.2.0';
  const coverage = {
    '/p/src/a.ts': file('/p/src/a.ts', [1, 2], [1, 1]),
    '/p/src/b.ts': file('/p/src/b.ts', [1, 2], [1, 0]),
    '/p/lib/c.ts': file('/p/lib/c.ts', [1, 2, 3, 4], [0, 0, 0, 1]),
  };

  it('global by the sum of files: 4 of 8 lines gives 50 %', () => {
    expect(
      checkCoverageThreshold(coverage, { global: { lines: 60, statements: 50 } }, '/p', JEST_30_2),
    ).toEqual(['Jest: "global" coverage threshold for lines (60%) not met: 50%']);
  });

  it('the threshold is met: empty', () => {
    expect(checkCoverageThreshold(coverage, { global: { lines: 50 } }, '/p', JEST_30_2)).toEqual([]);
  });

  it('a negative threshold is a ceiling of uncovered items', () => {
    expect(checkCoverageThreshold(coverage, { global: { statements: -3 } }, '/p', JEST_30_2)).toEqual([
      'Jest: Uncovered count for statements (4) exceeds global threshold (3)',
    ]);
    expect(checkCoverageThreshold(coverage, { global: { statements: -4 } }, '/p', JEST_30_2)).toEqual([]);
  });

  it('a directory path is the sum of its files; those matched by the path are not counted in global', () => {
    expect(
      checkCoverageThreshold(coverage, { global: { lines: 75 }, './src/': { lines: 80 } }, '/p', JEST_30_2),
    ).toEqual([
      'Jest: "global" coverage threshold for lines (75%) not met: 25%',
      'Jest: "./src/" coverage threshold for lines (80%) not met: 75%',
    ]);
  });

  it('a glob is a threshold for EACH file, the name in the text is the file path', () => {
    expect(checkCoverageThreshold(coverage, { './src/*.ts': { lines: 100 } }, '/p', JEST_30_2)).toEqual([
      'Jest: "/p/src/b.ts" coverage threshold for lines (100%) not met: 50%',
    ]);
  });

  it('a path without data gives "not found"; the order of metrics is as in jest', () => {
    expect(
      checkCoverageThreshold(
        coverage,
        {
          './missing.ts': { lines: 1 },
          global: { functions: 100, lines: 100, branches: 100, statements: 100 },
        },
        '/p',
        JEST_30_2,
      ),
    ).toEqual([
      'Jest: Coverage data for ./missing.ts was not found.',
      'Jest: "global" coverage threshold for statements (100%) not met: 50%',
      'Jest: "global" coverage threshold for lines (100%) not met: 50%',
    ]);
  });
});

describe('the percent threshold text depends on the project jest version', () => {
  const coverage = { '/p/src/b.ts': file('/p/src/b.ts', [1, 2], [1, 0]) };
  const OLD = 'Jest: "global" coverage threshold for lines (60%) not met: 50%';
  const NEW = 'Jest: Coverage for lines (50%) does not meet "global" threshold (60%)';

  it.each([
    ['29.7.0', OLD],
    ['30.2.0', OLD],
    ['30.3.0', OLD],
    // jest 30.4.0 changed the text (@jest/reporters 30.3.0 → 30.4.0, CoverageReporter._checkThreshold).
    ['30.4.0', NEW],
    ['30.5.2', NEW],
    ['31.0.0-alpha.1', NEW],
    // No version or it is not parsed: the text of the newest jest.
    [null, NEW],
    ['x.y', NEW],
  ])('%s → %s', (version, text) => {
    expect(checkCoverageThreshold(coverage, { global: { lines: 60 } }, '/p', version)).toEqual([text]);
  });

  it('the uncovered ceiling and "not found" have one text in all versions', () => {
    const wide = { ...coverage, '/p/lib/c.ts': file('/p/lib/c.ts', [1, 2, 3, 4], [0, 0, 0, 1]) };
    for (const version of ['30.2.0', '30.5.2', null]) {
      expect(
        checkCoverageThreshold(wide, { global: { lines: -2 }, './gone/': { lines: 1 } }, '/p', version),
      ).toEqual([
        'Jest: Uncovered count for lines (4) exceeds global threshold (2)',
        'Jest: Coverage data for ./gone/ was not found.',
      ]);
    }
  });
});
