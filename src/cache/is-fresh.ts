import type { CacheEntry } from '../types/cache-entry.type';
import type { FileStamp } from '../types/file-stamp.type';

/** A cache fact is fresh: the file fingerprint is the same as before the run that gave the fact. */
export const isFresh = (entry: CacheEntry | undefined, stamp: FileStamp | null): boolean =>
  entry !== undefined && stamp !== null && entry.mtimeMs === stamp.mtimeMs && entry.size === stamp.size;
