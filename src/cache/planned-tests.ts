import { GROUP_DEFAULTS } from '../constants/group-defaults.constant';
import type { CacheEntry } from '../types/cache-entry.type';
import type { Estimator } from '../types/estimator.type';
import type { FileStamp } from '../types/file-stamp.type';
import type { TestAssessment } from '../types/test-assessment.type';
import { isFresh } from './is-fresh';

/**
 * The number of tests of a file for the plan.
 *
 * - The fingerprint is the same as before the run that gave the fact: the fact.
 * - The file changed: the largest of: the fact; the fact plus the growth of visible tests
 *   multiplied by the calibration of THIS file (the fact / the estimate of the same content,
 *   no less than 1); the fact grown in proportion to the file size. Previously it was
 *   "the larger of the fact and the estimate × 1.25", and the estimate underestimates files with
 *   tables by 2-20 times: a file with a fact of 130 and an estimate of 11 after +25 tests
 *   was planned at 130, and the group came out at 305 with a ceiling of 300. The size catches
 *   growth the text does not show (table rows from a variable).
 *   Entries without an estimate (before 0.6.0): the old "larger of the fact and the estimate × 1.25"
 *   plus growth by size.
 * - No history: the estimate × 1.25; if the text does not prove the number
 *   (`certain: false`), `unknownWeight` (a full group of the plan): such a file
 *   goes in a group of its own, and its unknown number does not push its neighbours
 *   over the ceiling.
 *
 * `assess` is the estimate of the CURRENT text without a margin (for a file in several
 * projects, multiplied by the number of copies), called only when needed;
 * `estimator` is what it was obtained with. An entry estimate by another estimator is
 * like an entry without an estimate: it cannot be used for calibration.
 */
export const plannedTests = (
  entry: CacheEntry | undefined,
  stamp: FileStamp | null,
  assess: () => TestAssessment,
  unknownWeight: number,
  estimator: Estimator,
): number => {
  if (entry === undefined) {
    const now = assess();
    const estimated = Math.ceil(now.tests * GROUP_DEFAULTS.ESTIMATE_MARGIN);
    return now.certain ? estimated : Math.max(unknownWeight, estimated);
  }
  if (isFresh(entry, stamp)) {
    return entry.tests;
  }
  const now = assess();
  const candidates = [entry.tests];
  const estimate =
    entry.estimator === undefined || entry.estimator === estimator ? entry.estimate : undefined;
  if (estimate === undefined) {
    candidates.push(Math.ceil(now.tests * GROUP_DEFAULTS.ESTIMATE_MARGIN));
  } else if (now.tests > estimate) {
    const calibration = Math.max(1, entry.tests / estimate);
    candidates.push(entry.tests + Math.ceil((now.tests - estimate) * calibration));
  }
  if (stamp !== null && entry.size > 0 && stamp.size > entry.size) {
    candidates.push(Math.ceil((entry.tests * stamp.size) / entry.size));
  }
  return Math.max(...candidates);
};
