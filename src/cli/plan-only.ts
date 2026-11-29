import { readFileSync } from 'node:fs';

import { JestGroupsError } from '../jest-groups.error';
import { planCap } from '../plan-cap';
import { planGroups } from '../plan-groups';
import { isPlan } from './is-plan';

/**
 * The gate plan. A read or parse failure names the FILE: previously broken JSON gave
 * a bare "Unexpected token…" without a path, and a plan without `counts` gave a TypeError about
 * `Object.keys` instead of "the plan has the wrong shape".
 */
export const planOnly = (planPath: string): void => {
  let plan: unknown;
  try {
    plan = JSON.parse(readFileSync(planPath, 'utf8'));
  } catch (error) {
    throw new JestGroupsError(
      `--plan-only: plan ${planPath} could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isPlan(plan)) {
    throw new JestGroupsError(
      `--plan-only: plan ${planPath} has the wrong shape; required { "max": integer > 0, "counts": { "file": integer ≥ 0 } }`,
    );
  }
  const { max, counts } = plan;
  const entries = Object.keys(counts)
    .sort()
    .map((file) => ({ file, tests: counts[file] ?? 0 }));
  // The same margin as in a real run: otherwise the plan would drift from the fact.
  process.stdout.write(`${JSON.stringify(planGroups(entries, planCap(max)))}\n`);
};
