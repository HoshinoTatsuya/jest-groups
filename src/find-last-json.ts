import { findClosingBracket } from './find-closing-bracket';

/**
 * The LAST JSON value with an opening bracket (`[` or `{`) at the start of a line
 * that `accept` accepts. Before it there may be wrapper lines (`pnpm run`
 * prints a header), after it log lines, so it is searched from the end. A bracket
 * not at the start of a line does not count as a start: a `[` inside a path in one-line
 * output would give a false array.
 */
export const findLastJson = <T>(
  stdout: string,
  opening: '[' | '{',
  accept: (value: unknown) => value is T,
): T | null => {
  const pattern = opening === '[' ? /^[ \t]*\[/gm : /^[ \t]*\{/gm;
  const starts = [...stdout.matchAll(pattern)].map((match) => match.index + match[0].length - 1);
  for (const start of starts.reverse()) {
    const end = findClosingBracket(stdout, start);
    if (end < 0) {
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(stdout.slice(start, end + 1));
      if (accept(parsed)) {
        return parsed;
      }
    } catch {
      // not JSON (a log line like `[info] …`): keep looking
    }
  }
  return null;
};
