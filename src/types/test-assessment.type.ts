/**
 * An estimate of the number of tests of a file by its text. `certain: false`: the text does not
 * show the number: a test inside a repeat of unknown length (a table from an import,
 * a loop with a condition) or not a single visible test call (the tests are built by
 * a helper). Such an estimate cannot be trusted even with a margin.
 */
export interface TestAssessment {
  readonly tests: number;
  readonly certain: boolean;
}
