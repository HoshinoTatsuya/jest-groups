import { matchesGlob, resolve, sep } from 'node:path';

import type { CoverageSummary } from '../types/coverage-summary.type';
import type { FileCoverage } from '../types/file-coverage.type';
import { addSummaries } from './add-summaries';
import { percentThresholdFailure } from './percent-threshold-failure';
import { summarizeCoverage } from './summarize-coverage';

/**
 * The coverage threshold over the MERGED coverage, with the same semantics and the same failure
 * text as jest's (`CoverageReporter._checkThreshold`, jest 30; the text of the
 * percent threshold depends on `jestVersion`, see `percentThresholdFailure`): the groups
 * `global`, a path (a directory or a file, from the project root) and a glob (a threshold for EACH
 * file); a positive number is a percentage, a negative one is a ceiling of uncovered items.
 * A file matched by a path or a glob is not counted in `global`. The runner removes the threshold
 * from the groups: each one would see its own part of the coverage and fail falsely
 * ("90% not met: 25%" with 100 % for the full suite), and the other groups would not
 * start. An empty answer means the threshold is met.
 */
export const checkCoverageThreshold = (
  coverage: Readonly<Record<string, FileCoverage>>,
  thresholds: Readonly<Record<string, Readonly<Record<string, number>>>>,
  root: string,
  jestVersion: string | null = null,
): string[] => {
  const check = (name: string, limits: Readonly<Record<string, number>>, actual: CoverageSummary): string[] =>
    (['statements', 'branches', 'lines', 'functions'] as const).flatMap((key) => {
      const threshold = limits[key];
      if (threshold === undefined) {
        return [];
      }
      const uncovered = actual[key].total - actual[key].covered;
      if (threshold < 0) {
        return -threshold < uncovered
          ? [`Jest: Uncovered count for ${key} (${uncovered}) exceeds ${name} threshold (${-threshold})`]
          : [];
      }
      return actual[key].pct < threshold
        ? [percentThresholdFailure(name, key, threshold, actual[key].pct, jestVersion)]
        : [];
    });
  const groups = Object.keys(thresholds);
  const kinds = new Map<string, 'path' | 'glob' | 'global'>();
  const members = new Map<string, string[]>();
  const join = (group: string, file: string): void => {
    members.set(group, [...(members.get(group) ?? []), file]);
  };
  for (const file of Object.keys(coverage)) {
    let matched = false;
    for (const group of groups) {
      const resolved = resolve(root, group);
      const absolute = `${resolved}${group.endsWith(sep) && !resolved.endsWith(sep) ? sep : ''}`;
      if (file.startsWith(absolute)) {
        kinds.set(group, 'path');
        join(group, file);
        matched = true;
      } else if (matchesGlob(file, absolute)) {
        kinds.set(group, 'glob');
        join(group, file);
        matched = true;
      }
    }
    if (!matched && groups.includes('global')) {
      kinds.set('global', 'global');
      join('global', file);
    }
  }
  const summary = (files: readonly string[]): CoverageSummary | undefined =>
    files
      .map((file) => summarizeCoverage(coverage[file] ?? {}))
      .reduce<CoverageSummary | undefined>(
        (total, next) => (total === undefined ? next : addSummaries(total, next)),
        undefined,
      );
  const errors: string[] = [];
  for (const group of groups) {
    const limits = thresholds[group] ?? {};
    const files = members.get(group) ?? [];
    const kind = kinds.get(group);
    if (kind === 'glob') {
      for (const file of files) {
        errors.push(...check(file, limits, summarizeCoverage(coverage[file] ?? {})));
      }
    } else if (kind !== undefined) {
      const total = summary(files);
      if (total !== undefined) {
        errors.push(...check(group, limits, total));
      }
    } else if (group !== 'global') {
      errors.push(`Jest: Coverage data for ${group} was not found.`);
    }
  }
  return errors;
};
