import { deepFreeze } from './deep-freeze';
import type { FileCoverage } from './types/file-coverage.type';

const sumCounters = (
  left: Record<string, number> | undefined,
  right: Record<string, number> | undefined,
): Record<string, number> => {
  const result: Record<string, number> = { ...(left ?? {}) };
  for (const [key, value] of Object.entries(right ?? {})) {
    result[key] = (result[key] ?? 0) + value;
  }
  return result;
};

const sumBranches = (
  left: Record<string, number[]> | undefined,
  right: Record<string, number[]> | undefined,
): Record<string, number[]> => {
  const result: Record<string, number[]> = { ...(left ?? {}) };
  for (const [key, value] of Object.entries(right ?? {})) {
    const known = result[key] ?? [];
    result[key] = Array.from({ length: Math.max(known.length, value.length) }, (_, index) => {
      return (known[index] ?? 0) + (value[index] ?? 0);
    });
  }
  return result;
};

/** The platform on which spellings of one file path are reduced to one key. */
export const COVERAGE_PATH_PLATFORM = { win32: 'win32' } as const;

export interface MergeCoverageOptions {
  /** The platform of the report paths; `process.platform` by default. */
  readonly platform?: string;
}

/** A drive letter at the start of a Windows path: `c:` and `C:` are one drive. */
const DRIVE_LETTER = /^([a-zA-Z]):/;

/**
 * The file key for merging. On win32 the same file comes into reports under
 * different spellings, `C:/src/a.ts` and `C:\src\a.ts`, `c:\…` and `C:\…`
 * (a tool, a cwd from another shell, a report from a WSL wrapper), and without
 * reduction it would get into the merged file twice, each time with part of the counters.
 * ONLY the separators and the drive letter are reduced: what Windows cannot
 * tell apart. The case of the rest of the path is NOT reduced: an NTFS directory can be
 * case-sensitive (`fsutil … setCaseSensitiveInfo`, WSL directories), and
 * `Foo.ts` and `foo.ts` there are two files; adding them up by statement numbers would
 * silently spoil the coverage of both, while a duplicate is at least visible. Outside win32 the path is
 * not touched at all: a `\` in a POSIX file name is an ordinary character, and macOS and
 * Linux distinguish case (APFS can be case-sensitive).
 */
const coverageKey = (file: string, platform: string): string =>
  platform === COVERAGE_PATH_PLATFORM.win32
    ? file.replaceAll('/', '\\').replace(DRIVE_LETTER, (_, drive: string) => `${drive.toUpperCase()}:`)
    : file;

/**
 * Merging the coverage of groups. Every group is its own jest process, and with a shared
 * `coverageDirectory` the next one overwrote the report of the previous one: the coverage showed
 * the last group, that is, it was UNDERSTATED without a single error. A file covered in
 * several groups is added up by counters (the statement maps of one
 * source coincide). Spellings of one file path on win32 are reduced to one
 * key (see `coverageKey`), and the `path` field to the same key.
 */
export const mergeCoverage = (
  reports: readonly Record<string, FileCoverage>[],
  options: MergeCoverageOptions = {},
): Record<string, FileCoverage> => {
  const platform = options.platform ?? process.platform;
  const merged: Record<string, FileCoverage> = {};
  for (const report of reports) {
    for (const [file, raw] of Object.entries(report)) {
      const key = coverageKey(file, platform);
      const coverage =
        typeof raw.path === 'string' && coverageKey(raw.path, platform) !== raw.path
          ? { ...raw, path: coverageKey(raw.path, platform) }
          : raw;
      const known = merged[key];
      merged[key] =
        known === undefined
          ? coverage
          : {
              ...known,
              s: sumCounters(known.s, coverage.s),
              f: sumCounters(known.f, coverage.f),
              b: sumBranches(known.b, coverage.b),
              ...(known.bT === undefined && coverage.bT === undefined
                ? {}
                : { bT: sumBranches(known.bT, coverage.bT) }),
            };
    }
  }
  return merged;
};

deepFreeze(COVERAGE_PATH_PLATFORM);
