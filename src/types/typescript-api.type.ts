/**
 * The TypeScript JS API the runner parses specs with: the `typescript` module of
 * the 5.x and 6.x lines or the `@typescript/typescript6` package. Its own description, not
 * the type of the `typescript` package: in TypeScript 7 (a compiler in Go) the main entry is
 * only `{ version, versionMajorMinor }`, there are no types of the old API in it, and
 * the library declarations do not refer to them.
 *
 * Here is what the consumer compiler sees; before parsing the runner
 * checks ALL members it uses (`TYPESCRIPT_API_MEMBERS`).
 */
export interface TypescriptApi {
  readonly version: string;
  readonly createSourceFile: (...args: never[]) => unknown;
  readonly forEachChild: (...args: never[]) => unknown;
  readonly ScriptTarget: { readonly Latest: number };
  readonly NodeFlags: { readonly Const: number };
}
