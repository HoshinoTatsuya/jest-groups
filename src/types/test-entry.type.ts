/** A selection file and the number of tests in it: a fact from the cache or a text estimate. */
export interface TestEntry {
  readonly file: string;
  readonly tests: number;
  /** The expected file time, ms (from the cache); absent means unknown. */
  readonly durationMs?: number;
}
