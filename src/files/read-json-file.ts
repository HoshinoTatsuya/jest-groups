import { readFileSync } from 'node:fs';

import { JSON_FILE_READ } from '../constants/json-file-read.constant';
import type { JsonFileRead } from '../types/json-file-read.type';

/**
 * A group report or coverage. Previously any read failure was read as "jest did not
 * write the report", and a truncated file (jest killed in the middle of writing, a full disk)
 * sent people to look for why jest did not get to the report, although it did. A JSON object
 * is required: `null` or a number in place of a report is also "the wrong file".
 */
export const readJsonFile = <T>(path: string): JsonFileRead<T> => {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { kind: JSON_FILE_READ.missing };
    }
    return { kind: JSON_FILE_READ.invalid, reason: `could not be read: ${String(error)}` };
  }
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { kind: JSON_FILE_READ.invalid, reason: `JSON, but not an object (${text.length} bytes)` };
    }
    return { kind: JSON_FILE_READ.ok, value: value as T };
  } catch (error) {
    return {
      kind: JSON_FILE_READ.invalid,
      reason: `not JSON; truncated? (${text.length} bytes: ${error instanceof Error ? error.message : String(error)})`,
    };
  }
};
