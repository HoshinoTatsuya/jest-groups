import { createRequire } from 'node:module';
import { join } from 'node:path';

import type { LoadedModule } from '../types/loaded-module.type';
import { valueText } from '../value-text';

/**
 * The module `id` as the project code in `cwd` would see it. If the module ITSELF is not found,
 * it is absent; any other failure (a broken installation, its dependency not found) is
 * a separate answer with a reason, not "absent".
 */
export const loadProjectModule = (cwd: string, id: string): LoadedModule => {
  try {
    return { kind: 'loaded', module: createRequire(join(cwd, 'package.json'))(id) };
  } catch (error) {
    // Fields, not instanceof Error: an error from another realm (vm, the jest
    // sandbox) does not inherit the local Error.
    // A throwing field getter means no fields: the refusal stays "did not load", not a TypeError.
    let code: unknown;
    let raw: unknown;
    try {
      ({ code, message: raw } = (error ?? {}) as { code?: unknown; message?: unknown });
    } catch {
      code = undefined;
    }
    const message = typeof raw === 'string' ? raw : valueText(error);
    return code === 'MODULE_NOT_FOUND' && message.startsWith(`Cannot find module '${id}'`)
      ? { kind: 'missing' }
      : { kind: 'failed', message: message.split('\n')[0] ?? message };
  }
};
