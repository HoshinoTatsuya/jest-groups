#!/usr/bin/env node
/**
 * A jest suite in sequential groups of no more than N tests each.
 *
 *   jest-groups --out <report.json> [--dry-run] [--merge-coverage <coverage-final.json>]
 *               [--junit <report.xml>] [--changed-since <ref>] [--shard <i>/<n>]
 *               [--from-group <N> | --failed-only] -- <jest command>
 *   jest-groups --plan-only <plan.json>
 *
 * <jest command> sets the selection: `node_modules/.bin/jest`, `jest --config
 * jest.db.config.js`, `pnpm run --silent test:contract`. The runner appends
 * `--listTests --json` and the group paths with `--runTestsByPath` to it: the selection template
 * stays in one place. Variables and exit codes are in the README.
 */
import { runCli } from '../cli/run-cli';

runCli('jest', process.argv.slice(2));
