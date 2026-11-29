import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { RunnerSandbox } from '../testing/runner-sandbox';

/**
 * The runner promises that protect the machine: "≤2 workers", "≤300 tests per
 * group", "after a stop not a single process remains". Each one against
 * the built CLI and the fake jest, including behind a shell wrapper without exec
 * (`-- ./scripts/jest.sh`, `sh -c '…; …'`, package managers).
 */
const RUNNER = join(__dirname, '..', '..', 'dist', 'bin', 'jest-groups.js');
if (!existsSync(RUNNER)) {
  throw new Error(`no ${RUNNER}: run pnpm run build first`);
}

describe('runner flags in any spelling: refused before starting', () => {
  let box: RunnerSandbox;
  beforeEach(() => {
    box = new RunnerSandbox(RUNNER);
    box.setCounts({ 'a.spec.ts': 2 });
  });
  afterEach(() => box.dispose());

  // yargs, which parses the jest argv, expands kebab-case into camelCase, and
  // a group of short flags letter by letter: `-w4` is maxWorkers=4, `-bi` is
  // bail + runInBand. The old regex knew only camelCase and bare `-w`/`-i`.
  it.each([
    ['--max-workers=16', '--max-workers'],
    ['--max-workers', '--max-workers'],
    ['--run-in-band', '--run-in-band'],
    ['--watch-all', '--watch-all'],
    ['--output-file=r.json', '--output-file'],
    ['-w4', '-w4'],
    ['-w=4', '-w=4'],
    ['-bi', '-bi'],
  ])('%s: refused, not a single jest run', (flag, named) => {
    const result = box.invoke({ jestArgs: [flag] });
    expect({ status: result.status, calls: box.events() }).toEqual({ status: 2, calls: [] });
    expect(result.stderr).toContain(named);
  });

  it('control: flags with similar letters that the runner does not set pass', () => {
    // `-b` (bail) and `--watchman` are not runner flags: refusing them would be false.
    const result = box.invoke({ jestArgs: ['-b', '--watchman=false'] });
    expect(result.status).toBe(0);
    expect(box.groups()).toEqual([['a.spec.ts']]);
  });
});

describe('the test count cache: freshness per file, separately per command', () => {
  let box: RunnerSandbox;
  beforeEach(() => {
    box = new RunnerSandbox(RUNNER);
  });
  afterEach(() => box.dispose());

  /**
   * Previously freshness was measured by the mtime of the SHARED cache file. A narrow run (`test:db`,
   * an interrupted run) rewrote the cache later than a spec edit, and the grown file
   * was planned by the old number: the group went over the ceiling.
   */
  it('a spec grew, then a narrow run without it passed: the next full plan sees the growth', () => {
    box.setCounts({ 'a.spec.ts': 10, 'b.spec.ts': 10 });
    expect(box.invoke().status).toBe(0);
    // a.spec.ts grew to 290 tests (the text and the fact).
    box.writeSpec('a.spec.ts', 290);
    box.setCounts({ 'a.spec.ts': 290, 'b.spec.ts': 10 });
    // A narrow run: only b: it rewrites the cache, a is not executed.
    expect(box.invoke({ env: { FAKE_ONLY: box.abs('b.spec.ts') } }).status).toBe(0);
    const full = box.invoke();

    expect(full.status).toBe(0);
    // By the old number a (10) + b (10) would go in one group: 300 tests with a plan of 285.
    expect(box.groups()).toEqual([['a.spec.ts'], ['b.spec.ts']]);
  });

  it('every selection command has its own cache: the facts of one do not plan another', () => {
    // Texts of 200 tests: without history an estimate of 250 spreads the files over groups.
    box.writeSpec('a.spec.ts', 200);
    box.writeSpec('b.spec.ts', 200);
    box.setCounts({ 'a.spec.ts': 10, 'b.spec.ts': 10 });
    // Command A (`jest`) knows 10 tests per file.
    expect(box.invoke().status).toBe(0);
    // Command B (`jest --config=db`) reports 20 times more on the same files.
    const other = box.invoke({ jestArgs: ['--config=db'] });

    expect(other.status).toBe(0);
    // A shared cache would give B the facts of A (10 + 10) and one group of 400 tests.
    expect(box.groups()).toEqual([['a.spec.ts'], ['b.spec.ts']]);
    expect(other.stdout).not.toContain('more than 300 tests came out');
  });
});

describe('a signal to the runner takes down the WHOLE jest process group', () => {
  let box: RunnerSandbox;
  beforeEach(() => {
    box = new RunnerSandbox(RUNNER);
  });
  afterEach(() => box.dispose());

  const pidOf = (event: string): number => {
    const entry = box.events().find((item) => item.event === event);
    if (entry?.pid === undefined) {
      throw new Error(`no pid for "${event}": ${JSON.stringify(box.events())}`);
    }
    return entry.pid;
  };

  it('jest behind a shell wrapper without exec gets SIGTERM; after the runner exits it is gone', async () => {
    box.setCounts({ 'a.spec.ts': 2 });
    const run = box.start({ wrapped: true, env: { FAKE_HANG: box.abs('a.spec.ts') } });
    await box.waitFor('hanging');
    const jest = pidOf('hanging');
    run.child.kill('SIGTERM');

    expect(await run.exited).toBe(143);
    // Previously only the wrapper got the signal: jest played on as an orphan.
    expect(box.events().map((entry) => entry.event)).toEqual(['start', 'hanging', 'term']);
    expect(await RunnerSandbox.gone(jest)).toBe(true);
  }, 30_000);

  it('a jest deaf to SIGTERM is taken down by SIGKILL after the wait ceiling', async () => {
    box.setCounts({ 'a.spec.ts': 2 });
    const run = box.start({
      wrapped: true,
      env: { FAKE_HANG: box.abs('a.spec.ts'), FAKE_IGNORE_TERM: '1', JEST_GROUP_KILL_GRACE_S: '1' },
    });
    await box.waitFor('hanging');
    const jest = pidOf('hanging');
    run.child.kill('SIGTERM');

    expect(await run.exited).toBe(143);
    expect(await RunnerSandbox.gone(jest)).toBe(true);
    // It did not live to its timer: taken down, not exited by itself.
    expect(box.events().map((entry) => entry.event)).not.toContain('self-exit');
  }, 30_000);

  it('the --listTests selection behind a wrapper: the runner does not wait for a pipe held by an orphan', async () => {
    box.setCounts({ 'a.spec.ts': 2 });
    const run = box.start({
      wrapped: true,
      env: { FAKE_LIST_HANG: '1', FAKE_IGNORE_TERM: '1', JEST_GROUP_KILL_GRACE_S: '1' },
    });
    await box.waitFor('hanging');
    const jest = pidOf('hanging');
    run.child.kill('SIGTERM');

    expect(await run.exited).toBe(143);
    expect(run.stderr()).toContain('during the selection');
    expect(await RunnerSandbox.gone(jest)).toBe(true);
    // Previously the runner waited for the pipe 'close' until the orphan exited by its timer.
    expect(box.events().map((entry) => entry.event)).not.toContain('self-exit');
  }, 40_000);

  it('the selection: a process that escaped the group and holds the pipe is not waited for by the runner', async () => {
    box.setCounts({ 'a.spec.ts': 2 });
    const run = box.start({
      env: { FAKE_LIST_HANG: '1', FAKE_LIST_ESCAPE: '1', JEST_GROUP_KILL_GRACE_S: '1' },
    });
    await box.waitFor('hanging');
    const escaped = box.events().find((entry) => entry.event === 'escaped')?.pid ?? 0;
    run.child.kill('SIGTERM');

    expect(await run.exited).toBe(143);
    // The escaped one is still alive (the runner cannot take it down: it is outside the group), and the runner has already exited.
    expect(RunnerSandbox.alive(escaped)).toBe(true);
  }, 40_000);
});

describe('group ceilings and machine protection on real processes', () => {
  let box: RunnerSandbox;
  beforeEach(() => {
    box = new RunnerSandbox(RUNNER);
    box.setCounts({ 'a.spec.ts': 2 });
  });
  afterEach(() => box.dispose());

  it('a hanging group is taken down by the time ceiling: code 2, jest behind a wrapper is taken down', async () => {
    const run = box.start({
      wrapped: true,
      env: { FAKE_HANG: box.abs('a.spec.ts'), JEST_GROUP_TIMEOUT_S: '1', JEST_GROUP_KILL_GRACE_S: '1' },
    });
    await box.waitFor('hanging');
    const jest = box.events().find((entry) => entry.event === 'hanging')?.pid ?? 0;

    expect(await run.exited).toBe(2);
    expect(run.stderr()).toContain('group 1: taken down by the time ceiling 1 s (JEST_GROUP_TIMEOUT_S)');
    expect(box.events().map((entry) => entry.event)).toEqual(['start', 'hanging', 'term']);
    expect(await RunnerSandbox.gone(jest)).toBe(true);
  }, 30_000);

  it('a group above the memory ceiling is taken down: code 2, the reason is named', async () => {
    const run = box.start({ env: { FAKE_ALLOC_MB: '400', JEST_GROUP_MAX_RSS_MB: '200' } });
    await box.waitFor('allocated');
    const jest = box.events().find((entry) => entry.event === 'allocated')?.pid ?? 0;

    expect(await run.exited).toBe(2);
    expect(run.stderr()).toContain(
      'group 1: taken down by the memory ceiling 200 MB (JEST_GROUP_MAX_RSS_MB)',
    );
    expect(await RunnerSandbox.gone(jest)).toBe(true);
    expect(box.events().map((entry) => entry.event)).not.toContain('self-exit');
  }, 30_000);

  it('the memory ceiling also sees untouched pages (macOS compresses them, RSS drops)', async () => {
    // Measured on 28.11.2026 on macOS under memory shortage: 400 MB no longer touched gave 36 MB RSS after
    // half a second, and a ceiling by RSS let such a group through. An end-to-end check that the
    // runner takes it down by footprint; it can tell the measures apart only under memory shortage (the first
    // poll after a second sometimes comes before the compression), the readGroupRss spec always tells them apart.
    const run = box.start({
      env: { FAKE_ALLOC_MB: '400', FAKE_ALLOC_COLD: '1', JEST_GROUP_MAX_RSS_MB: '200' },
    });
    await box.waitFor('allocated');
    const jest = box.events().find((entry) => entry.event === 'allocated')?.pid ?? 0;

    expect(await run.exited).toBe(2);
    expect(run.stderr()).toContain(
      'group 1: taken down by the memory ceiling 200 MB (JEST_GROUP_MAX_RSS_MB)',
    );
    expect(await RunnerSandbox.gone(jest)).toBe(true);
    expect(box.events().map((entry) => entry.event)).not.toContain('self-exit');
  }, 30_000);

  it('a process left by a test is taken down after the group and named in the log', async () => {
    const result = box.invoke({ env: { FAKE_LEAK: '1' } });
    const leaked = box.events().find((entry) => entry.event === 'leak')?.pid ?? 0;

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('after group 1 processes were left in its process group: taken down');
    expect(leaked).toBeGreaterThan(0);
    expect(await RunnerSandbox.gone(leaked)).toBe(true);
  }, 30_000);

  it('the machine is not normal for longer than the wait ceiling: not a single group, a refusal with a reason', () => {
    // 1 TB of free memory does not happen: normality will not come.
    const result = box.invoke({
      env: { JEST_GROUP_MIN_FREE_MB: String(1024 * 1024), JEST_GROUP_MACHINE_WAIT_S: '1' },
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('the machine did not become normal within 1 s (free memory');
    expect(box.groups()).toEqual([]);
  }, 30_000);

  it('SIGHUP (a closed terminal): the same stop, code 129', async () => {
    const run = box.start({ wrapped: true, env: { FAKE_HANG: box.abs('a.spec.ts') } });
    await box.waitFor('hanging');
    const jest = box.events().find((entry) => entry.event === 'hanging')?.pid ?? 0;
    run.child.kill('SIGHUP');
    expect(await run.exited).toBe(129);
    expect(await RunnerSandbox.gone(jest)).toBe(true);
  }, 30_000);

  it('a second signal sends SIGKILL to the group at once, without waiting for the wait ceiling', async () => {
    const run = box.start({
      wrapped: true,
      env: { FAKE_HANG: box.abs('a.spec.ts'), FAKE_IGNORE_TERM: '1', JEST_GROUP_KILL_GRACE_S: '60' },
    });
    await box.waitFor('hanging');
    const jest = box.events().find((entry) => entry.event === 'hanging')?.pid ?? 0;
    run.child.kill('SIGTERM');
    await box.waitFor('term');
    run.child.kill('SIGTERM');
    expect(await run.exited).toBe(143);
    expect(await RunnerSandbox.gone(jest)).toBe(true);
    expect(box.events().map((entry) => entry.event)).not.toContain('self-exit');
  }, 30_000);

  it('the runner was killed by SIGKILL (it cannot be caught): the jest group behind a wrapper is taken down by the watchdog', async () => {
    const run = box.start({
      wrapped: true,
      env: { FAKE_HANG: box.abs('a.spec.ts'), FAKE_IGNORE_TERM: '1', JEST_GROUP_KILL_GRACE_S: '1' },
    });
    await box.waitFor('hanging');
    const jest = box.events().find((entry) => entry.event === 'hanging')?.pid ?? 0;
    run.child.kill('SIGKILL');
    await run.exited;
    // Jest is deaf to SIGTERM: the watchdog must get to SIGKILL after the wait ceiling (1 s).
    expect(await RunnerSandbox.gone(jest, 100)).toBe(true);
    expect(box.events().map((entry) => entry.event)).not.toContain('self-exit');
  }, 30_000);

  it.each([
    [['--merge-coverge', 'x'], 'unknown runner flag "--merge-coverge"'],
    [['--shard', '3/2'], '--shard 3/2'],
  ])('runner flags %j: refused before starting', (flags, message) => {
    const result = box.invoke({ flags });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(message);
    expect(box.events()).toEqual([]);
  });

  it.each([
    ['JEST_GROUP_WORKERS', '4'],
    ['JEST_GROUP_MAX_TESTS', '1000'],
  ])('%s=%s above the runner promise: refused, not a single run', (name, value) => {
    const result = box.invoke({ env: { [name]: value } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(`${name} must be from 1 to`);
    expect(box.events()).toEqual([]);
  });
});
