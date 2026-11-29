import { mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { RunnerSandbox } from '../testing/runner-sandbox';

/**
 * The built `jest-groups` in a project with TypeScript of each supported line.
 * The text estimate is done by the AST: the project TypeScript if it has the JS API
 * (5.9, 6.x), otherwise the project `@typescript/typescript6` (TypeScript 7 has only
 * `{version}` as the main entry), otherwise the regex with a log line. Previously
 * TypeScript 7 in a project brought the whole runner down with code 2 ("Cannot read properties
 * of undefined (reading 'Latest')»).
 *
 * The difference between the paths is visible in the plan: an `.each` table of 8 rows by the AST gives 10 tests
 * (8 × 1.25), the regex does not count it: a full plan group (285).
 */
const ROOT = join(__dirname, '..', '..');
const RUNNER = join(ROOT, 'dist', 'bin', 'jest-groups.js');
const TABLE_SPEC = "it.each([[1], [2], [3], [4], [5], [6], [7], [8]])('%s', () => undefined);\n";

const LINES = [
  ['5.9', 'typescript', '5.9.3'],
  ['6.0', 'typescript-6', '6.0.3'],
  ['7.0 (latest, without the JS API)', 'typescript-7', '7.0.2'],
] as const;

describe('jest-groups: the project TypeScript of each line', () => {
  const sandboxes: RunnerSandbox[] = [];
  afterEach(() => {
    for (const sandbox of sandboxes.splice(0)) {
      sandbox.dispose();
    }
  });
  /** A project whose node_modules contains `links`: module name → a package from the library node_modules. */
  const project = (links: Record<string, string>): RunnerSandbox => {
    const sandbox = new RunnerSandbox(RUNNER);
    sandboxes.push(sandbox);
    for (const [name, pkg] of Object.entries(links)) {
      mkdirSync(dirname(sandbox.abs(`node_modules/${name}`)), { recursive: true });
      symlinkSync(realpathSync(join(ROOT, 'node_modules', pkg)), sandbox.abs(`node_modules/${name}`), 'dir');
    }
    sandbox.setCounts({ 'a.spec.ts': 8 });
    writeFileSync(sandbox.abs('a.spec.ts'), TABLE_SPEC);
    return sandbox;
  };

  it('the fixtures differ: three different versions are put into the project', () => {
    const versions = LINES.map(
      ([, pkg]) =>
        (createRequire(join(ROOT, 'package.json'))(`${pkg}/package.json`) as { version: string }).version,
    );
    expect(versions).toEqual(LINES.map(([, , version]) => version));
  });

  it.each(LINES)(
    'TypeScript %s (with @typescript/typescript6 in the project): an .each table by the AST gives a plan of 10',
    (_line, pkg, version) => {
      const result = project({
        typescript: pkg,
        '@typescript/typescript6': '@typescript/typescript6',
      }).invoke({
        flags: ['--dry-run'],
      });

      expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
      expect(result.stdout).toContain('group 1: files 1, planned tests 10');
      // The fallback package is taken only when the project TypeScript has no JS API.
      expect(result.stdout.includes('estimating with @typescript/typescript6 6.0.3')).toBe(
        version.startsWith('7.'),
      );
    },
  );

  it.each(LINES)(
    'TypeScript %s without @typescript/typescript6: 5.9 and 6 give the AST, 7 the regex with a line',
    (_line, pkg, version) => {
      const result = project({ typescript: pkg }).invoke({ flags: ['--dry-run'] });

      expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
      const latest = version.startsWith('7.');
      expect(result.stdout).toContain(`group 1: files 1, planned tests ${latest ? 285 : 10}`);
      expect(
        result.stdout.includes(
          `[jest groups] the project TypeScript ${version} without the JS API, @typescript/typescript6 is not installed: estimating with a regex`,
        ),
      ).toBe(latest);
    },
  );

  it('without TypeScript in the project: the regex silently: an unproven table gives a full plan group', () => {
    const result = project({}).invoke({ flags: ['--dry-run'] });

    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    expect(result.stdout).toContain('group 1: files 1, planned tests 285');
    expect(result.stdout).not.toContain('typescript');
  });

  /** A cache entry about a spec after a run. */
  const cached = (sandbox: RunnerSandbox) => {
    // The state of the previous run (`*.last-run.json`) lies next to the cache.
    const files = sandbox.cacheFiles().filter((name) => !name.endsWith('.last-run.json'));
    expect(files).toHaveLength(1);
    const parsed = JSON.parse(
      readFileSync(join(sandbox.abs('node_modules/.cache/jest-test-groups'), files[0] ?? ''), 'utf8'),
    ) as { files: Record<string, { tests: number; estimate?: number; estimator?: string }> };
    return parsed.files['a.spec.ts'];
  };
  /** A run without TypeScript (the regex), then TypeScript 5.9 appears in the project. */
  const regexThenTypescript = (): RunnerSandbox => {
    const sandbox = project({});
    expect(sandbox.invoke().status).toBe(0);
    // A fact of 8 with a regex estimate of 1 (it does not count the table).
    expect(cached(sandbox)).toMatchObject({ tests: 8, estimate: 1, estimator: 'regex' });
    symlinkSync(
      realpathSync(join(ROOT, 'node_modules', 'typescript')),
      sandbox.abs('node_modules/typescript'),
      'dir',
    );
    return sandbox;
  };

  it('the file did not change, the estimator changed: the cache gets the estimate of the new estimator, not the old one', () => {
    const sandbox = regexThenTypescript();
    expect(sandbox.invoke().status).toBe(0);
    expect(cached(sandbox)).toMatchObject({ tests: 8, estimate: 8, estimator: 'ast' });
  });

  it('a regex estimate in the cache does not calibrate the AST: TypeScript appeared: a changed file is not inflated', () => {
    const sandbox = regexThenTypescript();
    const before = statSync(sandbox.abs('a.spec.ts')).size;
    writeFileSync(
      sandbox.abs('a.spec.ts'),
      "it.each([[1], [2], [3], [4], [5], [6], [7], [8], [9], [10]])('%s', () => undefined);\n",
    );
    const after = statSync(sandbox.abs('a.spec.ts')).size;
    const result = sandbox.invoke({ flags: ['--dry-run'] });

    // The pair "fact 8 / estimate 1" comes from another estimator: a calibration of ×8 would give
    // 8 + (10 - 1) × 8 = 80. The plan is without it: the fact, the estimate × 1.25, growth of the size.
    const expected = Math.max(8, Math.ceil(10 * 1.25), Math.ceil((8 * after) / before));
    expect(expected).toBeLessThan(80);
    expect(result.stdout).toContain(`group 1: files 1, planned tests ${expected}`);
  });
});
