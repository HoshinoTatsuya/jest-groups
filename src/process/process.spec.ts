import { spawn, type spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';

import { RunnerSandbox } from '../testing/runner-sandbox';
import type { RunTool } from '../types/run-tool.type';
import { buildSpawnCommand } from './build-spawn-command';
import { isProcessGroupAlive } from './is-process-group-alive';
import { needsShell } from './needs-shell';
import { quoteCmdArgument } from './quote-cmd-argument';
import { readGroupRss } from './read-group-rss';
import { runWatchdog } from './run-watchdog';
import { signalGroupQuietly } from './signal-group-quietly';
import { signalProcessGroup } from './signal-process-group';

/**
 * Windows is checked by the output strings: there is no real cmd.exe on the development
 * machine. The expected strings are the parsing rules of cmd.exe and of the argv of MSVC
 * programs (the same as in a widely used spawn port for Windows).
 */
describe('quoteCmdArgument', () => {
  it.each([
    ['plain', '^"plain^"'],
    ['C:\\Users\\Zoë Müller\\a.spec.ts', '^"C:\\Users\\Zoë^ Müller\\a.spec.ts^"'],
    // %VAR% and !VAR! would be expanded by cmd.exe inside quotes too.
    ['%PATH%', '^"^%PATH^%^"'],
    ['!x!', '^"^!x^!^"'],
    ['a&b|c', '^"a^&b^|c^"'],
    // A quote inside: the backslashes before it are doubled, the quote itself becomes \".
    ['say "hi"', '^"say^ \\^"hi\\^"^"'],
    // Trailing backslashes are doubled: otherwise they would escape the closing quote.
    ['dir\\', '^"dir\\\\^"'],
  ])('%s → %s', (arg, quoted) => {
    expect(quoteCmdArgument(arg, false)).toBe(quoted);
  });

  it('for a .cmd wrapper (a second parse through %*): double escaping', () => {
    expect(quoteCmdArgument('%X%', true)).toBe('^^^"^^^%X^^^%^^^"');
  });
});

describe('buildSpawnCommand', () => {
  it('outside Windows and for .exe: as is', () => {
    expect(buildSpawnCommand('jest', ['--a'], 'linux')).toEqual({
      command: 'jest',
      args: ['--a'],
      verbatim: false,
    });
    expect(buildSpawnCommand('node.exe', ['x'], 'win32')).toEqual({
      command: 'node.exe',
      args: ['x'],
      verbatim: false,
    });
  });

  it('a .cmd from node_modules/.bin: cmd.exe /d /s /c "<string>" with double escaping', () => {
    expect(buildSpawnCommand('node_modules\\.bin\\jest.cmd', ['%A%'], 'win32', 'C:\\cmd.exe')).toEqual({
      command: 'C:\\cmd.exe',
      args: ['/d', '/s', '/c', '"node_modules\\.bin\\jest.cmd ^^^"^^^%A^^^%^^^""'],
      verbatim: true,
    });
  });

  it('another .bat: single escaping', () => {
    expect(buildSpawnCommand('run.bat', ['%A%'], 'win32', 'cmd.exe').args[3]).toBe('"run.bat ^"^%A^%^""');
  });

  it('needsShell: only .cmd/.bat on win32', () => {
    expect([
      needsShell('a.CMD', 'win32'),
      needsShell('a.bat', 'win32'),
      needsShell('a.cmd', 'linux'),
    ]).toEqual([true, true, false]);
  });
});

describe('signalProcessGroup', () => {
  it('Windows: the process tree through taskkill /T /F', () => {
    const calls: unknown[][] = [];
    const fake = ((...args: unknown[]) => {
      calls.push(args.slice(0, 2));
      return { status: 0 };
    }) as unknown as typeof spawnSync;
    signalProcessGroup(4242, 'SIGTERM', 'win32', fake);
    expect(calls).toEqual([['taskkill', ['/PID', '4242', '/T', '/F']]]);
  });

  it('POSIX: to the group (a negative pid); no group is not an error', () => {
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('no'), { code: 'ESRCH' });
    });
    expect(() => signalProcessGroup(4242, 'SIGTERM', 'linux')).not.toThrow();
    expect(kill).toHaveBeenCalledWith(-4242, 'SIGTERM');
  });

  it('POSIX: a failure other than "no process" is rethrown', () => {
    jest.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('not allowed'), { code: 'EPERM' });
    });
    expect(() => signalProcessGroup(4242, 'SIGTERM', 'darwin')).toThrow('not allowed');
  });

  it('cleanup: EPERM (macOS: only zombies in the group) does not break the cleanup; other errors are rethrown', () => {
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('not allowed'), { code: 'EPERM' });
    });
    expect(() => signalGroupQuietly(4242, 'SIGKILL')).not.toThrow();
    expect(kill).toHaveBeenCalledWith(-4242, 'SIGKILL');
    kill.mockImplementation(() => {
      throw Object.assign(new Error('broken'), { code: 'EINVAL' });
    });
    expect(() => signalGroupQuietly(4242, 'SIGKILL')).toThrow('broken');
    expect(() => signalGroupQuietly(-1, 'SIGKILL')).toThrow(RangeError);
  });

  // On 16.11.2026 the sentinel `pid ?? -1` under a mutant became `kill(-1, 'SIGTERM')`:
  // a signal to all user processes. `process.kill` and `taskkill` are replaced
  // here, there is no real signal in any outcome.
  it.each([
    ['1 (group -1 = all processes)', 1],
    ['-1', -1],
    ['0 (its own group)', 0],
    ['not a number', Number.NaN],
    ['fractional', 4242.5],
  ])('pid %s: refused without a signal both on POSIX and on Windows', (_name, pid) => {
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => true);
    const calls: unknown[][] = [];
    const fake = ((...args: unknown[]) => {
      calls.push(args);
      return { status: 0 };
    }) as unknown as typeof spawnSync;
    expect(() => signalProcessGroup(pid, 'SIGTERM', 'linux')).toThrow(RangeError);
    expect(() => signalProcessGroup(pid, 'SIGTERM', 'win32', fake)).toThrow(RangeError);
    expect(() => isProcessGroupAlive(pid)).toThrow(RangeError);
    expect(() => RunnerSandbox.alive(pid)).toThrow(RangeError);
    RunnerSandbox.killQuietly(pid);
    expect({ kill: kill.mock.calls, taskkill: calls }).toEqual({ kill: [], taskkill: [] });
  });

  it('a real pid passes the protection: to the group with a minus, to the cleanup as is', () => {
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => true);
    signalProcessGroup(2, 'SIGTERM', 'linux');
    expect(isProcessGroupAlive(4242)).toBe(true);
    RunnerSandbox.killQuietly(4243);
    expect(kill.mock.calls).toEqual([
      [-2, 'SIGTERM'],
      [-4242, 0],
      [4243, 'SIGKILL'],
    ]);
  });
});

describe('readGroupRss', () => {
  const PS = ['  700   700  10240', '  700   701   2048', '  800   801 999999', ''].join('\n');
  const tool = (footprint: { status: number | null; stdout: string }): RunTool & { calls: string[][] } => {
    const calls: string[][] = [];
    const run = (command: string, args: string[]) => {
      calls.push([command, ...args]);
      return command === 'ps' ? { status: 0, stdout: PS } : footprint;
    };
    return Object.assign(run, { calls });
  };

  it('macOS: the footprint of the group processes, not RSS; a foreign group is not counted', () => {
    const run = tool({
      status: 0,
      stdout: [
        'node [700]: 64-bit    Footprint: 431589416 B (16384 bytes per page)',
        'node [701]: 64-bit    Footprint: 116770616 B (16384 bytes per page)',
      ].join('\n'),
    });
    expect(readGroupRss(700, 'darwin', run)).toBe(431_589_416 + 116_770_616);
    expect(run.calls[1]).toEqual(['footprint', '--noCategories', '-f', 'bytes', '-p', '700', '-p', '701']);
  });

  it('macOS: per process the larger of footprint and RSS; a process absent from the answer: its RSS', () => {
    // 700: the footprint is smaller than RSS (shared pages): RSS; 701 exited before footprint: RSS.
    const run = tool({ status: 0, stdout: 'node [700]: 64-bit    Footprint: 4096 B (16384 bytes per page)' });
    expect(readGroupRss(700, 'darwin', run)).toBe(10_240 * 1024 + 2048 * 1024);
  });

  it('macOS: footprint did not answer or is absent: RSS, not "nothing to measure with"', () => {
    expect(readGroupRss(700, 'darwin', tool({ status: null, stdout: '' }))).toBe(12_288 * 1024);
  });

  it('macOS: a pid in a process name does not replace a foreign one: the last [pid]: is taken and only from the group', () => {
    const run = tool({
      status: 0,
      stdout: 'evil [701]: 64-bit    Footprint: 9 B [801]: 64-bit    Footprint: 999999999999 B',
    });
    expect(readGroupRss(700, 'darwin', run)).toBe(12_288 * 1024);
  });

  it('FreeBSD/OpenBSD: RSS from ps, footprint is not called; ps failed: null', () => {
    const run = tool({ status: 0, stdout: '' });
    expect(readGroupRss(700, 'freebsd', run)).toBe(12_288 * 1024);
    expect(run.calls.map((call) => call[0])).toEqual(['ps']);
    expect(readGroupRss(700, 'openbsd', () => ({ status: 1, stdout: '' }))).toBeNull();
    expect(readGroupRss(700, 'win32', run)).toBeNull();
  });

  const posix = process.platform === 'win32' ? it.skip : it;
  posix(
    'a real group: 400 MB that are no longer touched are seen in full [skipped on Windows: no process groups]',
    async () => {
      // Measured on 28.11.2026 on macOS under memory shortage: after half a second such a process showed
      // 36 MB RSS with a footprint of 412 MB: the system compresses untouched pages. The mutation "the measure is RSS"
      // gives 41 MB here. On a free machine there is no compression, and the RSS measure passes this test too:
      // only the spec with a replaced footprint above always tells the measures apart.
      const child = spawn(
        process.execPath,
        [
          '-e',
          "const b = Buffer.alloc(400 * 2 ** 20, 1); console.log('ready'); setTimeout(() => b[0]++, 20000)",
        ],
        { detached: true, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      const pid = child.pid ?? 0;
      try {
        await new Promise<void>((resolve) => child.stdout?.once('data', () => resolve()));
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        expect(readGroupRss(pid)).toBeGreaterThan(380 * 2 ** 20);
      } finally {
        process.kill(-pid, 'SIGKILL');
      }
    },
    20_000,
  );
});

describe('runWatchdog', () => {
  /** A real process group: `sleep` at the head of its own group (detached). */
  const group = (): number => {
    const child = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' });
    child.unref();
    if (child.pid === undefined) {
      throw new Error('sleep did not start');
    }
    return child.pid;
  };
  const gone = async (pgid: number): Promise<boolean> => {
    for (let attempt = 0; attempt < 40 && isProcessGroupAlive(pgid); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return !isProcessGroupAlive(pgid);
  };

  it('the end of the runner channel: the watchdog takes down the registered groups and does not touch those taken down by the runner', async () => {
    const kept = group();
    const released = group();
    try {
      const input = new PassThrough();
      const done = runWatchdog(input, 20);
      input.write(`+ ${kept} 200\n+ ${released} 200\n- ${released}\n`);
      input.end();
      await done;
      expect(await gone(kept)).toBe(true);
      expect(isProcessGroupAlive(released)).toBe(true);
    } finally {
      for (const pgid of [kept, released]) {
        signalProcessGroup(pgid, 'SIGKILL');
      }
    }
  });

  it('lines with a pid that does not address one group (0, ±1, non-integers) are skipped: they do not reach kill()', async () => {
    const input = new PassThrough();
    const done = runWatchdog(input, 20);
    // Replaced: with broken protection the signal will not go to a real process of the machine.
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => true);
    input.write('+ 0 10\n+ 1 10\n+ -1 10\n+ -4242 10\n+ 1.5 10\n+ abc 10\n');
    input.end();
    await expect(done).resolves.toBeUndefined();
    // Not a single line became a signal: neither to a group nor to a single process.
    expect(kill).not.toHaveBeenCalled();
  });
});
