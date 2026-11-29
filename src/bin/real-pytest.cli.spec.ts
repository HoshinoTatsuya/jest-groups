import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RunnerSandbox } from '../testing/runner-sandbox';

/**
 * The built `pytest-groups` against the REAL pytest + pytest-xdist from the package venv
 * (`.venv`, the versions are in requirements-pytest.txt). Without a venv the spec is
 * red with instructions, not skipped: a silent skip would look like
 * a check.
 */
const ROOT = join(__dirname, '..', '..');
const RUNNER = join(ROOT, 'dist', 'bin', 'pytest-groups.js');
const ASSERT = join(ROOT, 'dist', 'bin', 'jest-assert-no-skipped.js');
const PYTEST = join(ROOT, '.venv', 'bin', 'pytest');
if (!existsSync(RUNNER)) {
  throw new Error(`no ${RUNNER}: run pnpm run build first`);
}
if (!existsSync(PYTEST)) {
  throw new Error(`no ${PYTEST}: python3 -m venv .venv && .venv/bin/pip install -r requirements-pytest.txt`);
}

describe('pytest-groups on a real pytest', () => {
  let work = '';
  beforeEach(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'pytest-groups-real-')));
    mkdirSync(join(work, 'tests'));
    writeFileSync(join(work, 'pytest.ini'), '[pytest]\naddopts = -p no:cacheprovider\n');
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  const write = (file: string, text: string): void => writeFileSync(join(work, file), text);
  const env = (extra: Record<string, string> = {}) => ({
    ...process.env,
    JEST_GROUP_MIN_FREE_MB: '0',
    JEST_GROUP_MAX_LOAD_PERCENT: '1000',
    PYTEST_ADDOPTS: '',
    JEST_GROUPS_STRICT: '',
    ...extra,
  });
  const runner = (extra: Record<string, string> = {}, args: string[] = []) =>
    spawnSync(process.execPath, [RUNNER, '--out', join(work, 'r.json'), '--', PYTEST, ...args], {
      cwd: work,
      encoding: 'utf8',
      env: env(extra),
    });
  const report = () =>
    JSON.parse(readFileSync(join(work, 'r.json'), 'utf8')) as {
      numTotalTests: number;
      success: boolean;
      testResults: { name: string; assertionResults: unknown[] }[];
    };
  const groupLines = (stdout: string): string[] =>
    stdout.split('\n').filter((line) => line.startsWith('[group '));
  /** A test that writes the xdist worker name and the pid to a log. */
  const recording = (name: string, count: number, sleep = 0): string =>
    `import os, time\n${Array.from(
      { length: count },
      (_, index) =>
        `def test_${name}_${index}():\n    with open(${JSON.stringify(join(work, 'workers.log'))}, 'a') as log:\n        log.write(os.environ.get('PYTEST_XDIST_WORKER', 'none') + ' ' + str(os.getpid()) + '\\n')\n    time.sleep(${sleep})\n    with open(${JSON.stringify(join(work, 'done.log'))}, 'a') as log:\n        log.write('done\\n')\n`,
    ).join('\n')}`;

  it('groups by the EXACT number of tests from the collection, no more than two xdist workers, the report merged', () => {
    write('tests/test_a.py', recording('a', 6, 0.2));
    write('tests/test_b.py', recording('b', 3));
    write('tests/test_c.py', recording('c', 2));
    // A ceiling of 6 → a plan of 5: a (6) in its own group above the plan, b + c (5) in one.
    const result = runner({ JEST_GROUP_MAX_TESTS: '6' });

    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
    expect(
      groupLines(result.stdout).map((line) => / files \d+, tests \d+ \(plan \d+\)/.exec(line)?.[0]),
    ).toEqual([' files 1, tests 6 (plan 6)', ' files 2, tests 5 (plan 5)']);
    expect(report().numTotalTests).toBe(11);
    expect(
      report()
        .testResults.map((suite) => suite.name.slice(work.length + 1))
        .sort(),
    ).toEqual(['tests/test_a.py', 'tests/test_b.py', 'tests/test_c.py']);
    const workers = new Set(
      readFileSync(join(work, 'workers.log'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => line.split(' ')[0]),
    );
    expect([...workers].sort()).toEqual(['gw0', 'gw1']);
  }, 120_000);

  it.each([
    [{}, ['-n', '8'], '-n'],
    [{}, ['--numprocesses=8'], '--numprocesses=8'],
    [{ PYTEST_ADDOPTS: '-n 8' }, [], 'PYTEST_ADDOPTS has flags'],
  ])(
    'a worker flag in the command or PYTEST_ADDOPTS: refused before starting (%j %j)',
    (extra, args, message) => {
      write('tests/test_a.py', 'def test_a():\n    pass\n');
      const result = runner(extra as Record<string, string>, args);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(message);
      expect(existsSync(join(work, 'r.json'))).toBe(false);
    },
    60_000,
  );

  it('a failed test: code 1; a skipped one is visible to the skip check', () => {
    write(
      'tests/test_a.py',
      'import pytest\n\ndef test_ok():\n    pass\n\n@pytest.mark.skip(reason="later")\ndef test_later():\n    pass\n',
    );
    expect(runner().status).toBe(0);
    const check = spawnSync(process.execPath, [ASSERT, join(work, 'r.json')], { encoding: 'utf8' });
    expect(check.status).toBe(1);
    expect(check.stderr).toContain('skipped tests: 1');
    write('tests/test_a.py', 'def test_bad():\n    assert 0\n');
    expect(runner().status).toBe(1);
    expect(report().success).toBe(false);
  }, 60_000);

  it('no tests: refused as "the selection is empty", not a green run', () => {
    write('tests/test_a.py', '# no tests\n');
    const result = runner();
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('is empty');
  }, 60_000);

  it('SIGTERM to the runner takes down pytest behind a shell wrapper without exec and its xdist workers', async () => {
    write('tests/test_a.py', recording('a', 2, 30));
    // pytest itself shuts down its workers on SIGTERM; behind a wrapper (`./scripts/test.sh`)
    // the signal reaches it only if the runner sends it to the whole process group.
    write('run.sh', `#!/bin/sh\n"${PYTEST}" "$@"\ncode=$?\nexit $code\n`);
    const child = spawn(
      process.execPath,
      [RUNNER, '--out', join(work, 'r.json'), '--', '/bin/sh', join(work, 'run.sh')],
      {
        cwd: work,
        env: env({ JEST_GROUP_KILL_GRACE_S: '2' }),
        stdio: ['ignore', 'ignore', 'pipe'],
      },
    );
    const exited = new Promise<number | null>((resolve) => child.once('close', resolve));
    const pids = (): number[] =>
      existsSync(join(work, 'workers.log'))
        ? readFileSync(join(work, 'workers.log'), 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => Number(line.split(' ')[1]))
        : [];
    try {
      for (let attempt = 0; attempt < 400 && pids().length < 2; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(pids()).toHaveLength(2);
      child.kill('SIGTERM');
      expect(await exited).toBe(143);
      for (const pid of pids()) {
        expect({ pid, gone: await RunnerSandbox.gone(pid) }).toEqual({ pid, gone: true });
      }
      // The tests (30 s each) were taken down instead of finishing: a taken-down pytest does not write "done".
      expect(existsSync(join(work, 'done.log'))).toBe(false);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      for (const pid of pids()) {
        RunnerSandbox.killQuietly(pid);
      }
    }
  }, 120_000);
});
