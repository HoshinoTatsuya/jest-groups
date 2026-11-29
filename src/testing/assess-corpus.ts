import type { TestAssessment } from '../types/test-assessment.type';

/**
 * Text estimate fixtures for checking the paths: AST (any TypeScript JS API,
 * 5.9, 6.x, `@typescript/typescript6`) and the regex (no TypeScript or it has
 * no API, and typescript6 is not installed). Every fixture has the expectations of BOTH
 * paths; where they diverge, that difference is the document (the README, "Estimating
 * without TypeScript").
 */
export const ASSESS_CORPUS: ReadonlyArray<
  readonly [name: string, text: string, ast: TestAssessment, regex: TestAssessment]
> = [
  ['visible calls', "it('a', f); test('b', f);", { tests: 2, certain: true }, { tests: 2, certain: true }],
  [
    'describe with it, test and it.skip',
    "describe('a', () => { it('1', () => {}); test('2', () => {}); it.skip('3', () => {}); });",
    { tests: 3, certain: true },
    { tests: 3, certain: true },
  ],
  [
    'xit, fit, xtest',
    "xit('a', f); fit('b', f); xtest('c', f);",
    { tests: 3, certain: true },
    { tests: 3, certain: true },
  ],
  [
    'a literal it.each table',
    "it.each([[1], [2], [3]])('%s', f);",
    { tests: 3, certain: true },
    { tests: 1, certain: false },
  ],
  [
    'a file constant table',
    "const CASES = [1, 2, 3, 4];\nit.each(CASES)('%s', f);",
    { tests: 4, certain: true },
    { tests: 1, certain: false },
  ],
  [
    'describe.each multiplies the nested ones',
    "describe.each([1, 2])('%s', () => { it('a', () => {}); it('b', () => {}); });",
    { tests: 4, certain: true },
    { tests: 2, certain: false },
  ],
  [
    'a template table it.each`…`',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is the text of a spec with a template table
    "it.each`\n  a | b\n  ${1} | ${2}\n  ${3} | ${4}\n`('x', () => {});",
    { tests: 2, certain: true },
    { tests: 1, certain: false },
  ],
  [
    'for..of over a literal',
    "for (const x of [1, 2, 3]) { it('t' + x, () => {}); }",
    { tests: 3, certain: true },
    { tests: 1, certain: false },
  ],
  [
    'forEach of a literal',
    "[1, 2, 3].forEach((n) => it('t' + n, () => {}));",
    { tests: 3, certain: true },
    { tests: 1, certain: false },
  ],
  [
    'a test in for (;;)',
    "for (let i = 0; i < n; i++) { it('t', f); }",
    { tests: 5, certain: false },
    { tests: 1, certain: false },
  ],
  [
    'a test in while',
    "while (more()) { it('t', f); }",
    { tests: 5, certain: false },
    { tests: 1, certain: false },
  ],
  [
    'a table from an import',
    "it.each(IMPORTED)('%s', f);",
    { tests: 5, certain: false },
    { tests: 1, certain: false },
  ],
  [
    'not a single visible call',
    'rules.all(config);',
    { tests: 1, certain: false },
    { tests: 1, certain: false },
  ],
  [
    'a loop without tests inside',
    "for (;;) { break; }\nit('a', f);",
    { tests: 1, certain: true },
    { tests: 1, certain: true },
  ],
  [
    'a call in a comment',
    "// it('old', f);\nit('a', f);",
    { tests: 1, certain: true },
    { tests: 2, certain: true },
  ],
  [
    'describe.each over a constant',
    "const ROWS = [1, 2, 3, 4, 5, 6];\ndescribe.each(ROWS)('%s', () => { it('a', f); it('b', f); });",
    { tests: 12, certain: true },
    { tests: 2, certain: false },
  ],
  [
    'let: may be reassigned',
    "let CASES = [[1], [2]];\nit.each(CASES)('%s', f);",
    { tests: 5, certain: false },
    { tests: 1, certain: false },
  ],
  [
    'Object.entries of a constant object',
    "const BY_NAME = { a: 1, b: 2, c: 3 };\nit.each(Object.entries(BY_NAME))('%s', f);",
    { tests: 3, certain: true },
    { tests: 1, certain: false },
  ],
  [
    '.each of a non-test function',
    "table.each([1, 2])('x', () => { it('a', () => {}); });",
    { tests: 1, certain: true },
    { tests: 1, certain: false },
  ],
  [
    'spreading another constant',
    "const A = [1, 2, 3, 4];\nconst B = [...A, 5, 6, 7];\nit.each(B)('%s', f);",
    { tests: 7, certain: true },
    { tests: 1, certain: false },
  ],
  [
    'describe.each × it.each',
    "describe.each([1, 2])('%s', () => { it.each([[1], [2], [3]])('%s', f); });",
    { tests: 6, certain: true },
    { tests: 1, certain: false },
  ],
  [
    'as const and satisfies',
    "const CASES = [[1], [2], [3], [4], [5], [6]] as const satisfies readonly unknown[];\nit.each(CASES)('%s', f);",
    { tests: 6, certain: true },
    { tests: 1, certain: false },
  ],
];
