import { readBoundedInt } from '../read-bounded-int';
import { parseRunnerArgs } from './parse-runner-args';
import { readEnvOptions } from './read-env-options';

describe('parseRunnerArgs', () => {
  const parse = (argv: string[]) => parseRunnerArgs(argv, 'USAGE');

  it('all runner flags, values as a separate argument and through =', () => {
    expect(
      parse([
        '--out',
        'r.json',
        '--merge-coverage=cov/c.json',
        '--junit',
        'j.xml',
        '--changed-since',
        'main',
        '--shard=2/4',
        '--dry-run',
        '--collect-tests',
        '--',
        'jest',
        '--config',
        'x',
      ]),
    ).toEqual({
      out: 'r.json',
      mergeCoverageTo: 'cov/c.json',
      junitTo: 'j.xml',
      changedSince: 'main',
      shard: { index: 2, count: 4 },
      dryRun: true,
      failedOnly: false,
      collectTests: true,
      command: ['jest', '--config', 'x'],
    });
  });

  it('resuming: --from-group N or --failed-only, but not both', () => {
    expect(parse(['--out', 'r', '--from-group', '3', '--', 'jest']).fromGroup).toBe(3);
    expect(parse(['--out', 'r', '--failed-only', '--', 'jest']).failedOnly).toBe(true);
    expect(() => parse(['--out', 'r', '--from-group', '3', '--failed-only', '--', 'jest'])).toThrow(
      'one is required',
    );
  });

  it.each([
    [['--out', 'r', '--merge-coverge', 'x', '--', 'jest'], 'unknown runner flag "--merge-coverge"'],
    [['--out', 'r', '--dry-run=1', '--', 'jest'], 'unknown runner flag "--dry-run=1"'],
    [['--out', '--', 'jest'], '--out without a value'],
    [['--out', 'r', '--shard', '2', '--', 'jest'], 'the form <number>/<total> is required'],
    [['--out', 'r', '--from-group', 'x', '--', 'jest'], 'a group number is required'],
    [['--dry-run', '--', 'jest'], '--out <report.json> is not set'],
    [['--out', 'r', 'jest'], 'USAGE'],
    [['--out', 'r', '--'], 'USAGE'],
  ])('%j: refused', (argv, message) => {
    expect(() => parse(argv)).toThrow(message);
  });
});

describe('readBoundedInt and variable limits', () => {
  it('outside the limits and not an integer: refused with the name and the limits; empty gives the default', () => {
    expect(readBoundedInt('', 7, 'X', { min: 1, max: 9 })).toBe(7);
    expect(readBoundedInt('9', 7, 'X', { min: 1, max: 9 })).toBe(9);
    expect(() => readBoundedInt('10', 7, 'X', { min: 1, max: 9 })).toThrow('X must be from 1 to 9, got 10');
    expect(() => readBoundedInt('0', 7, 'X', { min: 1, max: 9 })).toThrow('X must be from 1 to 9, got 0');
    expect(() => readBoundedInt('2.5', 7, 'X', { min: 1, max: 9 })).toThrow('X must be an integer');
  });

  // The runner promise: the test or worker ceiling cannot be raised by a variable.
  it.each([
    ['JEST_GROUP_WORKERS', '3', 'from 1 to 2'],
    ['JEST_GROUP_MAX_TESTS', '301', 'from 1 to 300'],
    ['JEST_GROUP_TIMEOUT_S', String(4 * 3600 + 1), 'from 1 to 14400'],
    ['JEST_GROUP_KILL_GRACE_S', '0', 'from 1 to 120'],
    ['JEST_GROUP_MACHINE_WAIT_S', '3601', 'from 1 to 3600'],
    ['JEST_GROUP_MAX_LOAD_PERCENT', '5', 'from 10 to 1000'],
    ['JEST_GROUP_MAX_RSS_MB', '10', 'from 64 to'],
    ['JEST_GROUP_ARGV_BUDGET', String(256 * 1024 + 1), 'from 1 to 262144'],
    ['JEST_GROUPS_STRICT', '2', 'from 0 to 1'],
    ['JEST_GROUPS_STRICT', 'yes', 'an integer'],
  ])('%s=%s: refused (%s)', (name, value, message) => {
    expect(() => readEnvOptions({ [name]: value }, 'linux')).toThrow(`${name} must be ${message}`);
  });

  it('a memory ceiling above the physical memory: refused', () => {
    const machine = { bytes: 16 * 1024 ** 3, source: 'machine' } as const;
    expect(() => readEnvOptions({ JEST_GROUP_MAX_RSS_MB: '16385' }, 'linux', machine)).toThrow(
      'must be no more than the physical memory (16384 MB)',
    );
  });

  it('in a container with a cgroup limit the ceiling and the free memory threshold come from the limit, not from the host', () => {
    const MB = 1024 * 1024;
    // A 64 GB host, a 4 GB container: from the host the group ceiling would be 32 GB (OOM kills the container
    // earlier), the free memory threshold 6.4 GB (it never happens in the container, a wait until failure).
    const cgroup = { bytes: 4096 * MB, source: 'cgroup' } as const;
    const options = readEnvOptions({}, 'linux', cgroup);
    expect({ maxRssBytes: options.limits?.maxRssBytes, minFreeBytes: options.machine?.minFreeBytes }).toEqual(
      {
        maxRssBytes: 2048 * MB,
        minFreeBytes: 1024 * MB,
      },
    );
    expect(() => readEnvOptions({ JEST_GROUP_MAX_RSS_MB: '4097' }, 'linux', cgroup)).toThrow(
      'must be no more than the container memory limit (cgroup) (4096 MB), got 4097',
    );
    expect(readEnvOptions({ JEST_GROUP_MAX_RSS_MB: '4096' }, 'linux', cgroup).limits?.maxRssBytes).toBe(
      4096 * MB,
    );
  });

  it.each([
    [1024, 256],
    [512, 128],
    [8192, 1024],
  ])(
    'a %i MB container: a free memory threshold of %i MB is below the limit, reachable',
    (limitMb, freeMb) => {
      const MB = 1024 * 1024;
      const options = readEnvOptions({}, 'linux', { bytes: limitMb * MB, source: 'cgroup' });
      expect(options.machine?.minFreeBytes).toBe(freeMb * MB);
      // A machine without a limit: the old rule: no less than 1 GB.
      expect(
        readEnvOptions({}, 'linux', { bytes: limitMb * MB, source: 'machine' }).machine?.minFreeBytes,
      ).toBe(Math.max(1024, Math.floor(limitMb * 0.1)) * MB);
    },
  );

  it('the defaults are the promises of the runner and of the machine protection', () => {
    const options = readEnvOptions({}, 'linux');
    expect({
      maxTests: options.maxTests,
      workers: options.workers,
      timeoutMs: options.limits?.timeoutMs,
      killGraceMs: options.limits?.killGraceMs,
      maxDurationMs: options.limits?.maxDurationMs,
      maxLoadPercent: options.machine?.maxLoadPercent,
      maxWaitMs: options.machine?.maxWaitMs,
      argvBudgetBytes: options.argvBudgetBytes,
    }).toEqual({
      maxTests: 300,
      workers: 2,
      timeoutMs: 1_800_000,
      killGraceMs: 10_000,
      maxDurationMs: undefined,
      maxLoadPercent: 150,
      maxWaitMs: 600_000,
      argvBudgetBytes: 262_144,
    });
    expect(readEnvOptions({}, 'win32').argvBudgetBytes).toBe(7_000);
    expect(readEnvOptions({ JEST_GROUP_MAX_SECONDS: '90' }, 'linux').limits?.maxDurationMs).toBe(90_000);
  });

  it('the fact ceiling is strict by default; 0 means only a log line', () => {
    expect(
      [{}, { JEST_GROUPS_STRICT: '' }, { JEST_GROUPS_STRICT: '1' }, { JEST_GROUPS_STRICT: '0' }].map(
        (env) => readEnvOptions(env, 'linux').strictCeiling,
      ),
    ).toEqual([true, true, true, false]);
  });
});
