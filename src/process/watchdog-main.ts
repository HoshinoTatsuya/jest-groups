/**
 * The runner watchdog process (started by `ProcessWatchdog`, its own session): `runWatchdog` on stdin.
 * The watchdog ignores SIGINT/SIGTERM/SIGHUP: deciding when to take down the groups is the runner's business, and
 * the watchdog must outlive whoever took down the runner together with its process group.
 */
import { runWatchdog } from './run-watchdog';

for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(name, () => undefined);
}
void runWatchdog(process.stdin).then(() => process.exit(0));
