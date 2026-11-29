import { findLastJson } from '../find-last-json';

/**
 * The selection from the output of `vitest list --filesOnly --json`: an array of `{ file,
 * projectName? }`. A file that belongs to several projects comes as one entry per
 * project, and is returned that way (the number of copies is needed by the "executed twice" check).
 */
export const parseVitestListOutput = (stdout: string): string[] | null =>
  findLastJson(
    stdout,
    '[',
    (value): value is { file: string }[] =>
      Array.isArray(value) &&
      value.every(
        (item) =>
          typeof item === 'object' && item !== null && typeof (item as { file?: unknown }).file === 'string',
      ),
  )?.map((item) => item.file) ?? null;
