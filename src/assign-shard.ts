import type { TestEntry } from './types/test-entry.type';

/**
 * The files of shard `index` of `count` (from 1). The plan must be THE SAME on all CI
 * machines, so it is split by the estimate from the text (the same with the same checkout
 * and TypeScript version), not by the cache: every machine has its own cache, and a layout by
 * it would give a file to two shards or to none. Greedily by descending weight into
 * the least loaded shard, on a tie by name and by shard number.
 * Inside a shard the groups are planned in the usual order (by the machine cache).
 */
export const assignShard = (entries: readonly TestEntry[], index: number, count: number): string[] => {
  const ordered = [...entries].sort(
    (left, right) =>
      right.tests - left.tests || (left.file < right.file ? -1 : left.file > right.file ? 1 : 0),
  );
  const loads = Array.from({ length: count }, () => 0);
  const shards: string[][] = Array.from({ length: count }, () => []);
  for (const { file, tests } of ordered) {
    let lightest = 0;
    for (let shard = 1; shard < count; shard++) {
      if ((loads[shard] ?? 0) < (loads[lightest] ?? 0)) {
        lightest = shard;
      }
    }
    loads[lightest] = (loads[lightest] ?? 0) + tests;
    shards[lightest]?.push(file);
  }
  return (shards[index - 1] ?? []).sort();
};
