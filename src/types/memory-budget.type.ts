/** The runner memory: the cgroup limit (`cgroup`) or the machine physical memory (`machine`), bytes. */
export interface MemoryBudget {
  readonly bytes: number;
  readonly source: 'cgroup' | 'machine';
}
