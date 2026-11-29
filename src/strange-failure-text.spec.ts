import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadProjectTypescript } from './cli/load-project-typescript';
import { runGroups } from './run-groups';
import { FakeToolRunner } from './testing/fake-tool-runner';
import type { ProcessRunner } from './types/process-runner.type';
import type { RunGroupsOptions } from './types/run-groups-options.type';

/**
 * A failure on which `String()` itself throws (a value without a prototype, a throwing
 * `toString`): the branch that handles it must give a clear refusal instead of
 * replacing it with a TypeError "Cannot convert object to primitive value".
 */
describe('the text of a "strange" failure does not throw', () => {
  const strange = [
    ['without a prototype', (): unknown => Object.create(null)],
    [
      'with a throwing toString',
      (): unknown => ({
        toString: (): string => {
          throw new Error('toString');
        },
      }),
    ],
  ] as const;

  let root = '';
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'jest-groups-strange-')));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const options = (run: ProcessRunner, signal: AbortSignal): RunGroupsOptions => {
    writeFileSync(join(root, 'a.spec.ts'), '');
    return {
      command: ['jest'],
      out: join(root, 'out', 'report.json'),
      cwd: root,
      maxTests: 300,
      workers: 2,
      keepGoing: false,
      dryRun: false,
      run,
      log: () => undefined,
      typescript: null,
      signal,
    };
  };

  it.each(strange)(
    'runGroups: a signal with the reason %s before the selection: an interruption refusal',
    async (_label, make) => {
      const fake = new FakeToolRunner();
      fake.counts = { [join(root, 'a.spec.ts')]: 1 };
      const controller = new AbortController();
      controller.abort(make());
      await expect(runGroups(options(fake.run, controller.signal))).rejects.toMatchObject({
        name: 'JestGroupsError',
        message: 'interrupted by signal [object Object] during the selection',
        exitCode: 143,
      });
    },
  );

  it.each(strange)(
    'runGroups: a signal with the reason %s in the middle of a group: an interruption refusal',
    async (_label, make) => {
      const fake = new FakeToolRunner();
      fake.counts = { [join(root, 'a.spec.ts')]: 1 };
      const controller = new AbortController();
      const run: ProcessRunner = async (executable, args, mode, runOptions) => {
        const result = await fake.run(executable, args, mode, runOptions);
        if (args.includes('--runTestsByPath')) {
          controller.abort(make());
        }
        return result;
      };
      await expect(runGroups(options(run, controller.signal))).rejects.toMatchObject({
        name: 'JestGroupsError',
        message: 'interrupted by signal [object Object]: groups finished 0 of 1, the cache is saved',
        exitCode: 143,
      });
    },
  );

  it.each([
    ['without a prototype', 'throw Object.create(null);', '[object Object]'],
    ['with a throwing toString', "throw { toString() { throw new Error('toString'); } };", '[object Object]'],
    [
      'with a throwing message getter',
      "throw { get message() { throw new Error('getter'); } };",
      '[object Object]',
    ],
  ])(
    'loadProjectTypescript: the project typescript throws a value %s: a line with the reason',
    (_label, body, text) => {
      const dir = join(root, 'node_modules', 'typescript');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'typescript', version: '5.9.3' }));
      writeFileSync(join(dir, 'index.js'), `${body}\n`);
      const result = loadProjectTypescript(root);
      expect(result.typescript).toBeNull();
      expect(result.note?.startsWith(`the project TypeScript did not load (${text}), `)).toBe(true);
    },
  );
});
