import { TYPESCRIPT6_PACKAGE } from '../constants/typescript6-package.constant';
import { isTypescriptApi } from '../is-typescript-api';
import type { LoadedModule } from '../types/loaded-module.type';
import type { ProjectTypescript } from '../types/project-typescript.type';
import { loadProjectModule } from './load-project-module';

/**
 * The PROJECT's TypeScript, not the library's: the parser version is the same as for the spec code.
 *
 * Order: the project's `typescript` if it has the JS API (5.x, 6.x); otherwise
 * the project's `@typescript/typescript6` (TypeScript 7 is a compiler in Go, its
 * main entry gives only `{ version }`, the old API is a separate package);
 * otherwise a regex, and a log line says so. Previously TypeScript 7 passed as
 * the API, and the very first parse brought the whole runner down ("reading 'Latest'").
 *
 * Both are looked up from `cwd` (in a monorepo also up the directories, as Node does),
 * but not from the library location: otherwise the plan would depend on how the package
 * manager laid out its dependencies.
 */
export const loadProjectTypescript = (cwd: string): ProjectTypescript => {
  const versionOf = (module: unknown): string => {
    const version = (module as { version?: unknown } | null)?.version;
    return typeof version === 'string' ? version : 'of an unknown version';
  };
  const describe = (loaded: LoadedModule, missing: string): string =>
    loaded.kind === 'missing'
      ? missing
      : loaded.kind === 'failed'
        ? `did not load (${loaded.message})`
        : `${versionOf(loaded.module)} without the JS API`;

  const project = loadProjectModule(cwd, 'typescript');
  if (project.kind === 'loaded' && isTypescriptApi(project.module)) {
    return { typescript: project.module, note: null };
  }
  const reason = project.kind === 'missing' ? null : `the project TypeScript ${describe(project, '')}`;
  const fallback = loadProjectModule(cwd, TYPESCRIPT6_PACKAGE);
  if (fallback.kind === 'loaded' && isTypescriptApi(fallback.module)) {
    return {
      typescript: fallback.module,
      note:
        reason === null
          ? null
          : `${reason}: estimating with ${TYPESCRIPT6_PACKAGE} ${versionOf(fallback.module)}`,
    };
  }
  // A project without TypeScript and without the fallback package is an ordinary JS project: a regex, silently.
  if (reason === null && fallback.kind === 'missing') {
    return { typescript: null, note: null };
  }
  return {
    typescript: null,
    note:
      `${reason ?? 'the project has no TypeScript'}, ${TYPESCRIPT6_PACKAGE} ${describe(fallback, 'is not installed')}: ` +
      'estimating with a regex: it does not count .each tables and loops, such files go in a group of their own ' +
      `until the first fact. More precise: ${TYPESCRIPT6_PACKAGE} in the project devDependencies`,
  };
};
