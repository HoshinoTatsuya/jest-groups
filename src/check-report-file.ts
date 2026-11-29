import { readFileSync } from 'node:fs';

import { findRunFailures } from './find-run-failures';
import { findSkippedTests } from './find-skipped-tests';
import type { JestReport } from './types/jest-report.type';
import type { ReportMeta } from './types/report-meta.type';

/**
 * Checking a report for `jest-assert-no-skipped`: the run succeeded (neither failed
 * tests nor failed suites), not a single skipped test and at least one
 * executed. "No skipped tests" is indistinguishable from "no tests found", so
 * an empty report is a failure. A partial runner report (`jestGroups.partial`:
 * resuming, "changed only") is a failure without `allowPartial`: otherwise
 * a quick run would look like a check of the whole suite; with it an empty partial one
 * ("no changed specs") is not a failure.
 *
 * Codes: 0 clean, 1 tests, 2 the report was not read (the run did not get to the report).
 */
export const checkReportFile = (
  path: string,
  allowPartial: boolean,
): { readonly exitCode: 0 | 1 | 2; readonly lines: readonly string[] } => {
  let report: JestReport;
  try {
    report = JSON.parse(readFileSync(path, 'utf8')) as JestReport;
  } catch (error) {
    return {
      exitCode: 2,
      lines: [
        `FAILED: report ${path} could not be read: ${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }
  const meta = report.jestGroups as ReportMeta | undefined;
  const partial = typeof meta?.partial === 'string' ? meta.partial : undefined;
  if (partial !== undefined && !allowPartial) {
    return {
      exitCode: 1,
      lines: [
        `FAILED: the report is partial (${partial}): it does not cover the whole suite; ` +
          'for a quick run pass --allow-partial explicitly',
      ],
    };
  }
  if ((report.numTotalTests ?? 0) === 0) {
    if (partial !== undefined && Array.isArray(report.testResults) && report.testResults.length === 0) {
      return { exitCode: 0, lines: [`Partial run (${partial}): there was nothing to run`] };
    }
    return { exitCode: 1, lines: ['FAILED: jest did not find a single test'] };
  }
  const failures = findRunFailures(report);
  if (failures.length > 0) {
    return {
      exitCode: 1,
      lines: ['FAILED: the run did not succeed', ...failures.map((line) => `  ${line}`)],
    };
  }
  const skipped = findSkippedTests(report);
  if (skipped.length > 0) {
    return {
      exitCode: 1,
      lines: [`FAILED: skipped tests: ${skipped.length}`, ...skipped.map((line) => `  ${line}`)],
    };
  }
  return { exitCode: 0, lines: [`No skipped tests, executed: ${report.numTotalTests}`] };
};
