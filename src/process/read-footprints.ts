import type { RunTool } from '../types/run-tool.type';

/**
 * `phys_footprint` of the processes `pids`, bytes, from `footprint --noCategories -f bytes`. This is the measure
 * macOS itself counts as the process load (the "Memory" column of Activity Monitor): resident
 * pages plus compressed ones and ones swapped out. RSS on macOS understates it: measured on 28.11.2026,
 * a process with a 400 MB buffer that is no longer touched showed 36 MB RSS after half a second, and
 * then 28 MB, with a footprint of 412 MB all the time: under memory pressure the system compresses untouched
 * pages (on a free machine RSS and footprint coincide). A process
 * that is already gone is skipped by `footprint` (a line in stderr, code 0): it is simply absent from the answer.
 * The header line: `<name> [<pid>]: 64-bit    Footprint: <n> B …`; the name may contain anything,
 * so the LAST `[pid]:` before `Footprint:` is taken, and only from the requested pids.
 */
export const readFootprints = (pids: number[], run: RunTool): Map<number, number> => {
  const found = new Map<number, number>();
  if (pids.length === 0) {
    return found;
  }
  const result = run('footprint', [
    '--noCategories',
    '-f',
    'bytes',
    ...pids.flatMap((pid) => ['-p', String(pid)]),
  ]);
  const asked = new Set(pids);
  for (const line of result.stdout.split('\n')) {
    const match = /^.*\[(\d+)\]: \S+\s+Footprint: (\d+) B/.exec(line);
    if (match !== null && asked.has(Number(match[1]))) {
      found.set(Number(match[1]), Number(match[2]));
    }
  }
  return found;
};
