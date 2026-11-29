/**
 * The arguments without the flag `name` (camelCase, as jest writes it) in any
 * spelling: `--name=v`, `--name v`, `--kebab-name=v`, `--kebab-name v`.
 * The runner needs it where it OVERRIDES the flag for groups (`--coverageThreshold`:
 * the runner checks the threshold over the merged coverage), and yargs would give a duplicate flag
 * to jest as an array.
 */
export const withoutFlag = (args: readonly string[], name: string): string[] => {
  const kebab = name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  const result: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    if (arg === `--${name}` || arg === `--${kebab}`) {
      index++;
      continue;
    }
    if (arg.startsWith(`--${name}=`) || arg.startsWith(`--${kebab}=`)) {
      continue;
    }
    result.push(arg);
  }
  return result;
};
