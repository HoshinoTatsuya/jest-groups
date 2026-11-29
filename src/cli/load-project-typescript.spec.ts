import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { loadProjectTypescript } from './load-project-typescript';

/**
 * Choosing the JS API for the text estimate in a project: the project `typescript` with an API →
 * the project `@typescript/typescript6` → the regex. The project is a temporary directory
 * whose node_modules holds links to the real library packages
 * (typescript 5.9.3, 6.0.3, 7.0.2 and @typescript/typescript6 6.0.2).
 */
const LIBRARY_MODULES = join(__dirname, '..', '..', 'node_modules');

describe('loadProjectTypescript', () => {
  let work = '';
  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'jest-groups-ts-')));
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  const link = (name: string, pkg: string): void => {
    mkdirSync(dirname(join(work, 'node_modules', name)), { recursive: true });
    symlinkSync(realpathSync(join(LIBRARY_MODULES, pkg)), join(work, 'node_modules', name), 'dir');
  };
  const loaded = () => {
    const result = loadProjectTypescript(work);
    return { version: result.typescript?.version ?? null, note: result.note };
  };

  it.each([
    ['5.9.3', 'typescript'],
    ['6.0.3', 'typescript-6'],
  ])(
    'the project TypeScript %s: itself, without a line, even if typescript6 is next to it',
    (version, pkg) => {
      link('typescript', pkg);
      link('@typescript/typescript6', '@typescript/typescript6');
      expect(loaded()).toEqual({ version, note: null });
      // That very project module, not a copy of the library.
      expect(loadProjectTypescript(work).typescript).toBe(
        require(realpathSync(join(work, 'node_modules', 'typescript'))),
      );
    },
  );

  it('TypeScript 7 + @typescript/typescript6: the API from typescript6 and a line saying why', () => {
    link('typescript', 'typescript-7');
    link('@typescript/typescript6', '@typescript/typescript6');
    expect(loaded()).toEqual({
      version: '6.0.3',
      note: 'the project TypeScript 7.0.2 without the JS API: estimating with @typescript/typescript6 6.0.3',
    });
  });

  it('TypeScript 7 without typescript6: the regex and a line with a hint, not a refusal', () => {
    link('typescript', 'typescript-7');
    const result = loaded();
    expect(result.version).toBeNull();
    expect(result.note).toMatch(
      /^the project TypeScript 7\.0\.2 without the JS API, @typescript\/typescript6 is not installed: estimating with a regex: .*@typescript\/typescript6 in the project devDependencies$/,
    );
  });

  it('no TypeScript in the project: the regex silently (a JS project)', () => {
    expect(loaded()).toEqual({ version: null, note: null });
  });

  // As a separate test: the jest sandbox remembers a failed module lookup from the same directory.
  it('no TypeScript in the project, typescript6 present: it is taken silently', () => {
    link('@typescript/typescript6', '@typescript/typescript6');
    expect(loaded()).toEqual({ version: '6.0.3', note: null });
  });

  it('a typescript that did not load (its dependency is missing) is not "absent": a line with the reason', () => {
    mkdirSync(join(work, 'node_modules', 'typescript'), { recursive: true });
    writeFileSync(
      join(work, 'node_modules', 'typescript', 'package.json'),
      '{"name":"typescript","version":"9.9.9"}',
    );
    writeFileSync(
      join(work, 'node_modules', 'typescript', 'index.js'),
      "require('absent-dependency-of-ts');",
    );
    const result = loaded();
    expect(result.version).toBeNull();
    expect(result.note).toMatch(
      /^the project TypeScript did not load \(Cannot find module 'absent-dependency-of-ts'.*\), @typescript\/typescript6 is not installed: estimating with a regex/,
    );
  });

  it('typescript6 without an API (replaced): the regex with a line, not a TypeError on parsing', () => {
    link('typescript', 'typescript-7');
    mkdirSync(join(work, 'node_modules', '@typescript', 'typescript6'), { recursive: true });
    writeFileSync(join(work, 'node_modules', '@typescript', 'typescript6', 'package.json'), '{"name":"x"}');
    writeFileSync(
      join(work, 'node_modules', '@typescript', 'typescript6', 'index.js'),
      "exports.version = '6.0.0';",
    );
    expect(loaded()).toEqual({
      version: null,
      note: expect.stringMatching(
        /^the project TypeScript 7\.0\.2 without the JS API, @typescript\/typescript6 6\.0\.0 without the JS API: estimating with a regex/,
      ),
    });
  });
});
