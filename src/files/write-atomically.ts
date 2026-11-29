import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Writing through a temporary file and rename: an interrupted write (SIGKILL, a full
 * disk) left truncated JSON, and the next run silently lost the whole cache
 * history: groups were planned by the estimate again. A rename within a directory
 * is atomic: on disk there is either the old file or the new one entirely. The directory is created
 * (CI artifacts): otherwise the whole run would pass, and the write would fail with ENOENT.
 */
export const writeAtomically = (path: string, content: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, path);
};
