import { JestGroupsError } from '../jest-groups.error';
import type { MachineGate } from '../types/machine-gate.type';
import type { MachineLoad } from '../types/machine-load.type';
import { describeOverload } from './describe-overload';
import { readMemoryBudget } from './read-memory-budget';
import { waitForMachine } from './wait-for-machine';

const GB = 1024 ** 3;
const load = (freeGb: number, load1: number | null): MachineLoad => ({
  freeBytes: freeGb * GB,
  totalBytes: 16 * GB,
  load1,
  cores: 10,
});

/** The machine normality on a fake clock: time passes only by the wait sleep. */
const gate = (readings: MachineLoad[]): MachineGate & { slept: number[]; probes: () => number } => {
  let clock = 0;
  let index = 0;
  const slept: number[] = [];
  return {
    minFreeBytes: 2 * GB,
    maxLoadPercent: 150,
    maxWaitMs: 10_000,
    pollMs: 2_000,
    probe: () => readings[Math.min(index++, readings.length - 1)] ?? load(0, null),
    sleep: async (ms) => {
      slept.push(ms);
      clock += ms;
    },
    now: () => clock,
    slept,
    probes: () => index,
  };
};

describe('describeOverload', () => {
  it('normal: empty; at the boundary: still normal', () => {
    expect(describeOverload(load(2, 15), gate([]))).toEqual([]);
  });

  it('low memory and a high load average: both reasons, with numbers', () => {
    expect(describeOverload(load(1, 15.1), gate([]))).toEqual([
      'free memory 1024 MB < 2048 MB',
      'load average 15.1 > 15.0 (10 cores)',
    ]);
  });

  it('the load average is not measured (Windows): not a reason', () => {
    expect(describeOverload(load(4, null), gate([]))).toEqual([]);
  });
});

describe('waitForMachine', () => {
  it('the machine is normal: not a single sleep', async () => {
    const machine = gate([load(4, 1)]);
    expect(await waitForMachine(machine, () => undefined)).toBe(0);
    expect(machine.slept).toEqual([]);
  });

  it('waits until normality comes; reports once', async () => {
    const machine = gate([load(1, 1), load(1, 1), load(4, 1)]);
    const lines: string[] = [];
    expect(await waitForMachine(machine, (line) => lines.push(line))).toBe(4_000);
    expect(machine.slept).toEqual([2_000, 2_000]);
    expect(lines).toEqual([
      '[jest groups] waiting for the machine to be normal before a group: free memory 1024 MB < 2048 MB',
    ]);
  });

  it('normality did not come within the ceiling: a runner failure, the last sleep is shortened to the ceiling', async () => {
    const machine = gate([load(1, 30)]);
    const failure = waitForMachine({ ...machine, maxWaitMs: 5_000 }, () => undefined);
    await expect(failure).rejects.toThrow(JestGroupsError);
    await expect(
      waitForMachine({ ...gate([load(1, 30)]), maxWaitMs: 5_000 }, () => undefined),
    ).rejects.toThrow(
      'the machine did not become normal within 5 s (free memory 1024 MB < 2048 MB; load average 30.0 > 15.0 (10 cores))',
    );
    expect(machine.slept).toEqual([2_000, 2_000, 1_000]);
  });

  it('a cancellation interrupts the wait at once', async () => {
    const controller = new AbortController();
    const machine = gate([load(1, 1)]);
    const waiting = waitForMachine(
      {
        ...machine,
        sleep: async (ms) => {
          controller.abort('SIGTERM');
          await machine.sleep(ms);
        },
      },
      () => undefined,
      controller.signal,
    );
    await expect(waiting).resolves.toBe(2_000);
    expect(machine.probes()).toBe(1);
  });
});

describe('readMemoryBudget', () => {
  it('a cgroup limit smaller than the machine memory is the runner memory', () => {
    expect(readMemoryBudget(64 * GB, 4 * GB)).toEqual({ bytes: 4 * GB, source: 'cgroup' });
  });

  it.each([
    ['no limit (0)', 0],
    ['cgroup "max" (a huge number)', 2 ** 64],
    ['the limit equals the machine memory', 16 * GB],
    ['the limit is larger than the machine memory', 32 * GB],
    ['an unclear value', Number.NaN],
    ['a negative one', -1],
  ])('%s: the machine physical memory', (_, constrained) => {
    expect(readMemoryBudget(16 * GB, constrained)).toEqual({ bytes: 16 * GB, source: 'machine' });
  });
});
