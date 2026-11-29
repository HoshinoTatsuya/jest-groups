import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ProcessResult, ProcessRunner } from '../types/process-runner.type';
import type { RunProcessOptions } from '../types/run-process-options.type';

/**
 * A fake jest IN THE spec PROCESS: the `ProcessRunner` port for `runGroups`:
 * it gives the selection, the config (`--showConfig`) and writes the group report by the given
 * test numbers. Every call is recorded (the arguments and the limits), so
 * WHAT the runner passed to the process is checked too.
 */
export class FakeToolRunner {
  public readonly calls: { args: readonly string[]; options: RunProcessOptions | undefined }[] = [];
  /** The number of tests per file (an absolute path). */
  public counts: Record<string, number> = {};
  public projects = 1;
  public threshold: unknown;
  /** The jest version in `--showConfig`; undefined means no field (a wrapper without a version). */
  public version: string | undefined;
  /** File → the exit code of the group it is in. */
  public failing = new Set<string>();
  /** The group process outcome by the group call number (from 1). */
  public outcomes = new Map<number, ProcessResult['outcome']>();
  /** File → how many times it appears in the report of its group (projects). */
  public copies: Record<string, number> = {};
  /** Files the group report adds beyond its own paths. */
  public extra: string[] = [];
  /** The group coverage: source file → statement counter. */
  public coverageOf: ((files: readonly string[]) => Record<string, unknown>) | null = null;
  public reportExtra: Record<string, unknown> = {};
  public leftovers = false;
  private groupCalls = 0;

  /** Forget the calls: the next group run is the first again (for `outcomes`). */
  public reset(): void {
    this.calls.length = 0;
    this.groupCalls = 0;
  }

  public groups(): string[][] {
    return this.calls
      .filter((call) => call.args.includes('--runTestsByPath'))
      .map((call) => [...call.args.slice(call.args.indexOf('--runTestsByPath') + 1)]);
  }

  public readonly run: ProcessRunner = async (_executable, args, _mode, options) => {
    this.calls.push({ args, options });
    if (args.includes('--listTests')) {
      return { status: 0, stdout: `noise\n${JSON.stringify(Object.keys(this.counts))}\n` };
    }
    if (args.includes('--showConfig')) {
      return {
        status: 0,
        stdout: JSON.stringify(
          {
            configs: Array.from({ length: this.projects }, () => ({})),
            globalConfig: { coverageThreshold: this.threshold },
            ...(this.version === undefined ? {} : { version: this.version }),
          },
          null,
          2,
        ),
      };
    }
    this.groupCalls++;
    const outcome = this.outcomes.get(this.groupCalls);
    if (outcome !== undefined) {
      return { status: null, stdout: '', outcome };
    }
    const report = args.find((arg) => arg.startsWith('--outputFile='))?.slice('--outputFile='.length) ?? '';
    const files = [...args.slice(args.indexOf('--runTestsByPath') + 1), ...this.extra];
    const suites = files.flatMap((file) =>
      Array.from({ length: this.copies[file] ?? 1 }, () => ({
        name: file,
        startTime: 1_000,
        endTime: 1_000 + 10 * (this.counts[file] ?? 1),
        assertionResults: Array.from({ length: this.counts[file] ?? 1 }, (_, index) => ({
          status: this.failing.has(file) && index === 0 ? 'failed' : 'passed',
          fullName: `t${index}`,
        })),
      })),
    );
    const failed = suites
      .flatMap((suite) => suite.assertionResults)
      .filter((test) => test.status === 'failed').length;
    writeFileSync(
      report,
      JSON.stringify({
        numTotalTests: suites.reduce((total, suite) => total + suite.assertionResults.length, 0),
        numFailedTests: failed,
        success: failed === 0,
        testResults: suites,
        ...this.reportExtra,
      }),
    );
    const coverageDir = args
      .find((arg) => arg.startsWith('--coverageDirectory='))
      ?.slice('--coverageDirectory='.length);
    if (coverageDir !== undefined && this.coverageOf !== null) {
      mkdirSync(coverageDir, { recursive: true });
      writeFileSync(join(coverageDir, 'coverage-final.json'), JSON.stringify(this.coverageOf(files)));
    }
    return {
      status: failed === 0 ? 0 : 1,
      stdout: '',
      outcome: 'exited',
      peakRssBytes: 300 * 2 ** 20,
      leftovers: this.leftovers,
    };
  };
}
