#!/usr/bin/env node
/**
 * A vitest suite in sequential groups, by the same plan as jest-groups.
 *
 *   vitest-groups --out <report.json> [...] -- <vitest command without a subcommand>
 *
 * The runner appends `list --filesOnly --json` for the selection and `run <files>` for
 * a group: do not put a subcommand (`run`, `watch`) into the command.
 */
import { runCli } from '../cli/run-cli';

runCli('vitest', process.argv.slice(2));
