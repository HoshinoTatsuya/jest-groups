import { deepFreeze } from '../deep-freeze';

/**
 * The runner environment variables. Each numeric one is within `ENV_LIMITS`:
 * a value outside the limit is refused, not "as requested". Raising the test or worker
 * ceiling is impossible: that is exactly what the runner exists against.
 */
export const ENV_NAMES = {
  MAX_TESTS: 'JEST_GROUP_MAX_TESTS',
  WORKERS: 'JEST_GROUP_WORKERS',
  KEEP_GOING: 'JEST_GROUPS_KEEP_GOING',
  /** The ceiling of the argument length of one jest run, bytes (by platform by default). */
  ARGV_BUDGET: 'JEST_GROUP_ARGV_BUDGET',
  /** `1`: a group above the test ceiling (the fact, not the plan) is a runner failure, not a line in the log. */
  STRICT: 'JEST_GROUPS_STRICT',
  /** The time ceiling of one group, seconds: longer, and the group is taken down, a runner failure. */
  TIMEOUT: 'JEST_GROUP_TIMEOUT_S',
  /** How long to wait for an exit after SIGTERM before taking the group down with SIGKILL, seconds. */
  KILL_GRACE: 'JEST_GROUP_KILL_GRACE_S',
  /** The ceiling of the total memory (RSS) of the group processes, MB: more, and the group is taken down. */
  MAX_RSS: 'JEST_GROUP_MAX_RSS_MB',
  /** Before a group, wait until the free memory is no less than this, MB. */
  MIN_FREE: 'JEST_GROUP_MIN_FREE_MB',
  /** Before a group, wait until the one-minute load average is no more than this (×100 per core). */
  MAX_LOAD: 'JEST_GROUP_MAX_LOAD_PERCENT',
  /** How long to wait for the machine to be normal before a group, seconds: longer means a failure. */
  MACHINE_WAIT: 'JEST_GROUP_MACHINE_WAIT_S',
  /** The ceiling of a group duration BY THE PLAN (from the file time cache), seconds. */
  MAX_SECONDS: 'JEST_GROUP_MAX_SECONDS',
} as const;

deepFreeze(ENV_NAMES);
