/**
 * The selection from the output of `pytest --collect-only -q`: an entry for EVERY test (the file path
 * repeats by the number of tests): the number of tests of a file is known exactly.
 * Understands both quiet forms: `-q` (`path::test` per line) and `-qq` (`path: N`,
 * if the command already has `-q`). No lines of that form at all gives null: this is a failure,
 * not an empty selection; for an empty selection pytest answers with code 5 and the line "no
 * tests collected": then an empty array.
 */
export const parsePytestCollectOutput = (stdout: string): string[] | null => {
  const paths: string[] = [];
  let recognized = false;
  for (const line of stdout.split(/\r?\n/)) {
    const node = /^([^\s:][^:]*)::\S/.exec(line);
    if (node?.[1] !== undefined) {
      paths.push(node[1]);
      recognized = true;
      continue;
    }
    const counted = /^([^\s:][^:]*): (\d+)$/.exec(line);
    if (counted?.[1] !== undefined && counted[2] !== undefined) {
      paths.push(...Array.from({ length: Number(counted[2]) }, () => counted[1] ?? ''));
      recognized = true;
      continue;
    }
    if (/^no tests (?:collected|ran)\b/.test(line)) {
      recognized = true;
    }
  }
  return recognized ? paths : null;
};
