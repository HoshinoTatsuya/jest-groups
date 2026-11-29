/** The machine readings before a group. */
export interface MachineLoad {
  /** The memory available to new processes without eviction, bytes. */
  readonly freeBytes: number;
  readonly totalBytes: number;
  /** The one-minute load average; null on Windows (not measured). */
  readonly load1: number | null;
  readonly cores: number;
}
