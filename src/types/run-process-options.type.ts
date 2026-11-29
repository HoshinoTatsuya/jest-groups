/**
 * What limits the run of a group process. Everything is optional: the `--listTests`
 * selection runs without a memory ceiling, a group with all of them.
 */
export interface RunProcessOptions {
  /** A cancellation (a signal to the runner): take down the whole process group. */
  readonly signal?: AbortSignal;
  /** The time ceiling, ms: longer, and the group is taken down, the outcome is `timeout`. */
  readonly timeoutMs?: number;
  /** Waiting for an exit after SIGTERM before SIGKILL of the whole group, ms. */
  readonly killGraceMs?: number;
  /** The ceiling of the total memory of the group processes, bytes: more, and it is taken down, the outcome is `memory`. */
  readonly maxRssBytes?: number;
  /** After how many ms to report a suspected hang (once). */
  readonly stallAfterMs?: number;
  readonly onStall?: (elapsedMs: number) => void;
  /** The process environment on top of the inherited one. */
  readonly env?: Readonly<Record<string, string>>;
}
