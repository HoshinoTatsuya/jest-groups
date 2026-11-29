import { basename } from 'node:path';

/**
 * Indivisible plan units for vitest. A file path in a vitest command is not a path but
 * a substring FILTER: `vitest run /p/src/a.spec.ts` also runs `/p/src/data.spec.ts`
 * (the relative path of the second contains `a.spec.ts`; this is how `filterFiles` works in 4.1).
 * Files that the filter of one captures must go in one
 * group: otherwise the second one runs in a foreign group beyond its plan and once more in
 * its own.
 *
 * The capture is computed with a margin and without knowing `dir` from the config: any path
 * containing the NAME of the filter file (every vitest match is a subset
 * of this). An extra union costs only a larger unit; a miss costs a double
 * run, which the report check would catch anyway ("a file outside its group").
 */
export const vitestFilterUnits = (files: readonly string[]): string[][] => {
  const lower = files.map((file) => file.toLowerCase());
  const parent = files.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) {
      root = parent[root] ?? root;
    }
    parent[index] = root;
    return root;
  };
  for (const [index, file] of files.entries()) {
    const name = basename(file).toLowerCase();
    for (const [other, path] of lower.entries()) {
      if (other !== index && path.includes(name)) {
        parent[find(other)] = find(index);
      }
    }
  }
  const units = new Map<number, string[]>();
  for (const [index, file] of files.entries()) {
    const root = find(index);
    units.set(root, [...(units.get(root) ?? []), file]);
  }
  return [...units.values()].map((unit) => unit.sort());
};
