import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { LEGACY_CACHE_FILE } from '../constants/legacy-cache-file.constant';
import type { CacheEntry } from '../types/cache-entry.type';
import type { TestCache } from '../types/test-cache.type';
import { isCacheEntry } from './is-cache-entry';

/**
 * The cache of a command. The cache is a plan hint: an unreadable one means "no history", not
 * a failure. Commands without their own cache get facts from the pre-0.5.0 cache (`{file:
 * number}`) with a fingerprint that matches no file: such a fact
 * serves only as a lower bound (the larger of it and the text estimate).
 */
export const readTestCache = (dir: string, key: string, command: readonly string[]): TestCache => {
  const files: Record<string, CacheEntry> = {};
  try {
    const raw = JSON.parse(readFileSync(join(dir, `${key}.json`), 'utf8')) as { files?: unknown };
    for (const [file, entry] of Object.entries(raw.files ?? {})) {
      if (isCacheEntry(entry)) {
        files[file] = entry;
      }
    }
    return { version: 2, command, files };
  } catch {
    // no history of its own: try the old shared cache
  }
  try {
    const legacy = JSON.parse(readFileSync(join(dir, LEGACY_CACHE_FILE), 'utf8')) as Record<string, unknown>;
    for (const [file, tests] of Object.entries(legacy)) {
      if (Number.isInteger(tests) && (tests as number) > 0) {
        files[file] = { tests: tests as number, mtimeMs: -1, size: -1 };
      }
    }
  } catch {
    // and that is missing too
  }
  return { version: 2, command, files };
};
