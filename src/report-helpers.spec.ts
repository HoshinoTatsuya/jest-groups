import { findRunFailures } from './find-run-failures';
import { findSkippedTests } from './find-skipped-tests';
import { mergeReports } from './merge-reports';
import { parseListTestsOutput } from './parse-list-tests-output';
import { readPositiveInt } from './read-positive-int';

describe('parseListTestsOutput', () => {
  it('takes the last array line, skipping the wrapper header', () => {
    expect(parseListTestsOutput('> pnpm run test\n["/a.spec.ts","/b.spec.ts"]\n')).toEqual([
      '/a.spec.ts',
      '/b.spec.ts',
    ]);
  });

  it('an array not of strings is not a selection', () => {
    expect(parseListTestsOutput('[1,2]\n')).toBeNull();
  });

  it('no list: null, not an empty selection', () => {
    expect(parseListTestsOutput('nothing\n')).toBeNull();
  });

  it('an empty list is an empty selection (the caller decides on the refusal)', () => {
    expect(parseListTestsOutput('[]\n')).toEqual([]);
  });

  // jest itself prints the selection on one line, but the command after `--` may be
  // a wrapper with indentation. A line-by-line search saw only `[` in such output and
  // answered "no list". Log lines after the array also come from wrappers.
  it('an array with indentation, one line per element (CRLF, a log after it): a selection, not "no list"', () => {
    const files = ['/a.spec.ts', '/app/[id]/b.spec.ts'];
    const stdout = `> wrapper\r\n${JSON.stringify(files, null, 2).replaceAll('\n', '\r\n')}\r\n[info] done\r\n`;
    expect(parseListTestsOutput(stdout)).toEqual(files);
  });

  it('brackets inside a path are neither the start nor the end of an array', () => {
    // A `[]` in a path, taken for the start of an array, would be read as an empty selection.
    expect(parseListTestsOutput('["/app/[]/a.spec.ts"]\n')).toEqual(['/app/[]/a.spec.ts']);
    // An unclosed `[` in a path, if counted as a bracket, would leave the array unclosed.
    expect(parseListTestsOutput('["/app/[slug/a.spec.ts"]\n')).toEqual(['/app/[slug/a.spec.ts']);
  });

  it('an unclosed array: null', () => {
    expect(parseListTestsOutput('[\n  "/a.spec.ts",\n')).toBeNull();
  });
});

describe('mergeReports', () => {
  it('sums the counters and merges the suite results', () => {
    const merged = mergeReports([
      { numTotalTests: 3, numFailedTests: 0, success: true, startTime: 20, testResults: [{ name: 'a' }] },
      { numTotalTests: 4, numFailedTests: 1, success: false, startTime: 10, testResults: [{ name: 'b' }] },
    ]);
    expect(merged.numTotalTests).toBe(7);
    expect(merged.numFailedTests).toBe(1);
    expect(merged.success).toBe(false);
    expect(merged.startTime).toBe(10);
    expect(merged.testResults?.map((suite) => suite.name)).toEqual(['a', 'b']);
  });

  it('success only if all groups succeeded', () => {
    expect(mergeReports([{ success: true }, { success: true }]).success).toBe(true);
    expect(mergeReports([{ success: true }, {}]).success).toBe(false);
  });

  it('an empty list of reports: an exception, not "success"', () => {
    expect(() => mergeReports([])).toThrow('not a single group report');
  });
});

describe('findSkippedTests', () => {
  it('finds pending, skipped, todo and disabled and does not touch passed/failed', () => {
    const skipped = findSkippedTests({
      testResults: [
        {
          name: 'a.spec.ts',
          assertionResults: [
            { status: 'passed', fullName: 'ok' },
            { status: 'failed', fullName: 'red' },
            { status: 'pending', fullName: 'p' },
            { status: 'skipped', fullName: 's' },
            { status: 'todo', fullName: 't' },
            { status: 'disabled', fullName: 'd' },
            // `fit`: the test ran: not a skip (the neighbours it skipped come as pending).
            { status: 'focused', fullName: 'f' },
          ],
        },
      ],
    });
    expect(skipped).toEqual(['a.spec.ts: p', 'a.spec.ts: s', 'a.spec.ts: t', 'a.spec.ts: d']);
  });
});

describe('readPositiveInt', () => {
  it('empty: the default value', () => {
    expect(readPositiveInt(undefined, 300, 'X')).toBe(300);
    expect(readPositiveInt('', 300, 'X')).toBe(300);
  });

  it('an integer greater than zero: as is', () => {
    expect(readPositiveInt('150', 300, 'X')).toBe(150);
  });

  it.each(['0', '-1', '1.5', 'abc'])('"%s": an exception, not a silent fallback', (raw) => {
    expect(() => readPositiveInt(raw, 300, 'X')).toThrow('X');
  });
});

describe('findRunFailures', () => {
  const ok = {
    success: true,
    numTotalTests: 2,
    numFailedTests: 0,
    numFailedTestSuites: 0,
    numRuntimeErrorTestSuites: 0,
    testResults: [
      { name: '/a.spec.ts', status: 'passed', assertionResults: [{ status: 'passed', fullName: 'a' }] },
    ],
  };

  it('a successful report: no reasons (control)', () => {
    expect(findRunFailures(ok)).toEqual([]);
  });

  it('a suite did not load (a syntax error): not a single test, no skipped tests: refused', () => {
    const report = {
      ...ok,
      success: false,
      numFailedTestSuites: 1,
      numRuntimeErrorTestSuites: 1,
      testResults: [{ name: '/broken.spec.ts', status: 'failed', assertionResults: [] }],
    };

    expect(findRunFailures(report)).toEqual(
      expect.arrayContaining(['/broken.spec.ts: the suite did not load: not a single test']),
    );
  });

  it('failed tests: refused, even if success is wrongly true', () => {
    expect(findRunFailures({ ...ok, numFailedTests: 1 })).toEqual(['failed tests: 1']);
  });

  /**
   * Each sign separately, with success: true: a check that set several
   * at once was green without any single one of them (the defences masked each
   * other).
   */
  it.each([
    ['numFailedTestSuites', 'failed suites: 1'],
    ['numRuntimeErrorTestSuites', 'suites with a runtime error: 1'],
  ])('%s > 0: refused by itself, even if success is wrongly true', (field, reason) => {
    expect(findRunFailures({ ...ok, [field]: 1 })).toEqual([reason]);
  });

  it('no testResults: refused', () => {
    const { testResults: _dropped, ...withoutResults } = ok;
    expect(findRunFailures(withoutResults)).toEqual([
      'the report has no list of suites (testResults): what was run cannot be determined',
    ]);
  });

  it('success is not true: refused', () => {
    expect(findRunFailures({ ...ok, success: false })).toEqual([
      'the report did not succeed (success: false)',
    ]);
  });
});
