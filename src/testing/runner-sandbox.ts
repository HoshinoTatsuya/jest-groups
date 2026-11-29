import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assertSignalablePid } from '../process/assert-signalable-pid';
import { isSignalablePid } from '../process/is-signalable-pid';
import { FAKE_JEST } from './fake-jest.source';

/**
 * A project directory for the end-to-end runner specs: the built CLI against a fake
 * jest. The state (the cache, spec files, test numbers) lives between calls: this way
 * what a SEQUENCE of runs does is checked (a narrow run between
 * two full ones, a second selection command).
 *
 * The fake jest is called directly (`node fake-jest.cjs`) or through a
 * shell wrapper WITHOUT exec (`sh jest.sh`): the wrapper stays the parent of jest, and
 * a signal sent only to it does not reach jest.
 */
export class RunnerSandbox {
  public readonly work = realpathSync(mkdtempSync(join(tmpdir(), 'jest-groups-sandbox-')));
  private readonly started: ChildProcess[] = [];

  public constructor(private readonly runner: string) {
    writeFileSync(join(this.work, 'fake-jest.cjs'), FAKE_JEST);
    // Two commands in a row: the shell does not replace itself with the last one (the exec optimization
    // of `sh -c 'one command'`) and stays an intermediate process.
    writeFileSync(
      join(this.work, 'jest.sh'),
      `#!/bin/sh\n"${process.execPath}" "$(dirname "$0")/fake-jest.cjs" "$@"\ncode=$?\nexit $code\n`,
    );
    chmodSync(join(this.work, 'jest.sh'), 0o755);
    writeFileSync(join(this.work, 'calls.log'), '');
    this.setCounts({});
  }

  /** The test numbers the fake jest will report; files are created if they do not exist. */
  public setCounts(counts: Record<string, number>): void {
    for (const file of Object.keys(counts)) {
      if (!existsSync(join(this.work, file))) {
        writeFileSync(join(this.work, file), '');
      }
    }
    writeFileSync(
      join(this.work, 'counts.json'),
      JSON.stringify(Object.fromEntries(Object.entries(counts).map(([file, n]) => [this.abs(file), n]))),
    );
  }

  /** The spec file text: the runner estimates the number of tests of a file without history by it. */
  public writeSpec(file: string, tests: number): void {
    writeFileSync(
      join(this.work, file),
      `${Array.from({ length: tests }, (_, i) => `it('t${i}', () => undefined);`).join('\n')}\n`,
    );
  }

  public abs(file: string): string {
    return join(this.work, file);
  }

  /** The selection command: the fake jest directly or behind a shell wrapper without exec. */
  public command(wrapped = false): string[] {
    return wrapped ? ['/bin/sh', this.abs('jest.sh')] : [process.execPath, 'fake-jest.cjs'];
  }

  public env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    return {
      ...process.env,
      FAKE_COUNTS: this.abs('counts.json'),
      FAKE_LOG: this.abs('calls.log'),
      JEST_GROUP_MAX_TESTS: '',
      JEST_GROUP_WORKERS: '',
      JEST_GROUPS_KEEP_GOING: '',
      JEST_GROUPS_STRICT: '',
      JEST_GROUP_ARGV_BUDGET: '',
      FAKE_TWICE: '',
      FAKE_HANG: '',
      FAKE_REPORT: '',
      FAKE_ONLY: '',
      FAKE_LIST_HANG: '',
      FAKE_IGNORE_TERM: '',
      FAKE_ALLOC_MB: '',
      FAKE_ALLOC_COLD: '',
      FAKE_LEAK: '',
      FAKE_LIST_ESCAPE: '',
      // The specs do not depend on how busy the machine is: normality is checked by a separate spec.
      JEST_GROUP_MIN_FREE_MB: '0',
      JEST_GROUP_MAX_LOAD_PERCENT: '1000',
      ...extra,
    };
  }

  /** A synchronous runner run: `[runner flags] -- <command> [jest arguments]`. */
  public invoke(
    options: { flags?: string[]; jestArgs?: string[]; env?: Record<string, string>; wrapped?: boolean } = {},
  ): { status: number | null; stdout: string; stderr: string } {
    writeFileSync(this.abs('calls.log'), '');
    const result = spawnSync(
      process.execPath,
      [
        this.runner,
        '--out',
        this.abs('merged.json'),
        ...(options.flags ?? []),
        '--',
        ...this.command(options.wrapped),
        ...(options.jestArgs ?? []),
      ],
      { cwd: this.work, encoding: 'utf8', env: this.env(options.env) },
    );
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  }

  /** An asynchronous start, for signals: the process is taken down in `dispose` if the spec failed earlier. */
  public start(options: { flags?: string[]; env?: Record<string, string>; wrapped?: boolean } = {}): {
    child: ChildProcess;
    exited: Promise<number | null>;
    stderr: () => string;
  } {
    writeFileSync(this.abs('calls.log'), '');
    const child = spawn(
      process.execPath,
      [
        this.runner,
        '--out',
        this.abs('merged.json'),
        ...(options.flags ?? []),
        '--',
        ...this.command(options.wrapped),
      ],
      { cwd: this.work, env: this.env(options.env), stdio: ['ignore', 'pipe', 'pipe'] },
    );
    this.started.push(child);
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.stdout?.resume();
    const exited = new Promise<number | null>((resolve) => child.once('close', resolve));
    return { child, exited, stderr: () => stderr };
  }

  /** The fake jest call log. */
  public events(): { event: string; files?: string[]; workers?: string; pid?: number; argv?: number }[] {
    return readFileSync(this.abs('calls.log'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; pid?: number });
  }

  /** The groups started by the last run: paths relative to the project. */
  public groups(): string[][] {
    return this.events()
      .filter((entry) => entry.event === 'start')
      .map((entry) => (entry.files ?? []).map((file) => file.slice(this.work.length + 1)));
  }

  /** Wait for an event in the fake jest log (by the number of attempts, not by the clock). */
  public async waitFor(event: string, attempts = 200): Promise<void> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (this.events().some((entry) => entry.event === event)) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`the fake jest did not get to "${event}": ${JSON.stringify(this.events())}`);
  }

  /**
   * Whether a process is alive: `kill(pid, 0)` sends no signal, it only checks. pid 0/±1 is
   * refused, not "no": `gone(pid ?? 0)` would otherwise be green without a process.
   */
  public static alive(pid: number): boolean {
    assertSignalablePid(pid);
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  /** Wait for the process to end (a taken-down process hangs as a zombie for a moment until init reaps it). */
  public static async gone(pid: number, attempts = 40): Promise<boolean> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (!RunnerSandbox.alive(pid)) {
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return false;
  }

  /**
   * Finish off a process from the log during cleanup. If the pid does not address one process (absent,
   * 0, ±1), no signal is sent at all: the cleanup must not become `kill(-1)`.
   */
  public static killQuietly(pid: number | undefined): void {
    if (pid === undefined || !isSignalablePid(pid)) {
      return;
    }
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already exited
    }
  }

  public cacheFiles(): string[] {
    const dir = join(this.work, 'node_modules', '.cache', 'jest-test-groups');
    return existsSync(dir) ? readdirSync(dir).sort() : [];
  }

  /** Clean up everything: the running runner and every process that registered in the log. */
  public dispose(): void {
    for (const child of this.started) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
    }
    for (const { pid } of existsSync(this.abs('calls.log')) ? this.events() : []) {
      RunnerSandbox.killQuietly(pid);
    }
    rmSync(this.work, { recursive: true, force: true });
  }
}
