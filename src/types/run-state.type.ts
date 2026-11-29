import type { GroupStatus } from './group-status.type';

/**
 * The state of the last run of a command: the plan and the outcome of each group. Written
 * after EVERY group (atomically), so it survives a crash and a signal:
 * resuming (`--from-group`, `--failed-only`) takes the plan from here.
 */
export interface RunState {
  readonly version: 1;
  readonly command: readonly string[];
  readonly groups: readonly (readonly string[])[];
  readonly statuses: readonly GroupStatus[];
}
