import type { TestEntry } from './types/test-entry.type';

/**
 * Groups of no more than `max` tests, packed first-fit decreasing: files from
 * heavy to light, each into the first group where there is room. Fewer groups come out
 * than with a layout by name order (there a light file after a heavy one
 * opened a new group), and every group is its own jest run with its
 * globalSetup. A file heavier than `max` goes in a group of one file: the runner cannot
 * split a file, and nothing is added to such a group.
 *
 * `maxDurationMs` is a second ceiling, by the expected time of the files (the duration
 * cache): a group of 285 fast tests and a group of 50 heavy ones are the same by count,
 * but not by load. A file without a known time is not counted towards
 * this ceiling.
 *
 * The layout is deterministic: with an equal number of tests, by name; inside a group
 * files by name, groups in the order they were opened.
 */
export const planGroups = (
  entries: readonly TestEntry[],
  max: number,
  maxDurationMs?: number,
): string[][] => {
  const ordered = [...entries].sort(
    (left, right) =>
      right.tests - left.tests || (left.file < right.file ? -1 : left.file > right.file ? 1 : 0),
  );
  const groups: { files: string[]; sum: number; duration: number }[] = [];
  for (const { file, tests, durationMs = 0 } of ordered) {
    const target = groups.find(
      (group) =>
        group.sum + tests <= max &&
        (maxDurationMs === undefined || group.duration + durationMs <= maxDurationMs),
    );
    if (target === undefined) {
      groups.push({ files: [file], sum: tests, duration: durationMs });
    } else {
      target.files.push(file);
      target.sum += tests;
      target.duration += durationMs;
    }
  }
  return groups.map((group) => group.files.sort());
};
