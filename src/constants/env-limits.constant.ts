import { deepFreeze } from '../deep-freeze';

/**
 * The limits of the runner numeric variables (inclusive). The upper limit of tests and
 * workers is the runner promise (≤300 tests, ≤2 workers), not a tuning: without
 * it `JEST_GROUP_WORKERS=16` in the CI environment or in `.envrc` would bring back
 * exactly the run that sent a laptop into a reboot on 09.11.2026.
 * The other limits cut off values at which the protection stops meaning
 * anything (a time ceiling of a day, waiting for the machine to be normal for an hour).
 */
export const ENV_LIMITS = {
  JEST_GROUP_MAX_TESTS: { min: 1, max: 300 },
  JEST_GROUP_WORKERS: { min: 1, max: 2 },
  JEST_GROUP_TIMEOUT_S: { min: 1, max: 4 * 3600 },
  JEST_GROUP_KILL_GRACE_S: { min: 1, max: 120 },
  JEST_GROUP_MAX_RSS_MB: { min: 64, max: 1024 * 1024 },
  JEST_GROUP_MIN_FREE_MB: { min: 0, max: 1024 * 1024 },
  JEST_GROUP_MAX_LOAD_PERCENT: { min: 10, max: 1000 },
  JEST_GROUP_MACHINE_WAIT_S: { min: 1, max: 3600 },
  JEST_GROUP_MAX_SECONDS: { min: 1, max: 4 * 3600 },
  /** 1: a fact above the ceiling is a failure (the default), 0: a line in the log. */
  JEST_GROUPS_STRICT: { min: 0, max: 1 },
} as const;

deepFreeze(ENV_LIMITS);
