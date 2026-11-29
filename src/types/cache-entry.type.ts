import type { Estimator } from './estimator.type';

/**
 * A fact about a spec file from a previous run. Fresh only while the file has the same
 * `mtimeMs` and `size` as BEFORE the run that gave the fact: an edit after it
 * and the number is planned again (`plannedTests`): the fact, growth by the text with
 * the calibration of this file, growth of the size.
 */
export interface CacheEntry {
  readonly tests: number;
  readonly mtimeMs: number;
  readonly size: number;
  /** The file execution time in the previous run, ms (from the report); absent means unknown. */
  readonly durationMs?: number;
  /**
   * The text estimate of THE SAME content that gave the fact (without a margin). The pair
   * "fact / estimate" calibrates the file estimate: an edit that added k visible
   * tests is planned as k × (fact / estimate), not as k. Absent means an entry before
   * 0.6.0.
   */
  readonly estimate?: number;
  /**
   * The `estimate` estimator. An estimate by another estimator (the project moved to
   * TypeScript 7 without typescript6 or installed it) does not calibrate: previously
   * "fact 8 / regex 1" multiplied the growth visible to the AST by 8. Absent means an entry
   * before 0.6.1: it is considered an estimate of the CURRENT estimator (that was the case for all except
   * projects on TypeScript 7, which did not run at all before 0.6.1).
   */
  readonly estimator?: Estimator;
}
