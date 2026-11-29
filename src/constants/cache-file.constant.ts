import { deepFreeze } from '../deep-freeze';

/**
 * The runner cache directory relative to the project root. It holds one file per
 * tool and selection command (`<tool>-<command hash>.json`) and
 * the state of the last run next to them. `counts.json` is the pre-0.5.0 cache: shared by
 * all commands, it is read only as a hint for a command without its own history.
 */
export const CACHE_DIR_SEGMENTS = ['node_modules', '.cache', 'jest-test-groups'] as const;

deepFreeze(CACHE_DIR_SEGMENTS);
