import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ProcessRunner } from '../types/process-runner.type';
import { runMergeCli } from './run-merge-cli';

/**
 * The shard merge CLI: files, exit codes and the coverage of jest shards with a threshold over the merged one. The jest
 * command is replaced by a process port: the threshold is taken from its `--showConfig`.
 */
describe('runMergeCli', () => {
  let work = '';
  let lines: string[] = [];
  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'jest-groups-merge-')));
    lines = [];
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  const at = (file: string): string => join(work, file);
  const writeShard = (index: number, count: number, files: string[], tool = 'jest'): string => {
    const path = at(`shard-${index}.json`);
    writeFileSync(
      path,
      JSON.stringify({
        success: true,
        numTotalTests: files.length,
        testResults: files.map((file) => ({
          name: at(file),
          assertionResults: [{ status: 'passed', fullName: file }],
        })),
        jestGroups: {
          tool,
          groups: 1,
          partial: `shard ${index}/${count}`,
          shard: `${index}/${count}`,
          plan: 'p',
          files,
        },
      }),
    );
    return path;
  };
  /** Shard coverage: a file of two statements, the shard executed the marked ones. */
  const writeCoverage = (name: string, hits: [number, number]): string => {
    const file = at('src/a.ts');
    const span = (line: number) => ({ start: { line, column: 0 }, end: { line, column: 10 } });
    writeFileSync(
      at(name),
      JSON.stringify({
        [file]: {
          path: file,
          statementMap: { 0: span(1), 1: span(2) },
          s: { 0: hits[0], 1: hits[1] },
          fnMap: {},
          f: {},
          branchMap: {},
          b: {},
        },
      }),
    );
    return at(name);
  };
  const showConfig =
    (threshold: unknown): ProcessRunner =>
    async () => ({
      status: 0,
      stdout: JSON.stringify({
        configs: [{}],
        globalConfig: { coverageThreshold: threshold },
        version: '30.5.2',
      }),
    });
  const merge = (argv: string[], run: ProcessRunner = showConfig(undefined)) =>
    runMergeCli(argv, run, (line) => lines.push(line));

  it('two shards: a merged report of the whole suite, code 0', async () => {
    const code = await merge([
      '--out',
      at('merged.json'),
      writeShard(1, 2, ['a.spec.ts']),
      writeShard(2, 2, ['b.spec.ts']),
    ]);
    expect(code).toBe(0);
    const merged = JSON.parse(readFileSync(at('merged.json'), 'utf8')) as {
      numTotalTests: number;
      jestGroups: unknown;
    };
    expect(merged).toMatchObject({ numTotalTests: 2, jestGroups: { tool: 'jest', groups: 2, shards: 2 } });
    expect(lines).toEqual(['[shard merge] shards 2, groups 2, tests 2']);
  });

  it('a merge failure: code 2, and the previous green report is removed: it will not be read as fresh', async () => {
    writeFileSync(at('merged.json'), '{"success":true}');
    expect(await merge(['--out', at('merged.json'), writeShard(1, 2, ['a.spec.ts'])])).toBe(2);
    expect(existsSync(at('merged.json'))).toBe(false);
  });

  it('shard coverage is merged, the project threshold is checked over the merged one: 50 % + 50 % = 100 % passes 90 %', async () => {
    const shards = [writeShard(1, 2, ['a.spec.ts']), writeShard(2, 2, ['b.spec.ts'])];
    const argv = [
      '--out',
      at('merged.json'),
      '--merge-coverage',
      at('coverage.json'),
      '--coverage',
      writeCoverage('c1.json', [1, 0]),
      '--coverage',
      writeCoverage('c2.json', [0, 1]),
      ...shards,
      '--',
      'jest',
    ];
    expect(await merge(argv, showConfig({ global: { lines: 90 } }))).toBe(0);
    const coverage = JSON.parse(readFileSync(at('coverage.json'), 'utf8')) as Record<
      string,
      { s: Record<string, number> }
    >;
    expect(coverage[at('src/a.ts')]?.s).toEqual({ 0: 1, 1: 1 });
  });

  it('the merged one is below the threshold: code 1, the text as in jest', async () => {
    const argv = [
      '--out',
      at('merged.json'),
      '--merge-coverage',
      at('coverage.json'),
      '--coverage',
      writeCoverage('c1.json', [1, 0]),
      '--coverage',
      writeCoverage('c2.json', [1, 0]),
      writeShard(1, 2, ['a.spec.ts']),
      writeShard(2, 2, ['b.spec.ts']),
      '--',
      'jest',
    ];
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await merge(argv, showConfig({ global: { lines: 90 } }))).toBe(1);
      expect(errors.mock.calls.flat().join('\n')).toContain('(50%)');
    } finally {
      errors.mockRestore();
    }
  });

  it.each([
    ['fewer coverages than shards', ['--coverage', 'ONE'], 'shard coverages 1, reports 2', 'jest'],
    [
      'without a jest command',
      ['--coverage', 'ONE', '--coverage', 'TWO'],
      'a jest command after "--" is required',
      null,
    ],
    ['one coverage twice', ['--coverage', 'ONE', '--coverage', 'ONE'], 'shard coverage given twice', 'jest'],
    ['vitest shards', ['--coverage', 'ONE', '--coverage', 'TWO'], 'jest only', 'jest'],
  ])('coverage: %s: refused (code 2)', async (name, coverageArgs, message, command) => {
    const tool = name === 'vitest shards' ? 'vitest' : 'jest';
    const args = coverageArgs.map((arg) =>
      arg === 'ONE'
        ? writeCoverage('c1.json', [1, 0])
        : arg === 'TWO'
          ? writeCoverage('c2.json', [0, 1])
          : arg,
    );
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const code = await merge([
        '--out',
        at('merged.json'),
        '--merge-coverage',
        at('coverage.json'),
        ...args,
        writeShard(1, 2, ['a.spec.ts'], tool),
        writeShard(2, 2, ['b.spec.ts'], tool),
        ...(command === null ? [] : ['--', command]),
      ]);
      expect(code).toBe(2);
      expect(errors.mock.calls.flat().join('\n')).toContain(message);
    } finally {
      errors.mockRestore();
    }
  });
});
