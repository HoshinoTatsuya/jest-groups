import type { CacheEntry } from './cache-entry.type';

/** The cache of one selection command: file → fact. */
export interface TestCache {
  readonly version: 2;
  /** The selection command the cache was written for, for analysis, not for checking. */
  readonly command: readonly string[];
  readonly files: Record<string, CacheEntry>;
}
