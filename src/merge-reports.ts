import { mergeSnapshotSummaries } from './merge-snapshot-summaries';
import type { JestReport } from './types/jest-report.type';

type CounterKey =
  | 'numTotalTests'
  | 'numPassedTests'
  | 'numFailedTests'
  | 'numPendingTests'
  | 'numTodoTests'
  | 'numTotalTestSuites'
  | 'numPassedTestSuites'
  | 'numFailedTestSuites'
  | 'numPendingTestSuites'
  | 'numRuntimeErrorTestSuites';

const COUNTERS: readonly CounterKey[] = [
  'numTotalTests',
  'numPassedTests',
  'numFailedTests',
  'numPendingTests',
  'numTodoTests',
  'numTotalTestSuites',
  'numPassedTestSuites',
  'numFailedTestSuites',
  'numPendingTestSuites',
  'numRuntimeErrorTestSuites',
];

/**
 * Merging the group reports into the shape of one `jest --json`: it is read by the checks
 * after the run (assert-no-skipped). An empty list is a caller failure, not
 * "a successful empty report": `[].every()` would return success=true. The snapshot summary
 * and the open handles come from ALL groups (previously from the first).
 */
export const mergeReports = (reports: readonly JestReport[]): JestReport => {
  const [first] = reports;
  if (first === undefined) {
    throw new Error('mergeReports: there is not a single group report');
  }
  const counters = Object.fromEntries(
    COUNTERS.map((key) => [key, reports.reduce((total, report) => total + (report[key] ?? 0), 0)]),
  ) as Record<CounterKey, number>;
  const snapshot = mergeSnapshotSummaries(
    reports.flatMap((report) =>
      typeof report.snapshot === 'object' && report.snapshot !== null
        ? [report.snapshot as Record<string, unknown>]
        : [],
    ),
  );
  const openHandles = reports.flatMap((report) =>
    Array.isArray(report.openHandles) ? (report.openHandles as unknown[]) : [],
  );
  return {
    ...first,
    ...counters,
    ...(snapshot === undefined ? {} : { snapshot }),
    openHandles,
    wasInterrupted: reports.some((report) => report.wasInterrupted === true),
    startTime: Math.min(...reports.map((report) => report.startTime ?? 0)),
    success: reports.every((report) => report.success === true),
    testResults: reports.flatMap((report) => report.testResults ?? []),
  };
};
