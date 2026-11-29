import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { writeAtomically } from '../files/write-atomically';
import type { TestCache } from '../types/test-cache.type';

/**
 * Writing the cache of a command. Entries of files that no longer exist on disk are removed:
 * previously the cache accumulated deleted and renamed specs indefinitely. Files that
 * exist but did not get into this run (a narrow selection) stay: their facts are correct.
 */
export const writeTestCache = (dir: string, key: string, cache: TestCache, root: string): void => {
  const files = Object.fromEntries(
    Object.entries(cache.files)
      .filter(([file]) => existsSync(join(root, file)))
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  );
  writeAtomically(join(dir, `${key}.json`), `${JSON.stringify({ ...cache, files }, null, 1)}\n`);
};
