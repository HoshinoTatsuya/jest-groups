import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { RunnerSandbox } from '../testing/runner-sandbox';

/**
 * The built `jest-groups`: the project TypeScript (with the JS API) throws a prototype-less
 * value from parsing. The runner refusal must be the line "FAILED: jest group
 * runner" with code 2, not an unhandled TypeError from the refusal handler.
 */
const ROOT = join(__dirname, '..', '..');
const RUNNER = join(ROOT, 'dist', 'bin', 'jest-groups.js');

describe('jest-groups: a refusal on which String() throws', () => {
  let sandbox: RunnerSandbox | undefined;
  afterEach(() => sandbox?.dispose());

  it('the project createSourceFile throws Object.create(null): "FAILED: jest group runner", code 2', () => {
    sandbox = new RunnerSandbox(RUNNER);
    const dir = sandbox.abs('node_modules/typescript');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'typescript', version: '5.9.3' }));
    writeFileSync(
      join(dir, 'index.js'),
      `const real = require(${JSON.stringify(realpathSync(join(ROOT, 'node_modules', 'typescript')))});\n` +
        'module.exports = { ...real, createSourceFile() { throw Object.create(null); } };\n',
    );
    sandbox.setCounts({ 'a.spec.ts': 1 });
    writeFileSync(sandbox.abs('a.spec.ts'), "it('a', () => undefined);\n");

    const result = sandbox.invoke({ flags: ['--dry-run'] });

    expect({ status: result.status, stderr: result.stderr }).toEqual({
      status: 2,
      stderr: 'FAILED: jest group runner: [object Object]\n',
    });
  }, 30_000);
});
