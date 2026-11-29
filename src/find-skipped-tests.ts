import type { JestReport } from './types/jest-report.type';

/**
 * Skip statuses. The status type of Jest 30 (`Status` in @jest/types, which also
 * types `AssertionResult.status` in @jest/test-result) is `passed | failed |
 * skipped | pending | todo | disabled | focused`. jest-circus (the default
 * runner) returns four of them: `it.skip`, `xit` and tests of `describe.skip` give
 * `pending`, `test.todo` gives `todo`, the rest `passed`/`failed`
 * (jestAdapterInit.js, parsing the test result). `skipped` and `disabled` are in the type,
 * and circus does not return them, but the report is not written by it alone: the project
 * `testRunner` can be different (jest-jasmine2, a third-party one), and a status from the shared type is
 * its legitimate answer. Removing them would mean letting a skip of such a runner pass
 * silently; an extra status in the set costs nothing.
 * `focused` is a test that ran (`fit`), not a skip: the neighbours it skipped
 * come as `pending`.
 */
const SKIPPED_STATUSES: ReadonlySet<string> = new Set(['pending', 'skipped', 'todo', 'disabled']);

/**
 * The skipped tests of a report as "file: name". Commit checks set all
 * storage addresses, so a skip there means unchecked, not "not configured".
 */
export const findSkippedTests = (report: JestReport): string[] =>
  (report.testResults ?? []).flatMap((suite) =>
    (suite.assertionResults ?? [])
      .filter((test) => SKIPPED_STATUSES.has(test.status))
      .map((test) => `${suite.name}: ${test.fullName}`),
  );
