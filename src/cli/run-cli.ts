import { EXIT_CODE } from '../constants/exit-code.constant';
import { JestGroupsError } from '../jest-groups.error';
import { LIVE_PROCESS_GROUPS } from '../process/live-process-groups';
import { signalGroupQuietly } from '../process/signal-group-quietly';
import { spawnProcess } from '../process/spawn-process';
import { runGroups } from '../run-groups';
import type { ToolName } from '../types/tool-name.type';
import { valueText } from '../value-text';
import { loadProjectTypescript } from './load-project-typescript';
import { parseRunnerArgs } from './parse-runner-args';
import { planOnly } from './plan-only';
import { readEnvOptions } from './read-env-options';

/**
 * The group runner CLI for the tool `tool`. The SIGINT/SIGTERM/SIGHUP signals mean
 * a stop: the current group is taken down ENTIRELY (its own process group: jest behind
 * a wrapper without exec used to play on as an orphan), the next ones do not start, the cache
 * is saved, the code is 128 + the signal. A second signal sends SIGKILL to the group at once. SIGHUP
 * is needed separately: a closed terminal sends it to the shell, and the jest group is not its
 * job and would not get it by itself.
 *
 * The exit code goes through process.exitCode, not process.exit(): writing to a pipe on
 * macOS and Windows is asynchronous, and an immediate exit would truncate a plan larger than 64 KB,
 * which the gate reads (`--plan-only`), and the tail of the log.
 */
export const runCli = (tool: ToolName, argv: readonly string[]): void => {
  const usage =
    `usage: ${tool}-groups --out <report.json> [--dry-run] [--merge-coverage <coverage-final.json>] ` +
    '[--junit <report.xml>] [--changed-since <ref>] [--shard <i>/<n>] [--from-group <N> | --failed-only] ' +
    '[--collect-tests] ' +
    `-- <${tool} command>`;
  const controller = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(name, () => {
      if (!controller.signal.aborted) {
        console.error(
          `[${tool} groups] ${name}: taking down the current group, the next ones will not start`,
        );
        controller.abort(name);
        return;
      }
      for (const pid of LIVE_PROCESS_GROUPS) {
        signalGroupQuietly(pid, 'SIGKILL');
      }
    });
  }
  // A runner exit for any reason leaves no groups running.
  process.on('exit', () => {
    for (const pid of LIVE_PROCESS_GROUPS) {
      signalGroupQuietly(pid, 'SIGKILL');
    }
  });
  const main = async (): Promise<void> => {
    if (argv[0] === '--plan-only') {
      const planPath = argv[1];
      if (planPath === undefined) {
        throw new JestGroupsError('--plan-only <plan.json>');
      }
      planOnly(planPath);
      return;
    }
    const args = parseRunnerArgs(argv, usage);
    const cwd = process.cwd();
    const project = loadProjectTypescript(cwd);
    if (project.note !== null) {
      console.log(`[${tool} groups] ${project.note}`);
    }
    await runGroups({
      ...readEnvOptions(process.env),
      tool,
      command: args.command,
      out: args.out,
      cwd,
      dryRun: args.dryRun,
      run: spawnProcess,
      log: (line) => console.log(line),
      typescript: project.typescript,
      signal: controller.signal,
      ...(args.mergeCoverageTo === undefined ? {} : { mergeCoverageTo: args.mergeCoverageTo }),
      ...(args.junitTo === undefined ? {} : { junitTo: args.junitTo }),
      ...(args.changedSince === undefined ? {} : { changedSince: args.changedSince }),
      ...(args.shard === undefined ? {} : { shard: args.shard }),
      ...(args.collectTests ? { collectTests: true } : {}),
      ...(args.fromGroup === undefined && !args.failedOnly
        ? {}
        : { resume: args.fromGroup === undefined ? { failedOnly: true } : { fromGroup: args.fromGroup } }),
    });
  };
  main().then(
    () => {
      process.exitCode = 0;
    },
    (error: unknown) => {
      // Our own refusal gives its text; a foreign value (an error from the project TypeScript and
      // so on) gives a text that does not throw itself: otherwise an unhandled TypeError
      // from this handler would replace the refusal with a stack.
      const message = error instanceof JestGroupsError ? error.message : valueText(error);
      console.error(`FAILED: ${tool} group runner: ${message}`);
      process.exitCode = error instanceof JestGroupsError ? error.exitCode : EXIT_CODE.runner;
    },
  );
};
