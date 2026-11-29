import { createHash } from 'node:crypto';

import type { ToolName } from '../types/tool-name.type';

/**
 * The cache key of a selection command. Previously there was one cache per project, and `test` and
 * `test:db` (another config, other setupFiles, another number of tests in the same
 * file) planned each other with foreign facts: a group went over the ceiling.
 * The RUNNER flags (`--changed-since`, `--shard`, resuming) are not part of the key:
 * a narrow run of the same command updates the same facts.
 */
export const cacheKey = (tool: ToolName, command: readonly string[]): string =>
  `${tool}-${createHash('sha256').update(JSON.stringify(command)).digest('hex').slice(0, 16)}`;
