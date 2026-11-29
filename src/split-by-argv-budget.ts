/**
 * Splits groups so that the arguments of one run (`argLength(file)` bytes per
 * file plus `fixed` for the common part of the command) do not exceed `budget`. A file
 * that does not fit even alone goes as a separate run: the path will not get shorter,
 * and an OS refusal is then an honest answer about this file.
 */
export const splitByArgvBudget = (
  groups: readonly (readonly string[])[],
  budget: number,
  fixed: number,
  argLength: (file: string) => number,
): string[][] => {
  const result: string[][] = [];
  for (const group of groups) {
    let current: string[] = [];
    let used = fixed;
    for (const file of group) {
      const length = argLength(file) + 1;
      if (current.length > 0 && used + length > budget) {
        result.push(current);
        current = [];
        used = fixed;
      }
      current.push(file);
      used += length;
    }
    if (current.length > 0) {
      result.push(current);
    }
  }
  return result;
};
