import { JestGroupsError } from './jest-groups.error';
import { mergeReports } from './merge-reports';
import type { JestReport } from './types/jest-report.type';
import type { ReportMeta } from './types/report-meta.type';

/**
 * Merging the reports of shards (`--shard i/n` on different CI machines) into one report of the whole suite.
 * The report of one shard is marked partial, and `jest-assert-no-skipped` will not accept it; the merged one is
 * already the whole suite if the merge proved completeness. The proof is by the runner marks, not by
 * the number of files:
 *
 * - all reports are shards of one layout (the same tool, the same number of shards, the same plan
 *   fingerprint): shards of different selections or code versions would add up to a "suite" that does not exist;
 * - the shard numbers are exactly 1…n, each once: a missing CI machine would otherwise look like a clean
 *   run;
 * - no file is listed in two shards.
 *
 * Partiality reasons other than the shard itself (`changed-since …`) must coincide in all shards and
 * go into the merged report: "changed only" on all machines is still not the whole suite.
 * That every shard ran exactly its own files was checked by the runner in its run.
 */
export const mergeShardReports = (
  inputs: readonly { readonly path: string; readonly report: JestReport }[],
): JestReport => {
  if (inputs.length === 0) {
    throw new JestGroupsError('nothing to merge: not a single shard report is given');
  }
  const shards = inputs.map(({ path, report }) => {
    const meta = report.jestGroups as ReportMeta | undefined;
    const match = typeof meta?.shard === 'string' ? /^(\d+)\/(\d+)$/.exec(meta.shard) : null;
    if (meta === undefined || match === null) {
      throw new JestGroupsError(`${path}: not a shard report of the group runner (no jestGroups.shard mark)`);
    }
    if (typeof meta.plan !== 'string' || !Array.isArray(meta.files)) {
      throw new JestGroupsError(
        `${path}: the shard report has no plan fingerprint and no list of files: the report was written by a runner version ` +
          'before 0.9.0; rerun the shard',
      );
    }
    const others = (meta.partial ?? '')
      .split(', ')
      .filter((reason) => reason !== '' && !reason.startsWith('shard '))
      .join(', ');
    return {
      path,
      report,
      meta,
      index: Number(match[1]),
      count: Number(match[2]),
      others,
    };
  });
  const [first] = shards;
  if (first === undefined) {
    throw new JestGroupsError('nothing to merge: not a single shard report is given');
  }
  for (const shard of shards) {
    const differs = [
      shard.meta.tool !== first.meta.tool ? `tool ${shard.meta.tool} ≠ ${first.meta.tool}` : null,
      shard.count !== first.count ? `shards ${shard.count} ≠ ${first.count}` : null,
      shard.meta.plan !== first.meta.plan ? `plan ${shard.meta.plan} ≠ ${first.meta.plan}` : null,
      shard.others !== first.others ? `partiality reasons "${shard.others}" ≠ "${first.others}"` : null,
    ].filter((line): line is string => line !== null);
    if (differs.length > 0) {
      throw new JestGroupsError(
        `${shard.path} and ${first.path} are shards of different runs: ${differs.join('; ')}`,
      );
    }
  }
  const byIndex = new Map<number, string[]>();
  for (const shard of shards) {
    byIndex.set(shard.index, [...(byIndex.get(shard.index) ?? []), shard.path]);
  }
  const repeated = [...byIndex].filter(([, paths]) => paths.length > 1);
  if (repeated.length > 0) {
    throw new JestGroupsError(
      `a shard is given twice: ${repeated.map(([index, paths]) => `${index}/${first.count}: ${paths.join(', ')}`).join('; ')}`,
    );
  }
  const missing = Array.from({ length: first.count }, (_, index) => index + 1).filter(
    (index) => !byIndex.has(index),
  );
  if (missing.length > 0) {
    throw new JestGroupsError(
      `no reports of shards ${missing.map((index) => `${index}/${first.count}`).join(', ')}: ` +
        'without them the merge would look like a check of the whole suite',
    );
  }
  const owner = new Map<string, string>();
  const shared: string[] = [];
  for (const shard of shards) {
    for (const file of shard.meta.files ?? []) {
      const previous = owner.get(file);
      if (previous !== undefined) {
        shared.push(`${file} (${previous} and ${shard.path})`);
      }
      owner.set(file, shard.path);
    }
  }
  if (shared.length > 0) {
    throw new JestGroupsError(`files are listed in two shards: ${shared.join(', ')}`);
  }
  const ordered = [...shards].sort((left, right) => left.index - right.index);
  const meta: ReportMeta = {
    tool: first.meta.tool,
    groups: ordered.reduce((total, shard) => total + shard.meta.groups, 0),
    shards: first.count,
    ...(first.others === '' ? {} : { partial: first.others }),
  };
  return { ...mergeReports(ordered.map((shard) => shard.report)), jestGroups: meta };
};
