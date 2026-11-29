/** The part of the `jest --json` report the runner reads. The other fields are carried over as is. */
export interface JestAssertion {
  readonly status: string;
  readonly fullName: string;
}

export interface JestSuiteResult {
  readonly name: string;
  /** `passed` / `failed` (the file did not load or failed). */
  readonly status?: string;
  readonly assertionResults?: readonly JestAssertion[];
}

export interface JestReport {
  readonly numTotalTests?: number;
  readonly numPassedTests?: number;
  readonly numFailedTests?: number;
  readonly numPendingTests?: number;
  readonly numTodoTests?: number;
  readonly numTotalTestSuites?: number;
  readonly numPassedTestSuites?: number;
  readonly numFailedTestSuites?: number;
  readonly numPendingTestSuites?: number;
  readonly numRuntimeErrorTestSuites?: number;
  readonly startTime?: number;
  readonly success?: boolean;
  readonly testResults?: readonly JestSuiteResult[];
  readonly [extra: string]: unknown;
}
