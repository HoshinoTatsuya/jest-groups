import type { JestReport } from './types/jest-report.type';

/**
 * Why a jest report is not "everything passed": failed tests, failed suites (a file
 * load error gives a suite without a single test: there are no skipped ones in it, and a check
 * of skipped ones alone would consider it clean), a report without a list of suites. An empty answer means
 * the report is clean.
 *
 * External audit of 13.11.2026: `jest-assert-no-skipped` looked only at skipped tests and
 * returned 0 on a report with failed suites. In `jest-groups &&` chains it was never
 * reached (the runner fails earlier), but a separate call was falsely green.
 */
export const findRunFailures = (report: JestReport): string[] => {
  const reasons: string[] = [];
  if (!Array.isArray(report.testResults)) {
    reasons.push('the report has no list of suites (testResults): what was run cannot be determined');
  }
  if (report.success !== true) {
    reasons.push(`the report did not succeed (success: ${JSON.stringify(report.success)})`);
  }
  if ((report.numFailedTests ?? 0) > 0) {
    reasons.push(`failed tests: ${report.numFailedTests}`);
  }
  if ((report.numFailedTestSuites ?? 0) > 0) {
    reasons.push(`failed suites: ${report.numFailedTestSuites}`);
  }
  if ((report.numRuntimeErrorTestSuites ?? 0) > 0) {
    reasons.push(`suites with a runtime error: ${report.numRuntimeErrorTestSuites}`);
  }
  for (const suite of report.testResults ?? []) {
    const status = (suite as { status?: unknown }).status;
    if (status === 'failed' && (suite.assertionResults ?? []).length === 0) {
      reasons.push(`${suite.name}: the suite did not load: not a single test`);
    }
  }
  return reasons;
};
