/**
 * `.cmd`/`.bat` (the node_modules/.bin wrappers on Windows) are not started by Node since version 20 without
 * a shell (EINVAL): they need cmd.exe.
 */
export const needsShell = (executable: string, platform: NodeJS.Platform = process.platform): boolean =>
  platform === 'win32' && /\.(?:cmd|bat)$/i.test(executable);
