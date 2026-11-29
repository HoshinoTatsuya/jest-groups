import { assessTests } from './assess-tests';
import type { TypescriptApi } from './types/typescript-api.type';

/**
 * An estimate of the number of tests of a file by its text; no less than 1: the file is worth running.
 * Whether the text proves it is `assessTests`.
 *
 * The exact number is known only after execution, so the estimate is needed for
 * a file without history in the cache and for calibrating a changed one. Without TypeScript (the project
 * does not have it), calls are counted by a regex: rougher, but better than "one
 * test per file".
 */
export const estimateTests = (typescript: TypescriptApi | null, path: string, text: string): number =>
  assessTests(typescript, path, text).tests;
