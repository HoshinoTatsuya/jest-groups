import { needsShell } from './needs-shell';
import { quoteCmdArgument } from './quote-cmd-argument';

/**
 * What exactly to run. Outside Windows and for `.exe`, as is. For `.cmd`/`.bat`,
 * `cmd.exe /d /s /c "<string>"` with `windowsVerbatimArguments`: the string
 * is built by the runner (`quoteCmdArgument`), not by Node: `shell: true` glued
 * arguments in quotes, and `%VAR%`/`!VAR!` in a path or a template were expanded.
 */
export const buildSpawnCommand = (
  executable: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  comspec: string = process.env.comspec ?? 'cmd.exe',
): { readonly command: string; readonly args: readonly string[]; readonly verbatim: boolean } => {
  if (!needsShell(executable, platform)) {
    return { command: executable, args, verbatim: false };
  }
  // The program itself without quotes around it, only with ^ before metacharacters.
  const program = executable.replace(/([()\][%!^"`<>&|;, *?])/g, '^$1');
  const doubleEscape = /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/i.test(executable);
  const line = [program, ...args.map((arg) => quoteCmdArgument(arg, doubleEscape))].join(' ');
  return { command: comspec, args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
};
