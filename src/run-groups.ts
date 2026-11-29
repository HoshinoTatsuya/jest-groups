import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { platform as osPlatform, tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { assessTests } from './assess-tests';
import { assignShard } from './assign-shard';
import { cacheKey } from './cache/cache-key';
import { isFresh } from './cache/is-fresh';
import { plannedTests } from './cache/planned-tests';
import { readTestCache } from './cache/read-test-cache';
import { writeTestCache } from './cache/write-test-cache';
import { CACHE_DIR_SEGMENTS } from './constants/cache-file.constant';
import { ENV_NAMES } from './constants/env-names.constant';
import { EXIT_CODE } from './constants/exit-code.constant';
import { GROUP_DEFAULTS } from './constants/group-defaults.constant';
import { GROUP_STATUS } from './constants/group-status.constant';
import { JSON_FILE_READ } from './constants/json-file-read.constant';
import { PROCESS_OUTCOME } from './constants/process-outcome.constant';
import { checkCoverageThreshold } from './coverage/check-coverage-threshold';
import { readFileStamp } from './files/read-file-stamp';
import { readJsonFile } from './files/read-json-file';
import { realPath } from './files/real-path';
import { writeAtomically } from './files/write-atomically';
import { JestGroupsError } from './jest-groups.error';
import { waitForMachine } from './machine/wait-for-machine';
import { mergeCoverage } from './merge-coverage';
import { mergeReports } from './merge-reports';
import { planCap } from './plan-cap';
import { planGroups } from './plan-groups';
import { signalExitCode } from './signal-exit-code';
import { splitByArgvBudget } from './split-by-argv-budget';
import { readRunState } from './state/read-run-state';
import { writeRunState } from './state/write-run-state';
import { sumTests } from './sum-tests';
import { toJunitXml } from './to-junit-xml';
import { findOwnedFlags } from './tools/find-owned-flags';
import { parseShowConfigOutput } from './tools/parse-show-config-output';
import { TOOLS } from './tools/tools.constant';
import { withoutFlag } from './tools/without-flag';
import type { Estimator } from './types/estimator.type';
import type { FileCoverage } from './types/file-coverage.type';
import type { FileStamp } from './types/file-stamp.type';
import type { GroupStatus } from './types/group-status.type';
import type { JestReport } from './types/jest-report.type';
import type { ReportMeta } from './types/report-meta.type';
import type { RunGroupsOptions } from './types/run-groups-options.type';
import type { TestAssessment } from './types/test-assessment.type';
import type { TestEntry } from './types/test-entry.type';
import { valueText } from './value-text';

/**
 * Running a selection in sequential groups. Throws JestGroupsError on any
 * outcome that cannot be counted: an empty selection, a failed group, a file without
 * a result, a file executed twice or not in its group, a coverage threshold,
 * a group taken down by time or memory, the machine did not become normal.
 */
export const runGroups = async (options: RunGroupsOptions): Promise<void> => {
  const tool = TOOLS[options.tool ?? 'jest'];
  const label = `[${tool.name} groups]`;
  const { command, run, log } = options;
  const [executable, ...baseArgs] = command;
  if (executable === undefined) {
    throw new JestGroupsError(`no ${tool.name} command after \`--\``);
  }
  const root = realpathSync(options.cwd);
  const cacheDir = join(root, ...CACHE_DIR_SEGMENTS);
  const key = cacheKey(tool.name, command);

  const owned = findOwnedFlags(baseArgs, tool.owned);
  if (owned.length > 0) {
    throw new JestGroupsError(
      `the selection command has flags the runner sets for every group itself: ${owned.join(' ')}; remove them ` +
        `(the number of workers is the variable ${ENV_NAMES.WORKERS}, no more than 2)`,
    );
  }
  const coverageMerge = tool.coverageMerge;
  if (options.mergeCoverageTo !== undefined && coverageMerge === null) {
    throw new JestGroupsError(
      `--merge-coverage is not supported for ${tool.name}: coverage merging is jest and vitest only`,
    );
  }
  // Every group is its own process, and with a shared coverageDirectory the next one
  // overwrote the coverage of the previous one: the report showed the last group without a single
  // error. Coverage goes only through merging by the runner.
  if (options.mergeCoverageTo === undefined && baseArgs.some((arg) => tool.coverageFlag.test(arg))) {
    throw new JestGroupsError(
      'coverage in the selection command without merging: every group would overwrite the report of the previous one; ' +
        'remove the flag from the command and set --merge-coverage <coverage-final.json>',
    );
  }
  const resume = options.resume;
  if (options.collectTests === true && tool.name !== 'jest') {
    throw new JestGroupsError(
      `--collect-tests is not supported for ${tool.name}: counting without running is jest 30.4+`,
    );
  }
  if (options.changedSince !== undefined && !tool.supportsChangedSince) {
    throw new JestGroupsError(
      `--changed-since is not supported for ${tool.name}: the tool itself cannot do "changed only"`,
    );
  }
  // A variable the tool itself appends to the arguments (PYTEST_ADDOPTS)
  // is the same command: a runner flag in it would clash with the group flags the same way.
  const fromEnv =
    tool.argsEnv === undefined ? [] : (process.env[tool.argsEnv] ?? '').split(/\s+/).filter(Boolean);
  const ownedInEnv = findOwnedFlags(fromEnv, tool.owned);
  if (ownedInEnv.length > 0) {
    throw new JestGroupsError(
      `${tool.argsEnv} has flags the runner sets for every group itself: ${ownedInEnv.join(' ')}; remove them`,
    );
  }
  if (resume !== undefined && (options.changedSince !== undefined || options.shard !== undefined)) {
    throw new JestGroupsError(
      'resuming (--from-group, --failed-only) cannot be combined with --changed-since and --shard',
    );
  }
  if (options.shard !== undefined) {
    const { index, count } = options.shard;
    if (!Number.isInteger(index) || !Number.isInteger(count) || index < 1 || count < 1 || index > count) {
      throw new JestGroupsError(
        `--shard ${index}/${count}: a number from 1 to the number of shards is required`,
      );
    }
  }
  const outputs = [options.out, options.mergeCoverageTo, options.junitTo].filter(
    (path): path is string => path !== undefined,
  );
  if (!options.dryRun) {
    // The report, coverage and JUnit of the previous run go before any work: a run
    // cut off before the write (a signal, an empty selection, a failed group without
    // a report) would otherwise leave the green report of the previous one on disk, and the skip
    // check would read it as its own.
    for (const path of outputs) {
      rmSync(resolve(path), { force: true });
    }
  }
  const limits = options.limits ?? {};
  const processBase = {
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(limits.killGraceMs === undefined ? {} : { killGraceMs: limits.killGraceMs }),
    env: tool.groupEnv(options.workers),
  };
  const interruptedError = (stage: string): JestGroupsError =>
    new JestGroupsError(
      `interrupted by signal ${valueText(options.signal?.reason)} ${stage}`,
      signalExitCode(options.signal?.reason),
    );

  const listed = await run(
    executable,
    tool.listArgs(baseArgs, options.workers, options.changedSince),
    'capture',
    { ...processBase, ...(limits.timeoutMs === undefined ? {} : { timeoutMs: limits.timeoutMs }) },
  );
  if (options.signal?.aborted) {
    // The signal came during the selection: this is an interruption, not "the selection was not obtained".
    throw interruptedError('during the selection');
  }
  if (listed.outcome === PROCESS_OUTCOME.timeout) {
    throw new JestGroupsError(
      `the selection "${command.join(' ')}" did not fit in the time ceiling: taken down`,
    );
  }
  if (listed.status === null || !tool.listOkStatuses.includes(listed.status)) {
    throw new JestGroupsError(
      `the selection was not obtained: "${command.join(' ')}" exited with code ${listed.status}`,
    );
  }
  const paths = tool.parseList(listed.stdout);
  if (paths === null) {
    throw new JestGroupsError(`the output of the selection "${command.join(' ')}" has no list of files`);
  }
  // A file in several vitest projects comes as one entry per project: the number of
  // copies is how many times it may run in its group.
  const copies = new Map<string, number>();
  for (const path of paths) {
    const file = relative(root, realPath(resolve(root, path)));
    copies.set(file, (copies.get(file) ?? 0) + 1);
  }
  const files = [...copies.keys()].sort();
  // jest takes a spec path in the command itself TOGETHER with the group paths and runs
  // the file twice, with two workers at once. A refusal after the run ("executed
  // twice") comes too late: the double load has already happened. Here it is before the first
  // group. Checked against the selection: a flag value (`--config x.js`) and a directory
  // are not specs of the selection and do not interfere.
  if (tool.name === 'jest') {
    const listed = new Set(files);
    const inCommand = [
      ...new Set(
        baseArgs
          .filter((arg) => !arg.startsWith('-'))
          .map((arg) => relative(root, realPath(resolve(root, arg))))
          .filter((file) => listed.has(file)),
      ),
    ].sort();
    if (inCommand.length > 0) {
      throw new JestGroupsError(
        `spec paths in the jest command: ${inCommand.join(', ')}; jest would run them twice ` +
          '(together with the group paths). Set the selection with --testPathPatterns',
      );
    }
  }
  /** The shard layout, for marking the report (`jest-groups-merge` checks completeness by it). */
  let shardPlan: { readonly fingerprint: string; readonly files: readonly string[] } | undefined;
  const meta = (groups: number, partial?: string): ReportMeta => ({
    tool: tool.name,
    groups,
    ...(partial === undefined ? {} : { partial }),
    ...(options.shard === undefined ? {} : { shard: `${options.shard.index}/${options.shard.count}` }),
    ...(shardPlan === undefined ? {} : { plan: shardPlan.fingerprint, files: shardPlan.files }),
  });
  // Everything due to which the report does not cover the whole command selection. A shard is a part too:
  // without the mark jest-assert-no-skipped would accept the report of one CI machine as
  // a check of the whole suite. Shard 1/1 is the whole suite, it is not partial.
  const partialParts = [
    ...(options.changedSince === undefined ? [] : [`changed-since ${options.changedSince}`]),
    ...(resume === undefined
      ? []
      : [resume.fromGroup !== undefined ? `from-group ${resume.fromGroup}` : 'failed-only']),
    ...(options.shard === undefined || options.shard.count === 1
      ? []
      : [`shard ${options.shard.index}/${options.shard.count}`]),
  ];
  const partialReason = partialParts.length === 0 ? undefined : partialParts.join(', ');
  /** An empty partial run ("no changed specs"): a report without tests, with a mark, code 0. */
  const writeEmpty = (why: string): void => {
    log(`${label} ${why}: nothing to run`);
    if (!options.dryRun) {
      writeAtomically(
        resolve(options.out),
        JSON.stringify({
          numTotalTests: 0,
          numTotalTestSuites: 0,
          success: true,
          testResults: [],
          jestGroups: meta(0, partialReason),
        }),
      );
    }
  };
  // "No skipped tests" is indistinguishable from "no tests found", so an empty selection is
  // a failure (as without the runner: --passWithNoTests is not used). The exception is
  // an explicit "changed only": there empty means "nothing changed".
  if (files.length === 0) {
    if (options.changedSince !== undefined) {
      if (options.shard !== undefined) {
        // An empty selection is a layout of empty shards, the same on every machine: without it
        // jest-groups-merge would refuse empty shards as "a report of a version before 0.9.0".
        shardPlan = {
          fingerprint: createHash('sha256')
            .update(JSON.stringify(Array.from({ length: options.shard.count }, () => [])))
            .digest('hex')
            .slice(0, 12),
          files: [],
        };
      }
      writeEmpty(`no specs changed since ${options.changedSince}`);
      return;
    }
    throw new JestGroupsError(`the selection "${command.join(' ')}" is empty: no tests found`);
  }

  // A tool that lists tests (pytest) gives the EXACT number: the estimate and the cache are not needed.
  const exact = tool.listsTests ? new Map(copies) : null;
  if (exact !== null) {
    for (const file of files) {
      copies.set(file, 1);
    }
  }
  // The text estimate without a margin (for all copies of the file), once per file.
  const assessments = new Map<string, TestAssessment>();
  const estimator: Estimator = options.typescript === null ? 'regex' : 'ast';
  const assessOf = (file: string): TestAssessment => {
    let assessment = assessments.get(file);
    if (assessment === undefined) {
      const raw = assessTests(options.typescript, file, readFileSync(join(root, file), 'utf8'));
      assessment = { tests: raw.tests * (copies.get(file) ?? 1), certain: raw.certain };
      assessments.set(file, assessment);
    }
    return assessment;
  };
  const estimate = (file: string): number =>
    exact?.get(file) ?? Math.ceil(assessOf(file).tests * GROUP_DEFAULTS.ESTIMATE_MARGIN);
  let selected = files;
  if (options.shard !== undefined) {
    const { index, count } = options.shard;
    const weighed = files.map((file) => ({ file, tests: estimate(file) }));
    selected = assignShard(weighed, index, count);
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify(Array.from({ length: count }, (_, shard) => assignShard(weighed, shard + 1, count))),
      )
      .digest('hex')
      .slice(0, 12);
    log(`${label} shard ${index}/${count}: files ${selected.length} of ${files.length}, plan ${fingerprint}`);
    shardPlan = { fingerprint, files: [...selected] };
    if (selected.length === 0) {
      throw new JestGroupsError(
        `shard ${index}/${count} is empty: there are fewer spec files (${files.length}) than shards; reduce the number of machines`,
      );
    }
  }

  const cache = readTestCache(cacheDir, key, command);
  const cacheFiles = { ...cache.files };
  const stamps = new Map<string, FileStamp | null>();
  const stampOf = (file: string): FileStamp | null => {
    if (!stamps.has(file)) {
      stamps.set(file, readFileStamp(join(root, file)));
    }
    return stamps.get(file) ?? null;
  };
  const known = selected.flatMap((file) => {
    const entry = cacheFiles[file];
    return entry?.durationMs === undefined ? [] : [{ tests: entry.tests, ms: entry.durationMs }];
  });
  const knownTests = known.reduce((total, item) => total + item.tests, 0);
  const msPerTest = knownTests > 0 ? known.reduce((total, item) => total + item.ms, 0) / knownTests : 0;
  const cap = planCap(options.maxTests);
  // Files without history whose number the text does not prove are counted by jest itself (`--collectTests`):
  // otherwise each one goes as a full group: an extra jest start per file and, if the text lied,
  // exceeding the ceiling on the first run. Counting is a plan optimization, not a control: if it did not
  // count (jest before 30.4, a file did not load), the old plan, and the log says so.
  const collected = new Map<string, number>();
  if (options.collectTests === true && options.dryRun) {
    log(`${label} a dry run does not load files: counting without running (--collect-tests) is skipped`);
  } else if (options.collectTests === true) {
    const unproven = selected.filter((file) => cacheFiles[file] === undefined && !assessOf(file).certain);
    // Counting does not collect coverage: the coverage flags of the command and the config (collectCoverage) would otherwise
    // write the coverage of the counting (the test bodies are not executed) into the project coverage directory.
    const collectArgs = (out: string): string[] => [
      ...withoutFlag(baseArgs, 'coverageThreshold').filter((arg) => !tool.coverageFlag.test(arg)),
      '--collectTests',
      '--coverage=false',
      '--silent',
      '--json',
      `--outputFile=${out}`,
      `--maxWorkers=${options.workers}`,
      '--runTestsByPath',
    ];
    const argvBytes = (arg: string): number => Buffer.byteLength(arg) + 1;
    const budget =
      options.argvBudgetBytes ??
      (osPlatform() === 'win32'
        ? GROUP_DEFAULTS.ARGV_BUDGET_BYTES.win32
        : GROUP_DEFAULTS.ARGV_BUDGET_BYTES.other);
    const scratch = unproven.length > 0 ? mkdtempSync(join(tmpdir(), 'jest-groups-collect-')) : null;
    const fixed = [executable, ...collectArgs(join(scratch ?? tmpdir(), 'collect-000000.json'))]
      .map(argvBytes)
      .reduce((total, length) => total + length, 0);
    // Batches of no more than COLLECT_BATCH_FILES files and no longer than the command line budget (the same
    // as for groups: on Windows a hundred paths are longer than the cmd.exe limit).
    const batches = splitByArgvBudget(
      Array.from({ length: Math.ceil(unproven.length / GROUP_DEFAULTS.COLLECT_BATCH_FILES) }, (_, index) =>
        unproven.slice(
          index * GROUP_DEFAULTS.COLLECT_BATCH_FILES,
          (index + 1) * GROUP_DEFAULTS.COLLECT_BATCH_FILES,
        ),
      ),
      budget,
      fixed,
      (file) => argvBytes(resolve(root, file)),
    );
    try {
      for (const [number, batch] of batches.entries()) {
        if (scratch === null) {
          break;
        }
        if (options.machine !== undefined) {
          await waitForMachine(options.machine, log, options.signal);
        }
        const out = join(scratch, `collect-${number}.json`);
        const counted = await run(
          executable,
          [...collectArgs(out), ...batch.map((file) => resolve(root, file))],
          'capture',
          {
            ...processBase,
            ...(limits.timeoutMs === undefined ? {} : { timeoutMs: limits.timeoutMs }),
            ...(limits.maxRssBytes === undefined ? {} : { maxRssBytes: limits.maxRssBytes }),
          },
        );
        if (options.signal?.aborted) {
          throw interruptedError('during test counting');
        }
        const read = readJsonFile<JestReport>(out);
        if (read.kind !== JSON_FILE_READ.ok) {
          const why =
            counted.outcome === PROCESS_OUTCOME.timeout
              ? `taken down by the time ceiling (${ENV_NAMES.TIMEOUT})`
              : counted.outcome === PROCESS_OUTCOME.memory
                ? `taken down by the memory ceiling (${ENV_NAMES.MAX_RSS})`
                : `jest did not write the counting report (code ${counted.status}; --collectTests needs jest 30.4)`;
          log(`${label} counting without running failed: ${why}; the remaining files go by the old plan`);
          break;
        }
        for (const suite of read.value.testResults ?? []) {
          const tests = (suite.assertionResults ?? []).length;
          if (suite.status !== 'failed' && tests > 0) {
            const file = relative(root, realPath(suite.name));
            collected.set(file, (collected.get(file) ?? 0) + tests);
          }
        }
      }
    } finally {
      if (scratch !== null) {
        rmSync(scratch, { recursive: true, force: true });
      }
    }
    if (unproven.length > 0) {
      log(
        `${label} tests counted without running for files: ${collected.size} of ${unproven.length} without a proven number`,
      );
    }
  }
  // The estimate of the same content that the fact of this run will give goes into the cache
  // next to the fact and calibrates the plan when the file changes.
  const baselines = new Map<string, number>();
  const entries: TestEntry[] = selected.map((file) => {
    const entry = cacheFiles[file];
    const stamp = stampOf(file);
    const tests =
      exact?.get(file) ??
      collected.get(file) ??
      plannedTests(entry, stamp, () => assessOf(file), cap, estimator);
    if (exact === null) {
      // An estimate of the same content by the same estimator; by another one, anew.
      const sameEstimator = entry?.estimator === undefined || entry.estimator === estimator;
      baselines.set(
        file,
        (isFresh(entry, stamp) && sameEstimator ? entry?.estimate : undefined) ?? assessOf(file).tests,
      );
    }
    // The time of a grown file grows together with the number of its tests: otherwise the second
    // plan ceiling (by time) would count it by the previous, smaller suite.
    const durationMs =
      entry?.durationMs === undefined
        ? Math.round(msPerTest * tests)
        : tests > entry.tests
          ? Math.round((entry.durationMs * tests) / entry.tests)
          : entry.durationMs;
    return { file, tests, durationMs };
  });
  const planned = new Map(entries.map(({ file, tests }) => [file, tests]));
  const expected = new Map(entries.map(({ file, durationMs }) => [file, durationMs ?? 0]));
  const work = options.dryRun ? '' : mkdtempSync(join(tmpdir(), 'jest-groups-'));
  const coverageDir = (number: number): string => join(work, `coverage-${number}`);
  const groupArgs = (number: number, reportPath: string, group: readonly string[]): string[] =>
    tool.groupArgs({
      baseArgs,
      reportPath,
      workers: options.workers,
      ...(options.mergeCoverageTo === undefined ? {} : { coverageDir: coverageDir(number) }),
      files: group.map((file) => resolve(root, file)),
    });

  let groups: readonly (readonly string[])[];
  let runIndices: number[];
  const state = resume === undefined ? null : readRunState(cacheDir, key);
  if (resume !== undefined) {
    if (state === null) {
      throw new JestGroupsError(
        'nothing to resume: there is no state of a previous full run of this command',
      );
    }
    const current = new Set(files);
    const stale = state.groups.flat().filter((file) => !current.has(file));
    if (stale.length > 0) {
      throw new JestGroupsError(
        `the plan of the previous run is stale: files are not in the selection: ${stale.join(', ')}; a full run is required`,
      );
    }
    groups = state.groups;
    if (resume.fromGroup !== undefined) {
      if (!Number.isInteger(resume.fromGroup) || resume.fromGroup < 1 || resume.fromGroup > groups.length) {
        throw new JestGroupsError(
          `--from-group ${resume.fromGroup}: the previous plan has ${groups.length} groups`,
        );
      }
      runIndices = groups.map((_, index) => index).filter((index) => index >= (resume.fromGroup ?? 1) - 1);
    } else {
      runIndices = groups
        .map((_, index) => index)
        .filter((index) => state.statuses[index] !== GROUP_STATUS.passed);
    }
    // The plan of the previous run is by the previous numbers. A file that grew since then
    // would push its group over the fact ceiling: such a plan is not resumed.
    const over = runIndices.filter((index) => sumTests(groups[index] ?? [], planned) > options.maxTests);
    if (over.length > 0) {
      const detail = over
        .map((index) => {
          const group = groups[index] ?? [];
          const files = group.map((file) => `${file} ${planned.get(file) ?? 0}`).join(', ');
          return (
            `group ${index + 1} of the previous plan would exceed the ceiling ${options.maxTests}: ` +
            `by the current plan ${sumTests(group, planned)} tests (${files})`
          );
        })
        .join('; ');
      throw new JestGroupsError(
        `${detail}; the files changed since the previous run, a full run is required`,
      );
    }
  } else {
    // Plan units: files that the tool path filter captures together.
    const units = tool.units(selected);
    const unitOf = new Map(units.map((unit) => [unit[0] ?? '', unit]));
    const unitEntries = units.map((unit) => ({
      file: unit[0] ?? '',
      tests: unit.reduce((total, file) => total + (planned.get(file) ?? 0), 0),
      durationMs: unit.reduce((total, file) => total + (expected.get(file) ?? 0), 0),
    }));
    const byUnits = planGroups(unitEntries, cap, limits.maxDurationMs).map((group) =>
      group.flatMap((head) => unitOf.get(head) ?? [head]).sort(),
    );
    const byteLength = (arg: string): number => Buffer.byteLength(arg) + 1;
    // The length of the common part, with the longest group number that can come out.
    const fixed = [executable, ...groupArgs(entries.length, join(work, `group-${entries.length}.json`), [])]
      .map(byteLength)
      .reduce((total, length) => total + length, 0);
    const budget =
      options.argvBudgetBytes ??
      (osPlatform() === 'win32'
        ? GROUP_DEFAULTS.ARGV_BUDGET_BYTES.win32
        : GROUP_DEFAULTS.ARGV_BUDGET_BYTES.other);
    groups = splitByArgvBudget(byUnits, budget, fixed, (file) => byteLength(resolve(root, file)));
    runIndices = groups.map((_, index) => index);
  }

  if (options.dryRun) {
    for (const index of runIndices) {
      const group = groups[index] ?? [];
      log(`group ${index + 1}: files ${group.length}, planned tests ${sumTests(group, planned)}`);
    }
  }
  const runFiles = runIndices.flatMap((index) => [...(groups[index] ?? [])]).sort();
  log(
    `${label} files ${runFiles.length}, planned tests ${sumTests(runFiles, planned)}, ` +
      `groups ${runIndices.length}${resume === undefined ? '' : ` of ${groups.length} (resuming)`} ` +
      `(up to ${options.maxTests} tests, planned up to ${cap}, workers ${options.workers}, sequential)`,
  );
  if (options.dryRun) {
    return;
  }
  if (runIndices.length === 0) {
    rmSync(work, { recursive: true, force: true });
    writeEmpty('all groups of the previous run passed');
    return;
  }
  if (limits.maxRssBytes !== undefined && osPlatform() === 'win32') {
    log(
      `${label} the group memory ceiling does not apply on Windows: there are no POSIX process groups there`,
    );
  }

  /** The project coverage threshold, from `--showConfig` (the config and the command flags); it is removed in the groups. */
  let threshold: Record<string, Record<string, number>> | null = null;
  let projects: number | null = null;
  let jestVersion: string | null = null;
  const showConfig = async (): Promise<ReturnType<typeof parseShowConfigOutput>> => {
    const shown = await run(executable, [...baseArgs, '--showConfig'], 'capture', processBase);
    return shown.status === 0 ? parseShowConfigOutput(shown.stdout) : null;
  };
  if (options.mergeCoverageTo !== undefined && coverageMerge?.by === 'runner') {
    const shown = await showConfig();
    if (shown === null) {
      throw new JestGroupsError(
        `the coverage threshold could not be read: "${command.join(' ')} --showConfig" gave no config; without it ` +
          'the threshold would have to be checked in every group against part of the coverage',
      );
    }
    threshold = shown.coverageThreshold;
    projects = shown.projects;
    jestVersion = shown.version;
  }

  const statuses: GroupStatus[] =
    state === null ? groups.map(() => GROUP_STATUS.notRun) : [...state.statuses];
  // The state is written only by a full run (and a resume, for its own groups):
  // the plan of a partial run is not fit for "continue from group N".
  const keepsState = state !== null || (options.changedSince === undefined && options.shard === undefined);
  const saveState = (): void => {
    if (keepsState) {
      writeRunState(cacheDir, key, { version: 1, command, groups, statuses });
    }
  };
  saveState();

  const reports: JestReport[] = [];
  const executedIn = new Map<string, number>();
  const twice = new Set<string>();
  const outside = new Set<string>();
  const oversized: string[] = [];
  const coverages: Record<string, FileCoverage>[] = [];
  /** The coverage merged by the tool itself (`coverageMerge.by === 'tool'`) and the result of its threshold. */
  let toolCoverage: Record<string, FileCoverage> | undefined;
  let toolThresholdFailed = false;
  let failedGroup = 0;
  let fatal: string | undefined;
  let interrupted: unknown;
  try {
    for (const [position, index] of runIndices.entries()) {
      const group = groups[index] ?? [];
      const number = index + 1;
      const counter = `${position + 1}/${runIndices.length}`;
      if (options.signal?.aborted) {
        interrupted = options.signal.reason;
        break;
      }
      if (options.machine !== undefined) {
        await waitForMachine(options.machine, log, options.signal);
        if (options.signal?.aborted) {
          interrupted = options.signal.reason;
          break;
        }
      }
      for (const file of group) {
        stampOf(file);
      }
      const reportPath = join(work, `group-${number}.json`);
      const expectedMs = group.reduce((total, file) => total + (expected.get(file) ?? 0), 0);
      const started = Date.now();
      const result = await run(executable, groupArgs(number, reportPath, group), 'inherit', {
        ...processBase,
        ...(limits.timeoutMs === undefined ? {} : { timeoutMs: limits.timeoutMs }),
        ...(limits.maxRssBytes === undefined ? {} : { maxRssBytes: limits.maxRssBytes }),
        ...(expectedMs > 0
          ? {
              stallAfterMs: Math.max(
                GROUP_DEFAULTS.STALL_FLOOR_S * 1000,
                GROUP_DEFAULTS.STALL_FACTOR * expectedMs,
              ),
              onStall: (elapsed: number) =>
                log(
                  `${label} group ${number} has been running for ${Math.round(elapsed / 1000)} s with an expected ` +
                    `${Math.round(expectedMs / 1000)} s: looks like a hanging test (the ceiling is ${ENV_NAMES.TIMEOUT})`,
                ),
            }
          : {}),
      });
      if (options.signal?.aborted) {
        // The group was interrupted in the middle: its report (if jest managed) is incomplete, and
        // it cannot be counted; the facts of the finished groups are already in the cache.
        interrupted = options.signal.reason;
        statuses[index] = GROUP_STATUS.interrupted;
        break;
      }
      if (result.outcome === PROCESS_OUTCOME.timeout) {
        fatal =
          `group ${number}: taken down by the time ceiling ${Math.round((limits.timeoutMs ?? 0) / 1000)} s ` +
          `(${ENV_NAMES.TIMEOUT}): a hanging test or an unclosed handle`;
        statuses[index] = GROUP_STATUS.failed;
        break;
      }
      if (result.outcome === PROCESS_OUTCOME.memory) {
        fatal =
          `group ${number}: taken down by the memory ceiling ${Math.round((limits.maxRssBytes ?? 0) / 2 ** 20)} MB ` +
          `(${ENV_NAMES.MAX_RSS}): a heavy spec or a leak`;
        statuses[index] = GROUP_STATUS.failed;
        break;
      }
      const read = tool.readReport?.(reportPath, root) ?? readJsonFile<JestReport>(reportPath);
      if (read.kind === JSON_FILE_READ.missing) {
        throw new JestGroupsError(
          `group ${number}: ${tool.name} did not write a report (code ${result.status})`,
        );
      }
      if (read.kind === JSON_FILE_READ.invalid) {
        throw new JestGroupsError(
          `group ${number}: the report was written, but ${read.reason} (code ${result.status}); ` +
            `the write was interrupted or the report is not written by ${tool.name}`,
        );
      }
      const report = read.value;
      reports.push(report);
      // Coverage enabled by the CONFIG (collectCoverage, coverage.enabled)
      // the runner does not see in the command: every group would check the threshold against its
      // part and overwrite the report of the previous one.
      if (options.mergeCoverageTo === undefined && report.coverageMap !== undefined) {
        throw new JestGroupsError(
          `group ${number}: coverage is collected by the project config; without merging every group would overwrite ` +
            'the report of the previous one and check the threshold against a part. Set --merge-coverage <coverage-final.json> ' +
            'or turn coverage off in the config',
        );
      }
      if (options.mergeCoverageTo !== undefined && coverageMerge?.by === 'runner') {
        const coverage = readJsonFile<Record<string, FileCoverage>>(
          join(coverageDir(number), coverageMerge.file),
        );
        if (coverage.kind === JSON_FILE_READ.missing) {
          throw new JestGroupsError(
            `group ${number}: ${tool.name} did not write coverage (${coverageMerge.file}); custom coverageReporters in the config?`,
          );
        }
        if (coverage.kind === JSON_FILE_READ.invalid) {
          throw new JestGroupsError(
            `group ${number}: coverage ${coverageMerge.file} was written, but ${coverage.reason}`,
          );
        }
        coverages.push(coverage.value);
      }
      if (options.mergeCoverageTo !== undefined && coverageMerge?.by === 'tool' && result.status === 0) {
        // The tool merge reads the blobs from one directory; a group writes its own into its own directory.
        const blob = join(coverageDir(number), coverageMerge.file);
        if (!existsSync(blob)) {
          throw new JestGroupsError(
            `group ${number}: ${tool.name} did not write a report with coverage (${coverageMerge.file}); ` +
              'was the blob reporter removed by the config?',
          );
        }
        mkdirSync(join(work, 'blobs'), { recursive: true });
        renameSync(blob, join(work, 'blobs', `group-${number}.json`));
      }
      const members = new Set(group);
      const seen = new Map<string, { runs: number; tests: number; ms: number }>();
      for (const suite of report.testResults ?? []) {
        const file = relative(root, realPath(suite.name));
        const extra = suite as unknown as { startTime?: unknown; endTime?: unknown };
        const ms =
          typeof extra.startTime === 'number' && typeof extra.endTime === 'number'
            ? Math.max(0, extra.endTime - extra.startTime)
            : 0;
        const known = seen.get(file) ?? { runs: 0, tests: 0, ms: 0 };
        seen.set(file, {
          runs: known.runs + 1,
          tests: known.tests + (suite.assertionResults ?? []).length,
          ms: known.ms + ms,
        });
      }
      for (const [file, fact] of seen) {
        if (executedIn.has(file)) {
          twice.add(file);
        }
        executedIn.set(file, number);
        if (!members.has(file)) {
          outside.add(file);
        }
        if (fact.runs > 1) {
          // Several copies in one group are legitimate if the file belongs to
          // that many projects; otherwise it is a positional path in the command.
          if (!tool.listsCopies && projects === null) {
            projects = (await showConfig())?.projects ?? 1;
          }
          const allowed = tool.listsCopies ? (copies.get(file) ?? 1) : (projects ?? 1);
          if (fact.runs > allowed) {
            twice.add(file);
          }
        }
        const stamp = stampOf(file);
        // A suite that did not build shows no tests: its number is unknown,
        // and the previous cache value stays.
        if (fact.tests > 0 && stamp !== null) {
          const baseline = baselines.get(file);
          cacheFiles[file] = {
            tests: fact.tests,
            mtimeMs: stamp.mtimeMs,
            size: stamp.size,
            durationMs: fact.ms,
            ...(baseline === undefined ? {} : { estimate: baseline, estimator }),
          };
        }
      }
      const total = report.numTotalTests ?? 0;
      const seconds = Math.round((Date.now() - started) / 1000);
      const memory =
        result.peakRssBytes === undefined || result.peakRssBytes === null
          ? ''
          : `, memory up to ${Math.round(result.peakRssBytes / 2 ** 20)} MB`;
      log(
        `[group ${number}, ${counter}] files ${group.length}, tests ${total} ` +
          `(plan ${sumTests(group, planned)}): ${result.status === 0 ? 'ok' : 'FAILED'} in ${seconds} s${memory}`,
      );
      if (result.leftovers === true) {
        log(
          `${label} after group ${number} processes were left in its process group: taken down (a leak from a test?)`,
        );
      }
      if (total > options.maxTests) {
        // The ceiling is the limit of the FACT: exceeding it names the files that grew against
        // the plan (their fact is already in the cache), right away, not only in the run summary.
        const grown = [...seen]
          .filter(([file, fact]) => fact.tests > (planned.get(file) ?? 0))
          .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
          .map(([file, fact]) => `${file} ${fact.tests} (plan ${planned.get(file) ?? 0})`);
        const line =
          `group ${number}: ${total} tests (plan ${sumTests(group, planned)}): ` +
          (grown.length > 0
            ? `more than planned: ${grown.join(', ')}`
            : group.length === 1
              ? `the single file ${group[0]} is heavier than the ceiling: split it`
              : `files: ${group.join(', ')}`);
        oversized.push(line);
        log(`${label} the fact ceiling ${options.maxTests} is exceeded: ${line}`);
      }
      statuses[index] = result.status === 0 ? GROUP_STATUS.passed : GROUP_STATUS.failed;
      saveState();
      if (result.status !== 0 && failedGroup === 0) {
        failedGroup = number;
        if (!options.keepGoing) {
          break;
        }
      }
    }
    // Coverage merging by the tool happens while the run directory is intact (the group blobs are in it). Only
    // after a run without failures: the merge would take failed tests as its own failure, and a coverage
    // report over part of the groups would look like a report of the suite.
    if (
      coverageMerge?.by === 'tool' &&
      options.mergeCoverageTo !== undefined &&
      interrupted === undefined &&
      fatal === undefined &&
      failedGroup === 0 &&
      reports.length > 0
    ) {
      const checkThreshold = reports.length === runIndices.length && partialReason === undefined;
      if (!checkThreshold) {
        log(`${label} the coverage threshold is not checked: the run did not cover the whole suite`);
      }
      const outputDir = join(work, 'merged-coverage');
      const mergedReportPath = join(work, 'merged-report.json');
      const merged = await run(
        executable,
        coverageMerge.mergeArgs({
          baseArgs,
          inputsDir: join(work, 'blobs'),
          outputDir,
          reportPath: mergedReportPath,
          checkThreshold,
        }),
        'inherit',
        { ...processBase, ...(limits.timeoutMs === undefined ? {} : { timeoutMs: limits.timeoutMs }) },
      );
      if (options.signal?.aborted) {
        interrupted = options.signal.reason;
      } else if (merged.outcome !== undefined && merged.outcome !== PROCESS_OUTCOME.exited) {
        // A merge that was taken down is not "the threshold is not met", even if the report and the coverage managed to be written.
        fatal =
          `coverage merging (${tool.name} --merge-reports) was taken down ` +
          (merged.outcome === PROCESS_OUTCOME.timeout
            ? `by the time ceiling (${ENV_NAMES.TIMEOUT})`
            : merged.outcome === PROCESS_OUTCOME.memory
              ? `by the memory ceiling (${ENV_NAMES.MAX_RSS})`
              : `(${merged.outcome})`);
      } else {
        const mergedReport = readJsonFile<JestReport>(mergedReportPath);
        const coverage = readJsonFile<Record<string, FileCoverage>>(join(outputDir, 'coverage-final.json'));
        const testsPassed = mergedReport.kind === JSON_FILE_READ.ok && mergedReport.value.success === true;
        if (coverage.kind !== JSON_FILE_READ.ok) {
          fatal =
            `coverage merging (${tool.name} --merge-reports) did not write coverage-final.json ` +
            `(code ${merged.status})`;
        } else if (merged.status === 0) {
          toolCoverage = coverage.value;
        } else if (checkThreshold && testsPassed) {
          // The tests of the merged report are green, the code is not 0: this is the threshold: vitest printed its text above.
          toolCoverage = coverage.value;
          toolThresholdFailed = true;
        } else {
          fatal =
            `coverage merging (${tool.name} --merge-reports) exited with code ${merged.status}` +
            (testsPassed ? '' : ' and a report without success') +
            '; details above';
        }
      }
    } else if (coverageMerge?.by === 'tool' && options.mergeCoverageTo !== undefined && failedGroup > 0) {
      log(`${label} coverage was not merged: group ${failedGroup} failed`);
    }
  } finally {
    writeTestCache(cacheDir, key, { version: 2, command, files: cacheFiles }, root);
    saveState();
    rmSync(work, { recursive: true, force: true });
  }

  if (interrupted !== undefined) {
    // The report is not written: an incomplete run written as a report would be read
    // by the next check as a real one.
    throw new JestGroupsError(
      `interrupted by signal ${valueText(interrupted)}: groups finished ${reports.length} of ${runIndices.length}, ` +
        'the cache is saved',
      signalExitCode(interrupted),
    );
  }
  if (fatal !== undefined) {
    throw new JestGroupsError(`${fatal}; the cache is saved, the report is not written`);
  }
  const merged =
    reports.length > 0 ? { ...mergeReports(reports), jestGroups: meta(reports.length, partialReason) } : null;
  if (merged !== null) {
    writeAtomically(resolve(options.out), JSON.stringify(merged));
    if (options.junitTo !== undefined) {
      writeAtomically(resolve(options.junitTo), toJunitXml(merged, root));
    }
  }
  let thresholdErrors: string[] = [];
  if (options.mergeCoverageTo !== undefined && toolCoverage !== undefined) {
    writeAtomically(resolve(options.mergeCoverageTo), JSON.stringify(toolCoverage));
    if (toolThresholdFailed) {
      thresholdErrors = [
        `the coverage threshold is not met by the merged coverage of all groups (${tool.name} --merge-reports); ` +
          'which one is printed above',
      ];
    }
  }
  if (options.mergeCoverageTo !== undefined && coverages.length > 0) {
    const coverage = mergeCoverage(coverages);
    writeAtomically(resolve(options.mergeCoverageTo), JSON.stringify(coverage));
    const complete = reports.length === runIndices.length && partialReason === undefined;
    if (threshold !== null && complete) {
      thresholdErrors = checkCoverageThreshold(coverage, threshold, root, jestVersion);
    } else if (threshold !== null) {
      log(`${label} the coverage threshold is not checked: the run did not cover the whole suite`);
    }
  }
  // The excess is always in the log; as a failure it comes last: failed tests (code 1)
  // and an unfit report are more important, and they must not be overshadowed.
  const ceilingBreach =
    oversized.length > 0
      ? `more than ${options.maxTests} tests came out in: ${oversized.join('; ')}; the fact ceiling is exceeded; ` +
        'the cache is updated with the facts of all groups, the next run will split by them'
      : null;
  if (ceilingBreach !== null) {
    log(`${label} ${ceilingBreach}`);
  }
  if (failedGroup > 0) {
    throw new JestGroupsError(
      options.keepGoing
        ? `group ${failedGroup} failed (and possibly the following ones); details above`
        : `group ${failedGroup} of ${groups.length} failed, the others did not run`,
      EXIT_CODE.testsFailed,
    );
  }
  if (thresholdErrors.length > 0) {
    for (const line of thresholdErrors) {
      log(line);
    }
    throw new JestGroupsError(thresholdErrors.join('\n'), EXIT_CODE.testsFailed);
  }
  // A report in which a file ran twice, in the wrong place or not at all is not a check of the selection, even with
  // success=true: it is removed together with JUnit and coverage, otherwise the next steps would accept it
  // (jest-groups-merge would merge such a shard as complete).
  const refuseIntegrity = (message: string): never => {
    for (const path of outputs) {
      rmSync(resolve(path), { force: true });
    }
    throw new JestGroupsError(`${message}; the report is removed: it is not a check of the selection`);
  };
  // A file executed in two groups is almost always a positional path in the command
  // after `--`: jest takes it AND the group paths and runs the file with two workers at once.
  // Specs with a shared Redis and fixed keys overwrite each other: it looks like a flake.
  if (twice.size > 0) {
    refuseIntegrity(
      `files executed twice: ${[...twice].join(', ')}; a spec path in the command after \`--\`? ` +
        'Set the selection with --testPathPatterns',
    );
  }
  if (outside.size > 0) {
    refuseIntegrity(
      `files executed outside their group: ${[...outside].join(', ')}; the ${tool.name} path filter ` +
        'captured foreign files, the group went beyond the plan',
    );
  }
  const missing = runFiles.filter((file) => !executedIn.has(file));
  if (missing.length > 0) {
    refuseIntegrity(`selection files not executed in any group: ${missing.join(', ')}`);
  }
  if (ceilingBreach !== null && options.strictCeiling !== false) {
    throw new JestGroupsError(`${ceilingBreach} (only as a log line: ${ENV_NAMES.STRICT}=0)`);
  }
};
