import { readdirSync, readFileSync } from 'node:fs';

import type { RunTool } from '../types/run-tool.type';
import { readFootprints } from './read-footprints';
import { runTool } from './run-tool';

/**
 * The total memory of the processes of the group `pgid`, bytes; null means nothing to measure with. Linux: RSS from `/proc`
 * (slim images have no `ps`); macOS: for each process the larger of `phys_footprint` and RSS (RSS
 * is understated there by page compression, and a footprint smaller than RSS happens on shared pages: the ceiling does not
 * become softer than before); no `footprint` or it did not answer: RSS. FreeBSD and OpenBSD: RSS from
 * `ps`. Windows: null: there are no POSIX process groups there, and the memory ceiling does not apply (the runner
 * says so in one line at startup instead of staying silent).
 */
export const readGroupRss = (
  pgid: number,
  platform: NodeJS.Platform = process.platform,
  run: RunTool = runTool,
): number | null => {
  if (platform === 'linux') {
    let total = 0;
    for (const entry of readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) {
        continue;
      }
      try {
        const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
        // The process name in parentheses may contain spaces: the fields come after the last `)`.
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        if (Number(fields[2]) !== pgid) {
          continue;
        }
        const status = readFileSync(`/proc/${entry}/status`, 'utf8');
        const kb = /^VmRSS:\s+(\d+)\s+kB/m.exec(status)?.[1];
        total += kb === undefined ? 0 : Number(kb) * 1024;
      } catch {
        // the process exited between readdir and the read
      }
    }
    return total;
  }
  if (platform === 'darwin' || platform === 'freebsd' || platform === 'openbsd') {
    const result = run('ps', ['-A', '-o', 'pgid=,pid=,rss=']);
    if (result.status !== 0) {
      return null;
    }
    const rss = new Map<number, number>();
    for (const line of result.stdout.split('\n')) {
      const [group, pid, kb] = line.trim().split(/\s+/);
      if (Number(group) === pgid) {
        rss.set(Number(pid), Number(kb) * 1024);
      }
    }
    const footprints =
      platform === 'darwin' ? readFootprints([...rss.keys()], run) : new Map<number, number>();
    let total = 0;
    for (const [pid, bytes] of rss) {
      total += Math.max(bytes, footprints.get(pid) ?? 0);
    }
    return total;
  }
  return null;
};
