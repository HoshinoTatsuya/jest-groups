import { mergeCoverage } from './merge-coverage';
import { splitByArgvBudget } from './split-by-argv-budget';

describe('splitByArgvBudget', () => {
  const length = (file: string): number => file.length;

  it('a group above the ceiling is split, each part fits', () => {
    // fixed 10 + (length + 1) per file: 'aaaa' → 5. A ceiling of 21: two files.
    const parts = splitByArgvBudget([['aaaa', 'bbbb', 'cccc', 'dddd', 'eeee']], 21, 10, length);
    expect(parts).toEqual([['aaaa', 'bbbb'], ['cccc', 'dddd'], ['eeee']]);
  });

  it('exactly at the ceiling: no split', () => {
    expect(splitByArgvBudget([['aaaa', 'bbbb']], 20, 10, length)).toEqual([['aaaa', 'bbbb']]);
  });

  it('a file longer than the ceiling goes as a separate run, the others do not suffer', () => {
    expect(splitByArgvBudget([['a', 'x'.repeat(100), 'b']], 20, 10, length)).toEqual([
      ['a'],
      ['x'.repeat(100)],
      ['b'],
    ]);
  });

  it('groups are not mixed', () => {
    expect(splitByArgvBudget([['a'], ['b']], 1_000, 0, length)).toEqual([['a'], ['b']]);
  });
});

describe('mergeCoverage', () => {
  it('a file from two groups: the counters add up, the other fields are kept', () => {
    const shared = (s0: number, s1: number, b: number[]) => ({
      path: '/src/shared.ts',
      statementMap: { '0': {}, '1': {} },
      s: { '0': s0, '1': s1 },
      f: { '0': s0 },
      b: { '0': b },
    });
    const merged = mergeCoverage([
      { '/src/shared.ts': shared(1, 0, [1, 0]), '/src/a.ts': { path: '/src/a.ts', s: { '0': 3 } } },
      { '/src/shared.ts': shared(0, 2, [0, 4]), '/src/b.ts': { path: '/src/b.ts', s: { '0': 1 } } },
    ]);
    expect(Object.keys(merged).sort()).toEqual(['/src/a.ts', '/src/b.ts', '/src/shared.ts']);
    expect(merged['/src/shared.ts']).toEqual({
      path: '/src/shared.ts',
      statementMap: { '0': {}, '1': {} },
      s: { '0': 1, '1': 2 },
      f: { '0': 1 },
      b: { '0': [1, 4] },
    });
  });

  it('win32: the separators and the drive letter of one file are reduced to one key, the path case is not', () => {
    const file = (path: string, hits: number) => ({
      path,
      statementMap: { '0': {} },
      s: { '0': hits },
      f: {},
      b: {},
    });
    const merged = mergeCoverage(
      [
        { 'C:/src/a.ts': file('C:/src/a.ts', 1), 'C:\\src\\Foo.ts': file('C:\\src\\Foo.ts', 1) },
        { 'c:\\src\\a.ts': file('c:\\src\\a.ts', 2), 'C:\\src\\foo.ts': file('C:\\src\\foo.ts', 1) },
      ],
      { platform: 'win32' },
    );
    expect(Object.keys(merged).sort()).toEqual(['C:\\src\\Foo.ts', 'C:\\src\\a.ts', 'C:\\src\\foo.ts']);
    expect(merged['C:\\src\\a.ts']).toEqual(file('C:\\src\\a.ts', 3));
  });

  it('outside win32 the path is not touched: a `\\` in a POSIX name is an ordinary character', () => {
    const merged = mergeCoverage(
      [
        { '/src/a\\b.ts': { path: '/src/a\\b.ts', s: { '0': 1 } } },
        { '/src/a/b.ts': { path: '/src/a/b.ts', s: { '0': 1 } } },
      ],
      { platform: 'linux' },
    );
    expect(Object.keys(merged).sort()).toEqual(['/src/a/b.ts', '/src/a\\b.ts']);
  });
});
