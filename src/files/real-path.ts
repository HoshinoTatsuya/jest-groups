import { realpathSync } from 'node:fs';

/**
 * Paths are real: a directory through a symlink (/var → /private/var on macOS) would
 * give relative paths like ../../.. and foreign cache keys.
 */
export const realPath = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};
