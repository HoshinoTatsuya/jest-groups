import * as ts from 'typescript';

import { assessTests } from './assess-tests';

const assess = (text: string): { tests: number; certain: boolean } => assessTests(ts, 'x.spec.ts', text);

describe('assessTests: whether the estimate is proven by the text', () => {
  it.each([
    ['visible calls', "it('a', f); test('b', f);", 2],
    ['a literal table', "it.each([[1], [2], [3]])('%s', f);", 3],
    ['a file constant table', "const CASES = [1, 2, 3, 4];\nit.each(CASES)('%s', f);", 4],
    ['a loop without tests inside does not interfere', "for (;;) { break; }\nit('a', f);", 1],
  ])('%s: proven', (_case, text, tests) => {
    expect(assess(text)).toEqual({ tests, certain: true });
  });

  it.each([
    ['a table from an import', "it.each(IMPORTED)('%s', f);", 5],
    ['a test in for (;;)', "for (let i = 0; i < n; i++) { it('t', f); }", 5],
    ['a test in while', "while (more()) { it('t', f); }", 5],
    ['describe.each over an unknown table', "describe.each(rows)('%s', () => { it('a', f); });", 5],
    ['not a single visible call', 'rules.all(config);', 1],
  ])('%s: not proven', (_case, text, tests) => {
    expect(assess(text)).toEqual({ tests, certain: false });
  });

  it('without TypeScript: calls present and no .each: proven; otherwise not', () => {
    expect(assessTests(null, 'x.spec.ts', "it('a', f); it('b', f);")).toEqual({ tests: 2, certain: true });
    expect(assessTests(null, 'x.spec.ts', "it.each(rows)('a', f);")).toEqual({ tests: 1, certain: false });
    expect(assessTests(null, 'x.spec.ts', 'rules.all(config);')).toEqual({ tests: 1, certain: false });
  });

  // The regex does not unroll a loop: a "proven" 1 test for a file with 7 pushed the group over the ceiling.
  it.each([
    ['for..of', "for (const n of cases()) it('t' + n, f);"],
    ['for await', "for await (const n of rows()) it('t', f);"],
    ['for (;;)', "for (let i = 0; i < n; i++) { it('t', f); }"],
    ['while', "while (more()) { it('t', f); }"],
    ['forEach', 'rows.forEach((row) => it(row, f));'],
    ['map', 'rows.map((row) => it(row, f));'],
    ['flatMap', 'rows.flatMap((row) => [it(row, f)]);'],
  ])('without TypeScript: a test in a loop (%s): not proven', (_case, text) => {
    expect(assessTests(null, 'x.spec.ts', text)).toEqual({ tests: 1, certain: false });
  });

  it.each([
    ['map inside expect', "it('a', () => expect([1].map(f)).toEqual([2]));"],
    ['forEach in a test body', "it('a', () => { rows.forEach((row) => check(row)); });"],
    ['for in a test body', "it('a', () => { for (const row of rows) check(row); });"],
    ['a loop before a test without a test call', "for (;;) { break; }\nit('a', f);"],
    ['brackets in a string', "it('a ) ( ] [', () => rows.map(f));"],
  ])('without TypeScript: a loop without a test call inside (%s): proven', (_case, text) => {
    expect(assessTests(null, 'x.spec.ts', text)).toEqual({ tests: 1, certain: true });
  });

  it.each([
    ['do-while', "do { it('t', f); } while (more());"],
    ['for without braces, the test call is the statement', "for (const n of xs)\n  it('t' + n, f);"],
    ['map with describe and it inside', "rows.map((row) => describe(row, () => { it('t', f); }));"],
  ])('without TypeScript: a loop with a test call inside (%s): not proven', (_case, text) => {
    expect(assessTests(null, 'x.spec.ts', text).certain).toBe(false);
  });

  it('without TypeScript: words that look like a loop are not a loop (information, platform, formatted)', () => {
    expect(
      assessTests(null, 'x.spec.ts', "const info = format(platform);\nit('a', f);\nit('b', f);"),
    ).toEqual({ tests: 2, certain: true });
  });
});
