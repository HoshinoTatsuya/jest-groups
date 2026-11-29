import { planCap } from './plan-cap';
import { planGroups } from './plan-groups';

describe('planGroups', () => {
  it('keeps every group no higher than the ceiling', () => {
    const entries = [
      { file: 'a', tests: 100 },
      { file: 'b', tests: 150 },
      { file: 'c', tests: 60 },
      { file: 'd', tests: 30 },
    ];
    const groups = planGroups(entries, 285);
    const tests = new Map(entries.map(({ file, tests: n }) => [file, n]));
    for (const group of groups) {
      expect(group.reduce((sum, file) => sum + (tests.get(file) ?? 0), 0)).toBeLessThanOrEqual(285);
    }
    expect(groups.flat().sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('packing from heavy to light: fewer groups than by name order', () => {
    // By name order: [a], [b, c], [d]: three jest runs. By descending size with
    // the first fitting place: [a, c], [b, d]: two, each exactly 285.
    const entries = [
      { file: 'a', tests: 150 },
      { file: 'b', tests: 150 },
      { file: 'c', tests: 135 },
      { file: 'd', tests: 135 },
    ];
    expect(planGroups(entries, 285)).toEqual([
      ['a', 'c'],
      ['b', 'd'],
    ]);
  });

  it('heavy ones first: the first fitting place by name order would give an extra group', () => {
    // By names with the first fitting place: [a, b], [c], [d]: three. From
    // the heavy ones: [c, a], [d, b]: two.
    const entries = [
      { file: 'a', tests: 100 },
      { file: 'b', tests: 100 },
      { file: 'c', tests: 185 },
      { file: 'd', tests: 185 },
    ];
    expect(planGroups(entries, 285)).toEqual([
      ['a', 'c'],
      ['b', 'd'],
    ]);
  });

  it('the layout does not depend on the input order', () => {
    const entries = [
      { file: 'x', tests: 40 },
      { file: 'y', tests: 40 },
      { file: 'z', tests: 250 },
      { file: 'w', tests: 5 },
    ];
    expect(planGroups([...entries].reverse(), 285)).toEqual(planGroups(entries, 285));
  });

  it('a sum exactly at the ceiling stays in the group', () => {
    expect(
      planGroups(
        [
          { file: 'a', tests: 200 },
          { file: 'b', tests: 85 },
        ],
        285,
      ),
    ).toEqual([['a', 'b']]);
  });

  it('a file heavier than the ceiling goes in a group of one file, nothing is added to it', () => {
    expect(
      planGroups(
        [
          { file: 'a', tests: 10 },
          { file: 'big', tests: 900 },
          { file: 'c', tests: 10 },
        ],
        285,
      ),
    ).toEqual([['big'], ['a', 'c']]);
  });

  it('an empty selection: not a single group', () => {
    expect(planGroups([], 285)).toEqual([]);
  });
});

describe('planCap', () => {
  it('300 → 285: a 5 % margin for the growth of files since the previous run', () => {
    expect(planCap(300)).toBe(285);
  });

  it('does not go below one test', () => {
    expect(planCap(1)).toBe(1);
  });
});
