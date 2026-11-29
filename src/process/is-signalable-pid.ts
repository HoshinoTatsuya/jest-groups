/**
 * Whether the pid addresses exactly one process or one group: an integer with an absolute value greater than 1.
 * For `kill()` the other values do not mean "nobody": `-1` means ALL processes
 * the caller may signal, `0` is its own group (the runner itself),
 * `1` is init/launchd. On 16.11.2026 the sentinel `pid ?? -1` in a neighbouring library
 * under a mutant sent SIGTERM to all user processes: all applications,
 * the VPN and Docker closed.
 */
export const isSignalablePid = (pid: number): boolean => Number.isSafeInteger(pid) && Math.abs(pid) > 1;
