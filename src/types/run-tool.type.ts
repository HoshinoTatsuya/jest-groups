/** Running an external utility: replaced in a spec, `spawnSync` in production. */
export type RunTool = (command: string, args: string[]) => { status: number | null; stdout: string };
