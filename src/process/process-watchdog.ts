import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The watchdog of the runner process groups: a separate process in its own session (`watchdog-main`) that
 * takes down the started groups if the runner disappeared without taking them down: killed by SIGKILL (it cannot be caught,
 * and the runner exit handler does not fire). Previously this was a documented limitation: a jest group
 * of a runner killed by SIGKILL played on with its workers.
 *
 * The link is a pipe into the watchdog stdin: a line for every started and taken-down group, the end of the pipe
 * means "the runner is gone". Neither the watchdog nor the pipe keeps the runner alive (`unref`). The watchdog is started
 * lazily, on the first group, one per runner process. Without a built `watchdog-main.js` next to it
 * (sources under ts-jest) or on Windows (there are no POSIX groups, the tree is taken down by `taskkill`) there is no
 * watchdog, the rest works as before.
 */
export class ProcessWatchdog {
  private child: ChildProcess | null | undefined;

  public constructor(
    private readonly main: string = join(__dirname, 'watchdog-main.js'),
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  /** The group `pgid` started; taking it down means SIGTERM, then SIGKILL after `graceMs`. */
  public watch(pgid: number, graceMs: number): void {
    this.send(`+ ${pgid} ${graceMs}\n`);
  }

  /** The group `pgid` was taken down by the runner: the watchdog must not touch it any more. */
  public unwatch(pgid: number): void {
    if (this.child) {
      this.send(`- ${pgid}\n`);
    }
  }

  private send(line: string): void {
    const child = this.start();
    if (child?.stdin && !child.stdin.destroyed) {
      child.stdin.write(line);
    }
  }

  private start(): ChildProcess | null {
    if (this.child !== undefined) {
      return this.child;
    }
    if (this.platform === 'win32' || !existsSync(this.main)) {
      this.child = null;
      return null;
    }
    const child = spawn(process.execPath, [this.main], {
      stdio: ['pipe', 'ignore', 'ignore'],
      detached: true,
    });
    child.on('error', () => {
      this.child = null;
    });
    child.stdin?.on('error', () => undefined);
    child.unref();
    (child.stdin as unknown as { unref?: () => void } | null)?.unref?.();
    this.child = child;
    return child;
  }
}
