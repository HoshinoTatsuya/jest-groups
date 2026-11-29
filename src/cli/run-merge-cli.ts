import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

import { EXIT_CODE } from '../constants/exit-code.constant';
import { JSON_FILE_READ } from '../constants/json-file-read.constant';
import { checkCoverageThreshold } from '../coverage/check-coverage-threshold';
import { readJsonFile } from '../files/read-json-file';
import { writeAtomically } from '../files/write-atomically';
import { JestGroupsError } from '../jest-groups.error';
import { mergeCoverage } from '../merge-coverage';
import { mergeShardReports } from '../merge-shard-reports';
import { spawnProcess } from '../process/spawn-process';
import { toJunitXml } from '../to-junit-xml';
import { parseShowConfigOutput } from '../tools/parse-show-config-output';
import type { FileCoverage } from '../types/file-coverage.type';
import type { JestReport } from '../types/jest-report.type';
import type { ProcessRunner } from '../types/process-runner.type';
import type { ReportMeta } from '../types/report-meta.type';
import { valueText } from '../value-text';

/**
 * The `jest-groups-merge` CLI: merging the reports of CI shards into a report of the whole suite (`mergeShardReports`),
 * optionally JUnit and the coverage of jest shards with the project threshold over the merged one. The previous report, JUnit and
 * coverage are removed before the work: a failure will not leave a stale green report for
 * `jest-assert-no-skipped`. Codes: 0 merged, 1 the coverage threshold is not met, 2 a failure.
 */
export const runMergeCli = (
  argv: readonly string[],
  run: ProcessRunner = spawnProcess,
  log: (line: string) => void = (line) => console.log(line),
): Promise<number> => {
  const USAGE =
    'usage: jest-groups-merge --out <report.json> [--junit <report.xml>] ' +
    '[--merge-coverage <coverage-final.json> --coverage <shard coverage>…] <shard report>… ' +
    '[-- <jest command>, required with --merge-coverage: the threshold is read from it]';
  const main = async (): Promise<number> => {
    const separator = argv.indexOf('--');
    const own = separator < 0 ? argv : argv.slice(0, separator);
    const command = separator < 0 ? [] : argv.slice(separator + 1);
    const valued = new Map<string, string>();
    const coverageInputs: string[] = [];
    const reports: string[] = [];
    for (let index = 0; index < own.length; index++) {
      const flag = own[index] ?? '';
      if (['--out', '--junit', '--merge-coverage', '--coverage'].includes(flag)) {
        const value = own[++index];
        if (value === undefined || value === '' || value.startsWith('--')) {
          throw new JestGroupsError(`${flag} without a value; ${USAGE}`);
        }
        if (flag === '--coverage') {
          coverageInputs.push(value);
        } else {
          valued.set(flag, value);
        }
      } else if (flag.startsWith('-')) {
        throw new JestGroupsError(`unknown flag "${flag}"; ${USAGE}`);
      } else {
        reports.push(flag);
      }
    }
    const out = valued.get('--out');
    if (out === undefined) {
      throw new JestGroupsError(`--out <report.json> is not set; ${USAGE}`);
    }
    const junitTo = valued.get('--junit');
    const mergeCoverageTo = valued.get('--merge-coverage');
    for (const path of [out, junitTo, mergeCoverageTo]) {
      if (path !== undefined) {
        rmSync(resolve(path), { force: true });
      }
    }
    if (mergeCoverageTo === undefined && coverageInputs.length > 0) {
      throw new JestGroupsError(`--coverage without --merge-coverage; ${USAGE}`);
    }
    const inputs = reports.map((path) => {
      const read = readJsonFile<JestReport>(path);
      if (read.kind === JSON_FILE_READ.missing) {
        throw new JestGroupsError(`shard report ${path} not found`);
      }
      if (read.kind === JSON_FILE_READ.invalid) {
        throw new JestGroupsError(`shard report ${path} could not be read: ${read.reason}`);
      }
      return { path, report: read.value };
    });
    const merged = mergeShardReports(inputs);
    const meta = merged.jestGroups as ReportMeta;

    let thresholdErrors: string[] = [];
    if (mergeCoverageTo !== undefined) {
      if (meta.tool !== 'jest') {
        throw new JestGroupsError(
          `merging shard coverage is jest only: ${meta.tool} checks its thresholds itself with its own merge`,
        );
      }
      const repeatedCoverage = coverageInputs.filter(
        (path, index) => coverageInputs.findIndex((other) => resolve(other) === resolve(path)) !== index,
      );
      if (repeatedCoverage.length > 0) {
        throw new JestGroupsError(
          `shard coverage given twice: ${repeatedCoverage.join(', ')}; instead of the coverage of another shard? ` +
            'The merged one would be a part of the suite',
        );
      }
      if (coverageInputs.length !== inputs.length) {
        throw new JestGroupsError(
          `shard coverages ${coverageInputs.length}, reports ${inputs.length}: every shard has its own ` +
            '(the shard --merge-coverage); without one the merged coverage would be a part of the suite',
        );
      }
      const [executable, ...args] = command;
      if (executable === undefined) {
        throw new JestGroupsError(
          `with --merge-coverage a jest command after "--" is required: the threshold is read from its --showConfig; ${USAGE}`,
        );
      }
      const coverages = coverageInputs.map((path) => {
        const read = readJsonFile<Record<string, FileCoverage>>(path);
        if (read.kind !== JSON_FILE_READ.ok) {
          throw new JestGroupsError(
            `shard coverage ${path} ${read.kind === JSON_FILE_READ.missing ? 'not found' : `could not be read: ${read.reason}`}`,
          );
        }
        return read.value;
      });
      const coverage = mergeCoverage(coverages);
      const shown = await run(executable, [...args, '--showConfig'], 'capture');
      const config = shown.status === 0 ? parseShowConfigOutput(shown.stdout) : null;
      if (config === null) {
        throw new JestGroupsError(
          `the coverage threshold could not be read: "${command.join(' ')} --showConfig" gave no config`,
        );
      }
      writeAtomically(resolve(mergeCoverageTo), JSON.stringify(coverage));
      if (config.coverageThreshold === null) {
        log('[shard merge] there is no coverage threshold in the config: nothing to check');
      } else if (meta.partial !== undefined) {
        log(
          `[shard merge] the coverage threshold is not checked: the merged report is partial (${meta.partial})`,
        );
      } else {
        thresholdErrors = checkCoverageThreshold(
          coverage,
          config.coverageThreshold,
          process.cwd(),
          config.version,
        );
      }
    } else if (command.length > 0) {
      throw new JestGroupsError(`a command after "--" is needed only with --merge-coverage; ${USAGE}`);
    }

    writeAtomically(resolve(out), JSON.stringify(merged));
    if (junitTo !== undefined) {
      writeAtomically(resolve(junitTo), toJunitXml(merged, process.cwd()));
    }
    log(
      `[shard merge] shards ${meta.shards}, groups ${meta.groups}, tests ${merged.numTotalTests ?? 0}` +
        (meta.partial === undefined ? '' : `, partial: ${meta.partial}`),
    );
    if (thresholdErrors.length > 0) {
      for (const line of thresholdErrors) {
        console.error(line);
      }
      return EXIT_CODE.testsFailed;
    }
    return 0;
  };
  return main().catch((error: unknown) => {
    const message = error instanceof JestGroupsError ? error.message : valueText(error);
    console.error(`FAILED: shard merge: ${message}`);
    return error instanceof JestGroupsError ? error.exitCode : EXIT_CODE.runner;
  });
};
