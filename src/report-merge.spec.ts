import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkReportFile } from './check-report-file';
import { escapeXml } from './escape-xml';
import { findRunFailures } from './find-run-failures';
import { mergeReports } from './merge-reports';
import { mergeSnapshotSummaries } from './merge-snapshot-summaries';
import { parseListTestsOutput } from './parse-list-tests-output';
import { toJunitXml } from './to-junit-xml';

describe('mergeReports: snapshots and open handles come from all groups', () => {
  const snapshot = (over: Record<string, unknown>) => ({
    added: 0,
    didUpdate: false,
    failure: false,
    filesAdded: 0,
    filesRemoved: 0,
    filesRemovedList: [] as string[],
    filesUnmatched: 0,
    filesUpdated: 0,
    matched: 0,
    total: 0,
    unchecked: 0,
    uncheckedKeysByFile: [] as unknown[],
    unmatched: 0,
    updated: 0,
    ...over,
  });

  it('counters as a sum, failure if at least one group, unchecked keys as a list', () => {
    const merged = mergeReports([
      { success: true, snapshot: snapshot({ matched: 3, total: 3 }), openHandles: [] },
      {
        success: false,
        snapshot: snapshot({
          matched: 1,
          unchecked: 2,
          total: 3,
          failure: true,
          uncheckedKeysByFile: [{ filePath: 'b', keys: ['k'] }],
        }),
        openHandles: [{ message: 'TCPSERVERWRAP' }],
      },
    ]);
    expect(merged.snapshot).toEqual(
      snapshot({
        matched: 4,
        unchecked: 2,
        total: 6,
        failure: true,
        uncheckedKeysByFile: [{ filePath: 'b', keys: ['k'] }],
      }),
    );
    expect(merged.openHandles).toEqual([{ message: 'TCPSERVERWRAP' }]);
  });

  it('jest finds obsolete snapshot files in EACH group: a union, not a sum', () => {
    const orphan = snapshot({
      filesRemoved: 1,
      filesRemovedList: ['/p/__snapshots__/gone.spec.ts.snap'],
      failure: true,
    });
    const merged = mergeSnapshotSummaries([orphan, orphan, orphan]);
    expect(merged?.filesRemoved).toBe(1);
    expect(merged?.filesRemovedList).toEqual(['/p/__snapshots__/gone.spec.ts.snap']);
  });

  it('groups without snapshots (not jest) have no field; an interrupted group gives wasInterrupted', () => {
    const merged = mergeReports([{ success: true }, { success: true, wasInterrupted: true }]);
    expect(merged.snapshot).toBeUndefined();
    expect(merged.wasInterrupted).toBe(true);
    expect(mergeReports([{ success: true }]).wasInterrupted).toBe(false);
  });
});

describe('toJunitXml', () => {
  it('suites, failures, skipped tests, a suite that did not load as an error; control characters removed', () => {
    const xml = toJunitXml(
      {
        testResults: [
          {
            name: '/p/src/a.spec.ts',
            startTime: 1000,
            endTime: 1500,
            assertionResults: [
              { status: 'passed', fullName: 'a ok', duration: 12 },
              {
                status: 'failed',
                fullName: 'a <red>',
                failureMessages: ['\u001b[31mexpected 1\u001b[39m\nstack'],
              },
              { status: 'pending', fullName: 'a skip' },
            ],
          },
          {
            name: '/p/src/broken.spec.ts',
            status: 'failed',
            message: 'SyntaxError: x',
            assertionResults: [],
          },
        ],
      } as never,
      '/p',
    );
    expect(xml).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<testsuites name="jest-groups" tests="4" failures="1" errors="1" skipped="1">',
        '  <testsuite name="src/a.spec.ts" tests="3" failures="1" errors="0" skipped="1" time="0.500">',
        '    <testcase classname="src/a.spec.ts" name="a ok" time="0.012"/>',
        '    <testcase classname="src/a.spec.ts" name="a &lt;red&gt;" time="0">',
        '      <failure message="expected 1">expected 1\nstack</failure>',
        '    </testcase>',
        '    <testcase classname="src/a.spec.ts" name="a skip" time="0">',
        '      <skipped/>',
        '    </testcase>',
        '  </testsuite>',
        '  <testsuite name="src/broken.spec.ts" tests="1" failures="0" errors="1" skipped="0" time="0">',
        '    <testcase classname="src/broken.spec.ts" name="src/broken.spec.ts" time="0">',
        '      <error message="SyntaxError: x">SyntaxError: x</error>',
        '    </testcase>',
        '  </testsuite>',
        '</testsuites>',
        '',
      ].join('\n'),
    );
  });

  it('escapeXml: five entities and characters not allowed in XML', () => {
    expect(escapeXml(`<a href="x">'&'</a>\u0007`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;',
    );
  });
});

describe('checkReportFile (jest-assert-no-skipped)', () => {
  let dir = '';
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'jest-groups-check-')));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const check = (report: unknown, allowPartial = false) => {
    writeFileSync(join(dir, 'r.json'), JSON.stringify(report));
    return checkReportFile(join(dir, 'r.json'), allowPartial);
  };
  const green = {
    success: true,
    numTotalTests: 1,
    testResults: [{ name: 'a', assertionResults: [{ status: 'passed', fullName: 'x' }] }],
  };

  it('a clean report: 0', () => {
    expect(check(green).exitCode).toBe(0);
  });

  it('a partial report without --allow-partial: refused; with it: checked as usual', () => {
    const partial = { ...green, jestGroups: { tool: 'jest', groups: 1, partial: 'changed-since main' } };
    expect(check(partial)).toEqual({
      exitCode: 1,
      lines: [
        'FAILED: the report is partial (changed-since main): it does not cover the whole suite; for a quick run pass --allow-partial explicitly',
      ],
    });
    expect(check(partial, true).exitCode).toBe(0);
  });

  it('an empty partial one ("nothing changed") with --allow-partial: 0; an empty full one: refused', () => {
    const empty = { success: true, numTotalTests: 0, testResults: [] };
    expect(
      check({ ...empty, jestGroups: { tool: 'jest', groups: 0, partial: 'changed-since HEAD' } }, true)
        .exitCode,
    ).toBe(0);
    expect(check(empty, true).exitCode).toBe(1);
  });

  it('a shard is not a partial report: it is checked without --allow-partial', () => {
    expect(check({ ...green, jestGroups: { tool: 'jest', groups: 1, shard: '1/2' } }).exitCode).toBe(0);
  });
});

describe('mutation gaps: parsing the selection', () => {
  it('of two string arrays, the LAST (the first is a wrapper echo)', () => {
    expect(parseListTestsOutput('noise\n["/old.spec.ts"]\n["/a.spec.ts","/b.spec.ts"]\n')).toEqual([
      '/a.spec.ts',
      '/b.spec.ts',
    ]);
  });

  it('an escaped quote in a path does not close the string too early', () => {
    expect(parseListTestsOutput('["/app/x\\"]/a.spec.ts"]\n')).toEqual(['/app/x"]/a.spec.ts']);
  });

  it('an unclosed last array: the previous complete one is taken', () => {
    expect(parseListTestsOutput('["/a.spec.ts"]\n[\n  "/b.spec.ts",\n')).toEqual(['/a.spec.ts']);
  });
});

describe('mutation gaps: findRunFailures, "the suite did not load"', () => {
  it('a failed suite WITH tests is not "did not load" (those are failed tests)', () => {
    const reasons = findRunFailures({
      success: false,
      numFailedTests: 1,
      testResults: [
        { name: 'a', status: 'failed', assertionResults: [{ status: 'failed', fullName: 'x' }] } as never,
      ],
    });
    expect(reasons).toEqual(['the report did not succeed (success: false)', 'failed tests: 1']);
  });

  it('a successful suite without tests is not "did not load"', () => {
    expect(
      findRunFailures({
        success: true,
        testResults: [{ name: 'a', status: 'passed', assertionResults: [] } as never],
      }),
    ).toEqual([]);
  });

  it('a failed suite without tests: "did not load"', () => {
    expect(
      findRunFailures({
        success: true,
        testResults: [{ name: 'a', status: 'failed', assertionResults: [] } as never],
      }),
    ).toEqual(['a: the suite did not load: not a single test']);
  });
});
