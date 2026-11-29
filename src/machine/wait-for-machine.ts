import { JestGroupsError } from '../jest-groups.error';
import type { MachineGate } from '../types/machine-gate.type';
import { describeOverload } from './describe-overload';

/**
 * Before a group, wait for the machine to be normal. The test count ceiling protects indirectly:
 * the load is set by heavy specs and by FOREIGN processes (a build, a second suite), and
 * a group started on a busy machine is exactly "the laptop stalls". If normality did not
 * come within `maxWaitMs`, it is a failure (a runner code), not a start "anyway":
 * a silent start on an overloaded machine is exactly what the protection is against.
 *
 * A cancellation (`signal`) interrupts the wait at once. Returns how long it waited, ms.
 */
export const waitForMachine = async (
  gate: MachineGate,
  log: (line: string) => void,
  signal?: AbortSignal,
): Promise<number> => {
  const started = gate.now();
  let announced = false;
  for (;;) {
    if (signal?.aborted) {
      return gate.now() - started;
    }
    const reasons = describeOverload(gate.probe(), gate);
    if (reasons.length === 0) {
      return gate.now() - started;
    }
    const waited = gate.now() - started;
    if (waited >= gate.maxWaitMs) {
      throw new JestGroupsError(
        `the machine did not become normal within ${Math.round(gate.maxWaitMs / 1000)} s (${reasons.join('; ')}): ` +
          'the group was not started. Free the machine or adjust the thresholds JEST_GROUP_MIN_FREE_MB / ' +
          'JEST_GROUP_MAX_LOAD_PERCENT',
      );
    }
    if (!announced) {
      log(`[jest groups] waiting for the machine to be normal before a group: ${reasons.join('; ')}`);
      announced = true;
    }
    await gate.sleep(Math.min(gate.pollMs, gate.maxWaitMs - waited));
  }
};
