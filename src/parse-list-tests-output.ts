import { findLastJson } from './find-last-json';

/**
 * The selection from the output of `jest --listTests --json`: the LAST array of strings that
 * starts on a new line. jest itself prints it on one line, but the command
 * after `--` may be a wrapper, and the wrapper prints the array with indentation, one line
 * per element: a line-by-line search saw only `[` in it and answered "no list".
 * Before the array there may be wrapper lines (`pnpm run` prints a header), after it
 * log lines, so it is searched from the end. An array only from the start of a line: a `[`
 * inside a line (the path `app/[id]/…` in one-line output) does not count as a start,
 * otherwise a `[]` from a path would be read as an empty selection. `null` means no list: this is a failure,
 * not an empty selection.
 */
export const parseListTestsOutput = (stdout: string): string[] | null =>
  findLastJson(
    stdout,
    '[',
    (value): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string'),
  );
