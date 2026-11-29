import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cacheKey } from './cache-key';
import { isCacheEntry } from './is-cache-entry';
import { plannedTests } from './planned-tests';
import { readTestCache } from './read-test-cache';
import { writeTestCache } from './write-test-cache';

describe('plannedTests: fact freshness is by the file fingerprint', () => {
  const entry = { tests: 10, mtimeMs: 1000, size: 50 };
  const assess =
    (tests: number, certain = true) =>
    () => ({ tests, certain });
  const never = () => {
    throw new Error('a fresh fact needs no estimate');
  };

  it('the fingerprint matched: the fact, the text is not read', () => {
    expect(plannedTests(entry, { mtimeMs: 1000, size: 50 }, never, 285, 'ast')).toBe(10);
  });

  it.each([
    ['another mtime', { mtimeMs: 1001, size: 50 }],
    ['another size (an edit in the same millisecond)', { mtimeMs: 1000, size: 49 }],
    ['the file could not be read', null],
  ])(
    'an entry without an estimate (before 0.6.0), %s: the larger of the fact and the estimate × 1.25',
    (_case, stamp) => {
      expect(plannedTests(entry, stamp, assess(300), 285, 'ast')).toBe(375);
      // The fact is larger than the estimate: the fact (the estimate underestimates).
      expect(plannedTests({ ...entry, tests: 500 }, stamp, assess(300), 285, 'ast')).toBe(500);
    },
  );

  it('no history: the estimate × 1.25; the text does not prove the number: a full plan group', () => {
    expect(plannedTests(undefined, { mtimeMs: 1, size: 1 }, assess(300), 285, 'ast')).toBe(375);
    expect(plannedTests(undefined, { mtimeMs: 1, size: 1 }, assess(4, false), 285, 'ast')).toBe(285);
    expect(plannedTests(undefined, { mtimeMs: 1, size: 1 }, assess(300, false), 285, 'ast')).toBe(375);
  });
});

describe('plannedTests: a changed file: calibrating the fact, not "the larger of the fact and the estimate"', () => {
  const changed = { mtimeMs: 2000, size: 1000 };

  it('there are more visible tests: the growth × (the fact / the estimate of the same content)', () => {
    // A fact of 130 with an estimate of 11: every visible test of the file is 130/11 real ones.
    const entry = { tests: 130, mtimeMs: 1000, size: 1000, estimate: 11 };
    expect(plannedTests(entry, changed, () => ({ tests: 36, certain: true }), 285, 'ast')).toBe(130 + 296);
  });

  it('the calibration is no lower than one: an overestimated file grows at least by the growth', () => {
    const entry = { tests: 10, mtimeMs: 1000, size: 1000, estimate: 20 };
    expect(plannedTests(entry, changed, () => ({ tests: 25, certain: true }), 285, 'ast')).toBe(15);
  });

  it('the same text or fewer tests: the fact (not "the estimate × 1.25")', () => {
    const entry = { tests: 10, mtimeMs: 1000, size: 1000, estimate: 20 };
    expect(plannedTests(entry, changed, () => ({ tests: 20, certain: true }), 285, 'ast')).toBe(10);
    expect(plannedTests(entry, changed, () => ({ tests: 3, certain: true }), 285, 'ast')).toBe(10);
  });

  it('the file grew in size, but the visible tests are as many: the fact grows with the size', () => {
    const entry = { tests: 100, mtimeMs: 1000, size: 1000, estimate: 10 };
    expect(
      plannedTests(entry, { mtimeMs: 2000, size: 1500 }, () => ({ tests: 10, certain: true }), 285, 'ast'),
    ).toBe(150);
    // Entries before 0.6.0 too; the fingerprint of the old cache (size -1) does not measure growth.
    expect(
      plannedTests(
        { tests: 100, mtimeMs: 1000, size: 1000 },
        { mtimeMs: 2000, size: 1500 },
        () => ({
          tests: 10,
          certain: true,
        }),
        285,
        'ast',
      ),
    ).toBe(150);
    expect(
      plannedTests(
        { tests: 100, mtimeMs: -1, size: -1 },
        { mtimeMs: 2000, size: 1500 },
        () => ({
          tests: 10,
          certain: true,
        }),
        285,
        'ast',
      ),
    ).toBe(100);
  });
});

describe('plannedTests: an entry estimate by another estimator does not calibrate', () => {
  const changed = { mtimeMs: 2000, size: 1000 };
  const ast50 = () => ({ tests: 50, certain: true });

  it('a regex 1 with a fact of 50, now AST 50: without a ×50 calibration: the fact against the estimate × 1.25', () => {
    const entry = { tests: 50, mtimeMs: 1000, size: 1000, estimate: 1, estimator: 'regex' as const };
    expect(plannedTests(entry, changed, ast50, 285, 'ast')).toBe(63);
    // Control: the same pair from THE SAME estimator calibrates: 50 + 49 × 50.
    expect(plannedTests({ ...entry, estimator: 'ast' }, changed, ast50, 285, 'ast')).toBe(50 + 49 * 50);
  });

  it('an entry before 0.6.1 (the estimator is not recorded): an estimate of the current estimator', () => {
    const entry = { tests: 50, mtimeMs: 1000, size: 1000, estimate: 1 };
    expect(plannedTests(entry, changed, ast50, 285, 'ast')).toBe(50 + 49 * 50);
  });

  it('the estimator in an entry: ast and regex give an entry; anything else means "no history"', () => {
    const entry = { tests: 1, mtimeMs: 1, size: 0, estimate: 3 };
    expect(isCacheEntry({ ...entry, estimator: 'ast' })).toBe(true);
    expect(isCacheEntry({ ...entry, estimator: 'regex' })).toBe(true);
    expect(isCacheEntry({ ...entry, estimator: 'typescript' })).toBe(false);
    expect(isCacheEntry({ ...entry, estimator: 1 })).toBe(false);
  });
});

describe('the command cache on disk', () => {
  let dir = '';
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'jest-groups-cache-')));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('the key distinguishes the tool and the command, but does not depend on the call', () => {
    expect(cacheKey('jest', ['jest'])).toBe(cacheKey('jest', ['jest']));
    expect(cacheKey('jest', ['jest'])).not.toBe(cacheKey('jest', ['jest', '--config', 'db.js']));
    expect(cacheKey('jest', ['x'])).not.toBe(cacheKey('vitest', ['x']));
    expect(cacheKey('jest', ['jest'])).toMatch(/^jest-[0-9a-f]{16}$/);
  });

  it('write and read; entries of deleted files are removed, of unexecuted ones stay', () => {
    writeFileSync(join(dir, 'kept.spec.ts'), '');
    writeFileSync(join(dir, 'idle.spec.ts'), '');
    const cache = {
      version: 2 as const,
      command: ['jest'],
      files: {
        'kept.spec.ts': { tests: 3, mtimeMs: 1, size: 0, durationMs: 40 },
        'idle.spec.ts': { tests: 7, mtimeMs: 2, size: 0 },
        'deleted.spec.ts': { tests: 9, mtimeMs: 3, size: 0 },
      },
    };
    writeTestCache(join(dir, 'c'), 'k', cache, dir);
    expect(readTestCache(join(dir, 'c'), 'k', ['jest']).files).toEqual({
      'idle.spec.ts': { tests: 7, mtimeMs: 2, size: 0 },
      'kept.spec.ts': { tests: 3, mtimeMs: 1, size: 0, durationMs: 40 },
    });
  });

  it('entries of the wrong shape mean "no history" for the file, not a failure of the whole cache', () => {
    mkdirSync(join(dir, 'c'));
    writeFileSync(
      join(dir, 'c', 'k.json'),
      JSON.stringify({
        files: {
          'ok.spec.ts': { tests: 2, mtimeMs: 5, size: 1 },
          'zero.spec.ts': { tests: 0, mtimeMs: 5, size: 1 },
          'no-stamp.spec.ts': { tests: 2 },
          'legacy.spec.ts': 4,
        },
      }),
    );
    expect(Object.keys(readTestCache(join(dir, 'c'), 'k', []).files)).toEqual(['ok.spec.ts']);
  });

  it('no history of its own: facts from the pre-0.5.0 counts.json with a fingerprint that will not match', () => {
    mkdirSync(join(dir, 'c'));
    writeFileSync(join(dir, 'c', 'counts.json'), JSON.stringify({ 'a.spec.ts': 12, 'b.spec.ts': 'x' }));
    const files = readTestCache(join(dir, 'c'), 'k', []).files;
    expect(files).toEqual({ 'a.spec.ts': { tests: 12, mtimeMs: -1, size: -1 } });
    expect(
      plannedTests(
        files['a.spec.ts'],
        { mtimeMs: -1 + 1, size: 0 },
        () => ({ tests: 1, certain: true }),
        285,
        'ast',
      ),
    ).toBe(12);
  });

  it('there is a history of its own: counts.json is not read', () => {
    mkdirSync(join(dir, 'c'));
    writeFileSync(join(dir, 'c', 'counts.json'), JSON.stringify({ 'a.spec.ts': 12 }));
    writeFileSync(join(dir, 'c', 'k.json'), JSON.stringify({ files: {} }));
    expect(readTestCache(join(dir, 'c'), 'k', []).files).toEqual({});
  });

  it('the cache file is written sorted and in full (JSON)', () => {
    writeFileSync(join(dir, 'b'), '');
    writeFileSync(join(dir, 'a'), '');
    writeTestCache(
      join(dir, 'c'),
      'k',
      {
        version: 2,
        command: [],
        files: { b: { tests: 1, mtimeMs: 1, size: 0 }, a: { tests: 1, mtimeMs: 1, size: 0 } },
      },
      dir,
    );
    expect(
      Object.keys((JSON.parse(readFileSync(join(dir, 'c', 'k.json'), 'utf8')) as { files: object }).files),
    ).toEqual(['a', 'b']);
  });

  it('isCacheEntry: a duration is a number ≥ 0 or absent; an estimate is an integer > 0 or absent', () => {
    expect(isCacheEntry({ tests: 1, mtimeMs: 1, size: 0, durationMs: 0 })).toBe(true);
    expect(isCacheEntry({ tests: 1, mtimeMs: 1, size: 0, estimate: 3 })).toBe(true);
    expect(isCacheEntry({ tests: 1, mtimeMs: 1, size: 0, estimate: 0 })).toBe(false);
    expect(isCacheEntry({ tests: 1, mtimeMs: 1, size: 0, estimate: 2.5 })).toBe(false);
    expect(isCacheEntry({ tests: 1, mtimeMs: 1, size: 0, estimate: '3' })).toBe(false);
    expect(isCacheEntry({ tests: 1, mtimeMs: 1, size: 0, durationMs: -1 })).toBe(false);
    expect(isCacheEntry({ tests: 1.5, mtimeMs: 1, size: 0 })).toBe(false);
    expect(isCacheEntry({ tests: 1, mtimeMs: Number.NaN, size: 0 })).toBe(false);
    expect(isCacheEntry(null)).toBe(false);
  });
});
