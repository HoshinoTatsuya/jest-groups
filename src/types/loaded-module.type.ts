/**
 * The result of loading a project module: the module itself is absent; the module exists but did not
 * load (a broken installation, its dependency is missing); loaded.
 */
export type LoadedModule =
  | { readonly kind: 'missing' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'loaded'; readonly module: unknown };
