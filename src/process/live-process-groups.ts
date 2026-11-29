/**
 * Process groups started by the runner and not yet taken down. They are needed by a runner exit
 * for any reason (an unhandled error, a second Ctrl-C): a group started
 * as separate (`detached`) does not die after the runner by itself.
 */
export const LIVE_PROCESS_GROUPS = new Set<number>();
