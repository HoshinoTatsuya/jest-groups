import { assignShard } from './assign-shard';
import { planGroups } from './plan-groups';

describe('planGroups: the duration ceiling', () => {
  it('files that fit by number but not by time go to different groups', () => {
    const entries = [
      { file: 'slow-a', tests: 20, durationMs: 50_000 },
      { file: 'slow-b', tests: 20, durationMs: 50_000 },
      { file: 'fast', tests: 200, durationMs: 1_000 },
    ];
    // By number all three are one group (240 ≤ 285).
    expect(planGroups(entries, 285)).toEqual([['fast', 'slow-a', 'slow-b']]);
    expect(planGroups(entries, 285, 60_000)).toEqual([['fast', 'slow-a'], ['slow-b']]);
  });

  it('exactly at the duration ceiling: in the group; an unknown time is not counted', () => {
    expect(
      planGroups(
        [
          { file: 'a', tests: 1, durationMs: 30_000 },
          { file: 'b', tests: 1, durationMs: 30_000 },
          { file: 'c', tests: 1 },
        ],
        285,
        60_000,
      ),
    ).toEqual([['a', 'b', 'c']]);
  });
});

describe('assignShard: one plan for all machines', () => {
  const entries = Array.from({ length: 23 }, (_, index) => ({
    file: `f${String(index).padStart(2, '0')}`,
    tests: 1 + ((index * 37) % 50),
  }));

  it('every file is in exactly one shard, with any number of shards', () => {
    for (const count of [1, 2, 3, 5, 23]) {
      const all = Array.from({ length: count }, (_, shard) => assignShard(entries, shard + 1, count)).flat();
      expect({ count, files: [...all].sort() }).toEqual({
        count,
        files: entries.map((entry) => entry.file).sort(),
      });
      expect(new Set(all).size).toBe(all.length);
    }
  });

  it('does not depend on the input order (CI machines see the selection in a different order)', () => {
    const reversed = [...entries].reverse();
    for (const shard of [1, 2, 3]) {
      expect(assignShard(reversed, shard, 3)).toEqual(assignShard(entries, shard, 3));
    }
  });

  it('the load is even: the difference between shards is no larger than the heaviest file', () => {
    const weight = new Map(entries.map((entry) => [entry.file, entry.tests]));
    const loads = [1, 2, 3].map((shard) =>
      assignShard(entries, shard, 3).reduce((total, file) => total + (weight.get(file) ?? 0), 0),
    );
    expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(50);
  });

  it('more shards than files: the extra ones are empty', () => {
    expect(assignShard([{ file: 'a', tests: 1 }], 2, 2)).toEqual([]);
    expect(assignShard([{ file: 'a', tests: 1 }], 1, 2)).toEqual(['a']);
  });
});
