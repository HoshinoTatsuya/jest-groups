import { deepFreeze } from '../deep-freeze';

/** The outcome of reading a file jest writes: "no file" and "the file is not JSON" are treated differently. */
export const JSON_FILE_READ = { missing: 'missing', invalid: 'invalid', ok: 'ok' } as const;

deepFreeze(JSON_FILE_READ);
