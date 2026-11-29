/**
 * The command flags the runner sets for every group itself, in ANY spelling
 * the argv parser of the tool understands (yargs for jest, cac for vitest):
 * `--maxWorkers`, `--max-workers`, `--max-workers=16` are one name; a group
 * of short flags `-bi` is `-b -i`; `-w4` is `-w` with a value. Previously
 * only camelCase was checked, and `--max-workers=16` slipped past the refusal, while
 * `--watch-all` hung the hook. `--no-<flag>` (turning off) does not get in the runner's way.
 *
 * `long` are camelCase names in lower case, `short` are letters, `words` are
 * positional subcommand words (for vitest: `run`, `watch`, `list`…), `valuedShort` are
 * short flags with a value: in the group `-kn` after `k` comes a value, not the flag `-n`.
 */
export const findOwnedFlags = (
  args: readonly string[],
  owned: {
    readonly long: readonly string[];
    readonly short: readonly string[];
    readonly words: readonly string[];
    readonly longPrefixes?: readonly string[];
    readonly valuedShort?: readonly string[];
  },
): string[] =>
  args.filter((arg) => {
    const long = /^--([^=]+)/.exec(arg)?.[1];
    if (long !== undefined) {
      if (long.startsWith('no-')) {
        return false;
      }
      const name = long
        .replace(/-+([a-zA-Z0-9])/g, (_, letter: string) => letter.toUpperCase())
        .toLowerCase();
      return (
        owned.long.includes(name) || (owned.longPrefixes ?? []).some((prefix) => name.startsWith(prefix))
      );
    }
    const letters = /^-([a-zA-Z]+)/.exec(arg)?.[1];
    if (letters !== undefined) {
      // The letter of a flag with a value (`-k expression` in pytest) ends the group: what follows is the value.
      for (const letter of letters) {
        if (owned.short.includes(letter)) {
          return true;
        }
        if ((owned.valuedShort ?? []).includes(letter)) {
          return false;
        }
      }
      return false;
    }
    return owned.words.includes(arg);
  });
