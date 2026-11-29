#!/usr/bin/env node
/**
 * Checks a jest report (--json) or a merged report of the group runner: the run
 * succeeded, not a single skipped test, at least one executed; otherwise
 * code 1 (an unreadable report gives 2). The rules are in `checkReportFile`.
 *
 *   jest-assert-no-skipped [--allow-partial] <jest.json>
 *
 * The exit code goes through process.exitCode: `process.exit()` right after writing to
 * a pipe truncated the list of skipped tests (writing to a pipe is asynchronous): CI showed
 * "FAILED" without the list.
 */
import { checkReportFile } from '../check-report-file';

const args = process.argv.slice(2);
const allowPartial = args.includes('--allow-partial');
const paths = args.filter((arg) => arg !== '--allow-partial');
if (paths.length !== 1 || paths[0]?.startsWith('--')) {
  console.error('usage: jest-assert-no-skipped [--allow-partial] <jest.json>');
  process.exitCode = 2;
} else {
  const result = checkReportFile(paths[0] ?? '', allowPartial);
  for (const line of result.lines) {
    (result.exitCode === 0 ? console.log : console.error)(line);
  }
  process.exitCode = result.exitCode;
}
