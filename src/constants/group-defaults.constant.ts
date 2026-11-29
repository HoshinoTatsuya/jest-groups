import { deepFreeze } from '../deep-freeze';

/**
 * Group limits. 300 tests and 2 workers are a requirement, not a tuning: one
 * jest process for the whole suite starts workers by the number of cores, and on 09.11.2026
 * a laptop went into a reboot in the middle of a commit hook.
 */
export const GROUP_DEFAULTS = {
  MAX_TESTS: 300,
  WORKERS: 2,
  /**
   * The estimate for an .each table or a loop whose size is not visible in the text.
   */
  UNKNOWN_REPEAT: 5,
  /**
   * A margin for the text estimate: it underestimates (loops, tables from variables):
   * on a real suite 2706 by the estimate against ~2900 actual. An extra
   * group is cheaper than a group above the ceiling; a fact from the cache goes without a margin.
   */
  ESTIMATE_MARGIN: 1.25,
  /**
   * The cache knows the number of tests of a file from the PREVIOUS run, and a commit adds tests:
   * a group planned at 300 came out at 301. The plan keeps a group up to the ceiling minus 5 %
   * (285 for 300), the ceiling stays the limit of the FACT.
   */
  HEADROOM_SHARE: 0.05,
  /**
   * The ceiling of the total argument length of one jest run, bytes. A group of
   * hundreds of files with long absolute paths hits the OS limit before
   * the test ceiling: spawn answers E2BIG (Linux: ARG_MAX together with the
   * environment, macOS: 1 MB), and on Windows the jest `.cmd` wrapper goes through
   * cmd.exe with a limit of 8191 characters. A group above the ceiling is split into parts,
   * each one still no larger than the test ceiling.
   */
  ARGV_BUDGET_BYTES: { win32: 7_000, other: 256 * 1024 },
  /**
   * The group time ceiling, seconds. A hanging test (an unclosed server, an endless
   * await) used to hold a commit hook forever. 30 minutes is an order of magnitude more than
   * a group of 285 tests even with a database; a smaller one is set by a variable.
   */
  TIMEOUT_S: 30 * 60,
  /** Waiting for an exit after SIGTERM before SIGKILL of the whole group, seconds. */
  KILL_GRACE_S: 10,
  /**
   * The group memory ceiling is a share of the machine physical memory. A group that ate
   * half of it already pushes everything else into swap: that is exactly "the laptop stalls".
   */
  MAX_RSS_SHARE: 0.5,
  /** Before a group, wait for free memory no less than a share of the physical memory and no less than 1 GB. */
  MIN_FREE_SHARE: 0.1,
  MIN_FREE_FLOOR_MB: 1024,
  /**
   * In a container (a cgroup limit) the free memory threshold is no higher than this share of the limit: free memory there
   * is "the limit minus the used", and a threshold of 1 GB with a limit of 1 GB is unreachable: a wait until failure.
   */
  MIN_FREE_CGROUP_MAX_SHARE: 0.25,
  /** Before a group, wait for a one-minute load average no higher than 150 % per core. */
  MAX_LOAD_PERCENT: 150,
  /** How long to wait for the machine to be normal, seconds: longer means a "machine overloaded" failure. */
  MACHINE_WAIT_S: 600,
  /** The polling interval of the machine normality and the group memory, ms. */
  MACHINE_POLL_MS: 2_000,
  RSS_POLL_MS: 1_000,
  /**
   * The ceiling of waiting for `footprint` (the group memory on macOS), ms. Measured: 30-80 ms per group; if it
   * did not answer, the measurement of this poll goes by RSS instead of being skipped.
   */
  FOOTPRINT_TIMEOUT_MS: 1_000,
  /**
   * Files in one `jest --collectTests` run (counting tests without running them): the files
   * are loaded into workers, as in a run, and a hundred is less than a full group by memory.
   */
  COLLECT_BATCH_FILES: 100,
  /**
   * A suspected hang: the group runs longer than STALL_FACTOR × the expected time
   * (the sum of the times of its files from the cache), but not earlier than STALL_FLOOR_S.
   */
  STALL_FACTOR: 4,
  STALL_FLOOR_S: 60,
  /** How long to wait for the selection pipe to close after the whole process group exited, ms. */
  PIPE_DRAIN_MS: 1_000,
} as const;

deepFreeze(GROUP_DEFAULTS);
