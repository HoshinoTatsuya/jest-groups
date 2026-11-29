/** The file fingerprint for cache freshness. */
export interface FileStamp {
  readonly mtimeMs: number;
  readonly size: number;
}
