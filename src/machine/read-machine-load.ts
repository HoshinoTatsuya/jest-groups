import { spawnSync } from 'node:child_process';
import { availableParallelism, freemem, loadavg, totalmem } from 'node:os';

import type { MachineLoad } from '../types/machine-load.type';

/**
 * Machine readings. Free memory is measured differently, because
 * `os.freemem()` on macOS is only completely empty pages (on a 16 GB laptop
 * 127 MB was measured with 50 % of the memory available): by it the runner would wait forever.
 * On macOS `kern.memorystatus_level` (the percentage of memory available without
 * pressure, the same number `memory_pressure` prints), on Linux the smaller of
 * MemAvailable (`os.freemem`) and the cgroup limit (`process.availableMemory`),
 * on Windows `os.freemem` (there it is the available memory).
 */
export const readMachineLoad = (platform: NodeJS.Platform = process.platform): MachineLoad => {
  const totalBytes = totalmem();
  let freeBytes = freemem();
  if (platform === 'darwin') {
    const level = Number(
      spawnSync('sysctl', ['-n', 'kern.memorystatus_level'], { encoding: 'utf8' }).stdout?.trim(),
    );
    if (Number.isFinite(level) && level > 0 && level <= 100) {
      freeBytes = Math.round((totalBytes * level) / 100);
    }
  } else if (platform === 'linux') {
    freeBytes = Math.min(freeBytes, process.availableMemory());
  }
  return {
    freeBytes,
    totalBytes,
    load1: platform === 'win32' ? null : (loadavg()[0] ?? null),
    cores: availableParallelism(),
  };
};
