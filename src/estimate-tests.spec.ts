import * as ts from 'typescript';

import { estimateTests } from './estimate-tests';

const estimate = (text: string): number => estimateTests(ts, 'x.spec.ts', text);

describe('estimateTests', () => {
  it('counts it and test inside describe', () => {
    expect(
      estimate(`describe('a', () => { it('1', () => {}); test('2', () => {}); it.skip('3', () => {}); });`),
    ).toBe(3);
  });

  it('it.each with a literal table: by the number of rows', () => {
    expect(estimate(`it.each([[1], [2], [3], [4]])('%s', () => {});`)).toBe(4);
  });

  it('describe.each multiplies the nested tests', () => {
    expect(estimate(`describe.each([1, 2])('%s', () => { it('a', () => {}); it('b', () => {}); });`)).toBe(4);
  });

  it('a template table it.each`...`: rows without the header', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is the text of a spec with a template table
    const text = "it.each`\n  a | b\n  ${1} | ${2}\n  ${3} | ${4}\n`('x', () => {});";
    expect(estimate(text)).toBe(2);
  });

  it('a for..of loop over a literal multiplies the body', () => {
    expect(estimate(`for (const x of [1, 2, 3]) { it('t' + x, () => {}); }`)).toBe(3);
  });

  it('a table from a variable: an estimate, not one', () => {
    expect(estimate(`it.each(CASES)('%s', () => {});`)).toBe(5);
  });

  it('a file without tests is worth a run: no less than one', () => {
    expect(estimate('export const x = 1;')).toBe(1);
  });

  it('without TypeScript: calls are counted by a regex', () => {
    expect(estimateTests(null, 'x.spec.ts', `it('a', f); test.only('b', f); describe('c', f);`)).toBe(2);
  });
});

describe('estimateTests: mutation gaps', () => {
  it.each([
    ['for (let i = 0; i < 3; i++) { it("t", () => {}); }', 5],
    ['for (const k in table) { it(k, () => {}); }', 5],
    ['while (more()) { it("t", () => {}); }', 5],
    ['[1, 2, 3].forEach((n) => it("t" + n, () => {}));', 3],
    ['[1, 2].map((n) => it("t" + n, () => {}));', 2],
    ['rows.forEach((n) => it("t" + n, () => {}));', 5],
  ])('loop %s → %i', (text, expected) => {
    expect(estimate(text)).toBe(expected);
  });

  it('.each of a NON-test function is not a test: only the tests inside are counted', () => {
    expect(estimate(`table.each([1, 2])('x', () => { it('a', () => {}); });`)).toBe(1);
  });

  it('it.each() without a table: an estimate of the repeats, not a refusal', () => {
    expect(estimate(`it.each()('x', () => {});`)).toBe(5);
  });

  it('a template table with several columns: by rows, not by separators', () => {
    expect(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: this is the text of a spec with a template table
      estimate("it.each`\n  a | b | c\n  ${1} | ${2} | ${3}\n  ${4} | ${5} | ${6}\n`('x', () => {});"),
    ).toBe(2);
  });

  it('describe.each over a template table multiplies the nested tests once', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is the text of a spec with a template table
    expect(estimate("describe.each`\n  a\n  ${1}\n  ${2}\n`('x', () => { it('t', () => {}); });")).toBe(2);
  });

  it('without TypeScript: only it/test calls, not describe', () => {
    expect(estimateTests(null, 'x.spec.ts', `describe('a', () => {});`)).toBe(1);
    expect(estimateTests(null, 'x.spec.ts', `it('a', f); it('b', f); it('c', f);`)).toBe(3);
  });
});

describe('estimateTests: a table from a constant of the same file, by its rows', () => {
  it.each([
    [
      'const with a type annotation',
      'const CASES: ReadonlyArray<readonly [number]> = [[1], [2], [3], [4], [5], [6], [7]];\nit.each(CASES)("%s", f);',
      7,
    ],
    [
      'as const and satisfies',
      'const CASES = [[1], [2], [3], [4], [5], [6]] as const satisfies readonly unknown[];\nit.each(CASES)("%s", f);',
      6,
    ],
    [
      'describe.each over a constant multiplies the nested ones',
      'const ROWS = [1, 2, 3, 4, 5, 6];\ndescribe.each(ROWS)("%s", () => { it("a", f); it("b", f); });',
      12,
    ],
    [
      'map of a constant: the same length',
      'const ROWS = [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }, { n: 6 }];\nit.each(ROWS.map((row) => [row.n]))("%s", f);',
      6,
    ],
    [
      'for..of over a constant',
      'const ROWS = [1, 2, 3, 4, 5, 6, 7, 8];\nfor (const row of ROWS) { it(String(row), f); }',
      8,
    ],
    [
      'forEach of a constant',
      'const ROWS = [1, 2, 3, 4, 5, 6, 7, 8, 9];\nROWS.forEach((row) => it(String(row), f));',
      9,
    ],
    [
      'spreading another constant',
      'const A = [1, 2, 3, 4];\nconst B = [...A, 5, 6, 7];\nit.each(B)("%s", f);',
      7,
    ],
    [
      'Object.entries of a constant object',
      'const BY_NAME = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 };\nit.each(Object.entries(BY_NAME))("%s", f);',
      6,
    ],
  ])('%s', (_case, text, expected) => {
    expect(estimate(text)).toBe(expected);
  });

  it.each([
    ['let: may be reassigned', 'let CASES = [[1], [2], [3], [4], [5], [6], [7]];\nit.each(CASES)("%s", f);'],
    [
      'a name declared twice (shadowing)',
      'const CASES = [1, 2, 3, 4, 5, 6, 7];\nfunction g() { const CASES = [1]; return CASES; }\nit.each(CASES)("%s", f);',
    ],
    [
      'filter changes the length',
      'const ROWS = [1, 2, 3, 4, 5, 6, 7];\nit.each(ROWS.filter(Boolean))("%s", f);',
    ],
    ['spreading something unknown', 'const B = [...imported, 1, 2];\nit.each(B)("%s", f);'],
  ])('not provable (%s): an estimate of the repeats, not the literal length', (_case, text) => {
    expect(estimate(text)).toBe(5);
  });
});
