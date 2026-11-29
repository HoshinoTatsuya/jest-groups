/**
 * An argument for the string `cmd.exe /d /s /c "…"`. Quotes by themselves do not protect
 * against cmd.exe: `%VAR%` is expanded inside them too, `!VAR!` with delayed
 * expansion enabled, `&`/`|` outside a pair of quotes break the command. So
 * first the argv parsing rules of a program (backslashes before a quote
 * are doubled, a quote is escaped as `\\"`), then quotes around, then `^`
 * before EVERY metacharacter, including the quotes themselves. The `.cmd` wrapper (bin in
 * node_modules) passes the arguments on through `%*`, that is, cmd parses
 * the string a second time: the escaping must be double (`doubleEscape`).
 *
 * The same rules as in a widely used spawn port for Windows; not checked on a
 * real Windows: the output strings are checked.
 */
export const quoteCmdArgument = (arg: string, doubleEscape: boolean): string => {
  // cmd.exe metacharacters: each is escaped with `^`, otherwise cmd parses it itself.
  const CMD_META = /([()\][%!^"`<>&|;, *?])/g;
  let quoted = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  quoted = `"${quoted}"`.replace(CMD_META, '^$1');
  return doubleEscape ? quoted.replace(CMD_META, '^$1') : quoted;
};
