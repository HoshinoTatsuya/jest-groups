import { totalmem } from 'node:os';

import type { MemoryBudget } from '../types/memory-budget.type';

/**
 * How much memory the runner and its groups have: the cgroup limit if it is set and smaller than the machine
 * physical memory, otherwise all the physical memory. The group memory ceiling
 * and the default free memory threshold are computed from this number.
 *
 * Without the cgroup limit a container with 4 GB on a 64 GB host got a group ceiling of 32 GB (half of
 * `os.totalmem()`, and that is the host memory): the kernel killed the container by OOM long before the ceiling, and
 * a free memory threshold of 6.4 GB, which never happens in the container: the runner would wait for the machine
 * to be normal until the "machine overloaded" failure. `process.constrainedMemory()` returns 0 when
 * there is no limit, and a huge number when the cgroup allows "max": both cases mean "no limit".
 */
export const readMemoryBudget = (
  total: number = totalmem(),
  constrained: number = process.constrainedMemory(),
): MemoryBudget =>
  Number.isFinite(constrained) && constrained > 0 && constrained < total
    ? { bytes: constrained, source: 'cgroup' }
    : { bytes: total, source: 'machine' };
