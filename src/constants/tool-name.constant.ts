import { deepFreeze } from '../deep-freeze';

/** The tools the runner can run in groups. */
export const TOOL_NAME = { jest: 'jest', vitest: 'vitest', pytest: 'pytest' } as const;

deepFreeze(TOOL_NAME);
