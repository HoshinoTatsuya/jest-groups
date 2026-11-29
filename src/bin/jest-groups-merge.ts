#!/usr/bin/env node
/**
 * Merging the reports of CI shards (`jest-groups --shard i/n` on different machines) into a report of the whole suite.
 *
 *   jest-groups-merge --out <report.json> [--junit <report.xml>]
 *                     [--merge-coverage <coverage-final.json> --coverage <shard coverage>…]
 *                     <shard report>… [-- <jest command>]
 *
 * The merged report is not partial only if shards of one layout add up to the whole suite
 * exactly once each; then it is checked by `jest-assert-no-skipped`. The exit code goes through
 * process.exitCode (writing to a pipe is asynchronous).
 */
import { runMergeCli } from '../cli/run-merge-cli';

void runMergeCli(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
