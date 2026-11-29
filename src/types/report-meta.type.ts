/**
 * The runner mark in a merged report. `partial`: the report does NOT cover the whole selection
 * of the command (resuming, "changed only", a shard of several): the reasons
 * separated by commas, for example `changed-since origin/main, shard 1/2`.
 * `jest-assert-no-skipped` does not accept such a report without `--allow-partial`:
 * otherwise a quick run in a hook or one CI machine would look like a check of the whole
 * suite.
 */
export interface ReportMeta {
  readonly tool: string;
  readonly groups: number;
  readonly partial?: string;
  readonly shard?: string;
  /**
   * A shard (`--shard i/n`): the fingerprint of the layout of ALL shards (the same on every machine with the same
   * selection) and the files of this shard relative to the project root: by them `jest-groups-merge`
   * checks that the shard reports add up to the whole suite exactly once each.
   */
  readonly plan?: string;
  readonly files?: readonly string[];
  /** A `jest-groups-merge` report: how many shards it was merged from. */
  readonly shards?: number;
}
