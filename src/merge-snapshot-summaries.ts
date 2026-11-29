/**
 * The snapshot summary of a merged report. Previously the summary of the FIRST group was taken: obsolete
 * snapshots and unchecked keys of the other groups disappeared from the report. The fields
 * are merged by meaning (jest 30, `TestScheduler`): counters per spec file are
 * summed; obsolete snapshot FILES (`filesRemovedList`) jest looks for across the whole
 * tree in each group, so a union, not a sum (otherwise there would be
 * "groups × N" of them); `failure` if at least one group failed.
 */
export const mergeSnapshotSummaries = (
  summaries: readonly Record<string, unknown>[],
): Record<string, unknown> | undefined => {
  if (summaries.length === 0) {
    return undefined;
  }
  const merged: Record<string, unknown> = {};
  const keys = [...new Set(summaries.flatMap((summary) => Object.keys(summary)))];
  for (const key of keys) {
    const values = summaries.map((summary) => summary[key]).filter((value) => value !== undefined);
    if (key === 'filesRemovedList') {
      merged[key] = [...new Set(values.flatMap((value) => (Array.isArray(value) ? value : [])))].sort();
    } else if (values.every((value) => typeof value === 'number')) {
      merged[key] = (values as number[]).reduce((total, value) => total + value, 0);
    } else if (values.every((value) => typeof value === 'boolean')) {
      merged[key] = values.some(Boolean);
    } else if (values.every((value) => Array.isArray(value))) {
      merged[key] = values.flat();
    } else {
      merged[key] = values[0];
    }
  }
  if (Array.isArray(merged['filesRemovedList'])) {
    merged['filesRemoved'] = merged['filesRemovedList'].length;
  }
  return merged;
};
