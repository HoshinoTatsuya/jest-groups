import type { MachineLoad } from './machine-load.type';

/**
 * The machine normality before a group and the port to the clock and the readings: the tests run
 * the wait without a real machine and real time.
 */
export interface MachineGate {
  readonly minFreeBytes: number;
  /** The one-minute load average ceiling, % per core. */
  readonly maxLoadPercent: number;
  readonly maxWaitMs: number;
  readonly pollMs: number;
  readonly probe: () => MachineLoad;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
}
