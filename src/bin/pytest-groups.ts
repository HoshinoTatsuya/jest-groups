#!/usr/bin/env node
/**
 * A pytest suite in sequential groups, by the same plan as jest-groups.
 * pytest-xdist is required: the group workers are `-n <JEST_GROUP_WORKERS>`.
 *
 *   pytest-groups --out <report.json> [--junit <report.xml>] [...] -- <pytest command without paths>
 *
 * Set the selection with `-k`/`-m`/`testpaths`, not with paths: a path in the command would get
 * into every group.
 */
import { runCli } from '../cli/run-cli';

runCli('pytest', process.argv.slice(2));
