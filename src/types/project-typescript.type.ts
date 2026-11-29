import type { TypescriptApi } from './typescript-api.type';

/** What the runner estimates the project specs by text with. */
export interface ProjectTypescript {
  /** The JS API for an AST estimate; null means a regex estimate. */
  readonly typescript: TypescriptApi | null;
  /**
   * A log line when the project has TypeScript but the estimate does not use it
   * (TypeScript 7 without the JS API, a broken installation); null means nothing to say.
   */
  readonly note: string | null;
}
